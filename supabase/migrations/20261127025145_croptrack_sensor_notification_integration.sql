
BEGIN;

-- ============================================================
-- CropTrack: Sensor Notification Integration
--
-- Preserves the existing sensor RPC contract and adds:
--   1. Farmer Auth synchronization guard
--   2. Critical and Warning moisture alerts
--   3. Critical and Warning temperature alerts
--   4. Configurable humidity alerts
--   5. Duplicate prevention and severity updates
--   6. Automatic resolution and notification history
--   7. Sensor precision normalization
--
-- Notifications are written in the SAME transaction as
-- the accepted sensor reading.
-- ============================================================


-- ============================================================
-- 1. REPLACE THE EXISTING SENSOR READING FUNCTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.record_sensor_reading(
    p_field_id INTEGER,
    p_moisture NUMERIC,
    p_temperature NUMERIC,
    p_humidity NUMERIC DEFAULT NULL
)
RETURNS TABLE (
    ok BOOLEAN,
    code TEXT,
    retry_after_seconds INTEGER,
    reading_id BIGINT,
    read_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$

DECLARE
    -- Farmer account state
    v_owner_id UUID;
    v_owner_is_active BOOLEAN;
    v_owner_auth_state TEXT;

    -- Field information
    v_field_name TEXT;

    -- Warning thresholds
    v_moisture_min SMALLINT;
    v_temp_max SMALLINT;
    v_humidity_max NUMERIC(5,2);

    -- Critical thresholds
    v_moisture_critical_min SMALLINT;
    v_temp_critical_max SMALLINT;
    v_humidity_critical_max NUMERIC(5,2);

    -- Normalized sensor values
    v_sensor_moisture NUMERIC(5,2);
    v_sensor_temperature NUMERIC(4,1);
    v_sensor_humidity NUMERIC(5,2);

    -- Rate limiting
    v_last_read_at TIMESTAMPTZ;
    v_now TIMESTAMPTZ;
    v_retry_after INTEGER;

    -- Reading result
    v_reading_id BIGINT;
    v_inserted_at TIMESTAMPTZ;

    -- Notification information
    v_alert_severity TEXT;
    v_alert_threshold NUMERIC(7,2);
    v_alert_message TEXT;

BEGIN

    -- ========================================================
    -- 2. VALIDATE SENSOR INPUT
    -- ========================================================

    IF p_field_id IS NULL OR p_field_id < 1
       OR p_moisture IS NULL
       OR p_moisture < 0
       OR p_moisture > 100
       OR p_temperature IS NULL
       OR p_temperature < 0
       OR p_temperature > 60
       OR (
            p_humidity IS NOT NULL
            AND (
                p_humidity < 0
                OR p_humidity > 100
            )
       )
    THEN

        ok := FALSE;
        code := 'INVALID_READING';
        retry_after_seconds := NULL;
        reading_id := NULL;
        read_at := NULL;

        RETURN NEXT;
        RETURN;

    END IF;


    -- ========================================================
    -- 3. NORMALIZE SENSOR PRECISION
    --
    -- Match the precision of sensor_readings:
    -- moisture:    NUMERIC(5,2)
    -- temperature: NUMERIC(4,1)
    -- humidity:    NUMERIC(5,2)
    --
    -- Alert evaluation and stored values must agree.
    -- ========================================================

    v_sensor_moisture := p_moisture::NUMERIC(5,2);

    v_sensor_temperature := p_temperature::NUMERIC(4,1);

    v_sensor_humidity := CASE
        WHEN p_humidity IS NULL THEN NULL
        ELSE p_humidity::NUMERIC(5,2)
    END;


    -- ========================================================
    -- 4. LOCK FIELD AND RETRIEVE ALERT CONFIGURATION
    -- ========================================================

    SELECT
        f.user_id,
        f.name,
        f.moisture_min,
        f.temp_max,
        f.moisture_critical_min,
        f.temp_critical_max,
        f.humidity_max,
        f.humidity_critical_max

    INTO
        v_owner_id,
        v_field_name,
        v_moisture_min,
        v_temp_max,
        v_moisture_critical_min,
        v_temp_critical_max,
        v_humidity_max,
        v_humidity_critical_max

    FROM public.fields AS f

    WHERE f.id = p_field_id

    FOR UPDATE;


    IF NOT FOUND THEN

        ok := FALSE;
        code := 'FIELD_NOT_FOUND';
        retry_after_seconds := NULL;
        reading_id := NULL;
        read_at := NULL;

        RETURN NEXT;
        RETURN;

    END IF;


    -- ========================================================
    -- 5. VERIFY FARMER ACCOUNT STATUS
    --
    -- The Farmer must satisfy BOTH conditions:
    -- is_active = TRUE
    -- auth_access_state = 'active'
    --
    -- pending_ban and pending_unban are denied.
    -- ========================================================

    IF v_owner_id IS NOT NULL THEN

        SELECT
            p.is_active,
            p.auth_access_state

        INTO
            v_owner_is_active,
            v_owner_auth_state

        FROM public.profiles AS p

        WHERE p.id = v_owner_id

        FOR SHARE;


        IF NOT FOUND
           OR v_owner_is_active IS DISTINCT FROM TRUE
           OR v_owner_auth_state IS DISTINCT FROM 'active'
        THEN

            ok := FALSE;
            code := 'OWNER_INACTIVE';
            retry_after_seconds := NULL;
            reading_id := NULL;
            read_at := NULL;

            RETURN NEXT;
            RETURN;

        END IF;

    END IF;


    -- ========================================================
    -- 6. ENFORCE EXISTING 60-SECOND RATE LIMIT
    -- ========================================================

    v_now := clock_timestamp();


    SELECT sr.read_at

    INTO v_last_read_at

    FROM public.sensor_readings AS sr

    WHERE sr.field_id = p_field_id

    ORDER BY sr.read_at DESC, sr.id DESC

    LIMIT 1;


    IF v_last_read_at IS NOT NULL
       AND v_last_read_at > v_now - INTERVAL '60 seconds'
    THEN

        v_retry_after := GREATEST(
            1,
            CEIL(
                EXTRACT(
                    EPOCH FROM (
                        (v_last_read_at + INTERVAL '60 seconds') - v_now
                    )
                )
            )::INTEGER
        );

        ok := FALSE;
        code := 'RATE_LIMITED';
        retry_after_seconds := v_retry_after;
        reading_id := NULL;
        read_at := NULL;

        RETURN NEXT;
        RETURN;

    END IF;


    -- ========================================================
    -- 7. INSERT ACCEPTED SENSOR READING
    --
    -- Store normalized values so they match the values
    -- used to evaluate notification thresholds.
    -- ========================================================

    INSERT INTO public.sensor_readings AS inserted_reading (
        field_id,
        moisture,
        temperature,
        humidity,
        read_at
    )

    VALUES (
        p_field_id,
        v_sensor_moisture,
        v_sensor_temperature,
        v_sensor_humidity,
        v_now
    )

    RETURNING
        inserted_reading.id,
        inserted_reading.read_at

    INTO
        v_reading_id,
        v_inserted_at;


    -- ========================================================
    -- 8. LOW SOIL MOISTURE
    --
    -- Critical:
    -- moisture <= moisture_critical_min
    --
    -- Warning:
    -- moisture < moisture_min
    --
    -- Normal:
    -- resolve existing active notification.
    -- ========================================================

    v_alert_severity := NULL;
    v_alert_threshold := NULL;


    IF v_moisture_critical_min IS NOT NULL
       AND v_sensor_moisture <= v_moisture_critical_min
    THEN

        v_alert_severity := 'critical';
        v_alert_threshold := v_moisture_critical_min;

    ELSIF v_moisture_min IS NOT NULL
       AND v_sensor_moisture < v_moisture_min
    THEN

        v_alert_severity := 'warning';
        v_alert_threshold := v_moisture_min;

    END IF;


    IF v_alert_severity IS NULL THEN

        -- Resolve an existing active moisture notification.

        UPDATE public.notifications AS n

        SET
            status = 'resolved',
            resolved_at = v_now,
            updated_at = v_now,
            latest_reading_id = v_reading_id

        WHERE n.field_id = p_field_id
          AND n.alert_type = 'low_soil_moisture'
          AND n.status = 'active';


    ELSE

        v_alert_message := pg_catalog.format(
            'Low soil moisture on %s: %s%% (threshold: %s%%).',
            v_field_name,
            v_sensor_moisture,
            v_alert_threshold
        );


        -- Insert a new alert, or update the existing active alert.

        INSERT INTO public.notifications (
            field_id,
            alert_type,
            severity,
            message,
            sensor_value,
            threshold_value,
            status,
            latest_reading_id,
            created_at,
            updated_at,
            resolved_at
        )

        VALUES (
            p_field_id,
            'low_soil_moisture',
            v_alert_severity,
            v_alert_message,
            v_sensor_moisture,
            v_alert_threshold,
            'active',
            v_reading_id,
            v_now,
            v_now,
            NULL
        )

        ON CONFLICT (field_id, alert_type)
        WHERE status = 'active'

        DO UPDATE SET
            severity = EXCLUDED.severity,
            message = EXCLUDED.message,
            sensor_value = EXCLUDED.sensor_value,
            threshold_value = EXCLUDED.threshold_value,
            latest_reading_id = EXCLUDED.latest_reading_id,
            updated_at = EXCLUDED.updated_at,
            resolved_at = NULL;

    END IF;


    -- ========================================================
    -- 9. HIGH TEMPERATURE
    --
    -- Critical:
    -- temperature >= temp_critical_max
    --
    -- Warning:
    -- temperature > temp_max
    --
    -- Normal:
    -- resolve existing active notification.
    -- ========================================================

    v_alert_severity := NULL;
    v_alert_threshold := NULL;


    IF v_temp_critical_max IS NOT NULL
       AND v_sensor_temperature >= v_temp_critical_max
    THEN

        v_alert_severity := 'critical';
        v_alert_threshold := v_temp_critical_max;

    ELSIF v_temp_max IS NOT NULL
       AND v_sensor_temperature > v_temp_max
    THEN

        v_alert_severity := 'warning';
        v_alert_threshold := v_temp_max;

    END IF;


    IF v_alert_severity IS NULL THEN

        -- Resolve an existing active temperature notification.

        UPDATE public.notifications AS n

        SET
            status = 'resolved',
            resolved_at = v_now,
            updated_at = v_now,
            latest_reading_id = v_reading_id

        WHERE n.field_id = p_field_id
          AND n.alert_type = 'high_temperature'
          AND n.status = 'active';


    ELSE

        v_alert_message := pg_catalog.format(
            'High temperature on %s: %s C (threshold: %s C).',
            v_field_name,
            v_sensor_temperature,
            v_alert_threshold
        );


        INSERT INTO public.notifications (
            field_id,
            alert_type,
            severity,
            message,
            sensor_value,
            threshold_value,
            status,
            latest_reading_id,
            created_at,
            updated_at,
            resolved_at
        )

        VALUES (
            p_field_id,
            'high_temperature',
            v_alert_severity,
            v_alert_message,
            v_sensor_temperature,
            v_alert_threshold,
            'active',
            v_reading_id,
            v_now,
            v_now,
            NULL
        )

        ON CONFLICT (field_id, alert_type)
        WHERE status = 'active'

        DO UPDATE SET
            severity = EXCLUDED.severity,
            message = EXCLUDED.message,
            sensor_value = EXCLUDED.sensor_value,
            threshold_value = EXCLUDED.threshold_value,
            latest_reading_id = EXCLUDED.latest_reading_id,
            updated_at = EXCLUDED.updated_at,
            resolved_at = NULL;

    END IF;


    -- ========================================================
    -- 10. HIGH HUMIDITY
    --
    -- Critical:
    -- humidity >= humidity_critical_max
    --
    -- Warning:
    -- humidity > humidity_max
    --
    -- Normal:
    -- resolve existing active notification.
    --
    -- IMPORTANT:
    -- NULL humidity means no new humidity measurement.
    -- Do not resolve an existing humidity alert in that case.
    -- ========================================================

    IF v_sensor_humidity IS NOT NULL THEN

        v_alert_severity := NULL;
        v_alert_threshold := NULL;


        IF v_humidity_critical_max IS NOT NULL
           AND v_sensor_humidity >= v_humidity_critical_max
        THEN

            v_alert_severity := 'critical';
            v_alert_threshold := v_humidity_critical_max;

        ELSIF v_humidity_max IS NOT NULL
           AND v_sensor_humidity > v_humidity_max
        THEN

            v_alert_severity := 'warning';
            v_alert_threshold := v_humidity_max;

        END IF;


        IF v_alert_severity IS NULL THEN

            -- Resolve an existing active humidity notification.

            UPDATE public.notifications AS n

            SET
                status = 'resolved',
                resolved_at = v_now,
                updated_at = v_now,
                latest_reading_id = v_reading_id

            WHERE n.field_id = p_field_id
              AND n.alert_type = 'high_humidity'
              AND n.status = 'active';


        ELSE

            v_alert_message := pg_catalog.format(
                'High humidity on %s: %s%% (threshold: %s%%).',
                v_field_name,
                v_sensor_humidity,
                v_alert_threshold
            );


            INSERT INTO public.notifications (
                field_id,
                alert_type,
                severity,
                message,
                sensor_value,
                threshold_value,
                status,
                latest_reading_id,
                created_at,
                updated_at,
                resolved_at
            )

            VALUES (
                p_field_id,
                'high_humidity',
                v_alert_severity,
                v_alert_message,
                v_sensor_humidity,
                v_alert_threshold,
                'active',
                v_reading_id,
                v_now,
                v_now,
                NULL
            )

            ON CONFLICT (field_id, alert_type)
            WHERE status = 'active'

            DO UPDATE SET
                severity = EXCLUDED.severity,
                message = EXCLUDED.message,
                sensor_value = EXCLUDED.sensor_value,
                threshold_value = EXCLUDED.threshold_value,
                latest_reading_id = EXCLUDED.latest_reading_id,
                updated_at = EXCLUDED.updated_at,
                resolved_at = NULL;

        END IF;

    END IF;


    -- ========================================================
    -- 11. RETURN ORIGINAL SENSOR RESPONSE
    -- ========================================================

    ok := TRUE;
    code := 'SAVED';
    retry_after_seconds := NULL;
    reading_id := v_reading_id;
    read_at := v_inserted_at;

    RETURN NEXT;

END;
$function$;


-- ============================================================
-- 12. PRESERVE PRIVILEGED EXECUTION BOUNDARY
--
-- Only service_role can execute the sensor RPC.
-- ============================================================

REVOKE ALL ON FUNCTION public.record_sensor_reading(
    INTEGER,
    NUMERIC,
    NUMERIC,
    NUMERIC
)
FROM PUBLIC, anon, authenticated, service_role;


GRANT EXECUTE ON FUNCTION public.record_sensor_reading(
    INTEGER,
    NUMERIC,
    NUMERIC,
    NUMERIC
)
TO service_role;


COMMIT;
