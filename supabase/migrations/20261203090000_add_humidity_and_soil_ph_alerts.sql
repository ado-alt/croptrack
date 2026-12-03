BEGIN;

-- Add configurable warning and critical thresholds.
ALTER TABLE public.fields
    ADD COLUMN humidity_min NUMERIC(5,2),
    ADD COLUMN humidity_critical_min NUMERIC(5,2),
    ADD COLUMN soil_ph_min NUMERIC(4,2),
    ADD COLUMN soil_ph_critical_min NUMERIC(4,2),
    ADD COLUMN soil_ph_max NUMERIC(4,2),
    ADD COLUMN soil_ph_critical_max NUMERIC(4,2);


-- Validate humidity thresholds.
ALTER TABLE public.fields
    ADD CONSTRAINT fields_humidity_min_range_check
        CHECK (
            humidity_min IS NULL
            OR humidity_min BETWEEN 0 AND 100
        ),

    ADD CONSTRAINT fields_humidity_critical_min_range_check
        CHECK (
            humidity_critical_min IS NULL
            OR humidity_critical_min BETWEEN 0 AND 100
        ),

    ADD CONSTRAINT fields_humidity_critical_min_order_check
        CHECK (
            humidity_critical_min IS NULL
            OR (
                humidity_min IS NOT NULL
                AND humidity_critical_min < humidity_min
            )
        ),

    ADD CONSTRAINT fields_humidity_threshold_order_check
        CHECK (
            humidity_min IS NULL
            OR humidity_max IS NULL
            OR humidity_min < humidity_max
        );


-- Validate soil pH thresholds.
ALTER TABLE public.fields
    ADD CONSTRAINT fields_soil_ph_min_range_check
        CHECK (
            soil_ph_min IS NULL
            OR soil_ph_min BETWEEN 0 AND 14
        ),

    ADD CONSTRAINT fields_soil_ph_critical_min_range_check
        CHECK (
            soil_ph_critical_min IS NULL
            OR soil_ph_critical_min BETWEEN 0 AND 14
        ),

    ADD CONSTRAINT fields_soil_ph_max_range_check
        CHECK (
            soil_ph_max IS NULL
            OR soil_ph_max BETWEEN 0 AND 14
        ),

    ADD CONSTRAINT fields_soil_ph_critical_max_range_check
        CHECK (
            soil_ph_critical_max IS NULL
            OR soil_ph_critical_max BETWEEN 0 AND 14
        ),

    ADD CONSTRAINT fields_soil_ph_critical_min_order_check
        CHECK (
            soil_ph_critical_min IS NULL
            OR (
                soil_ph_min IS NOT NULL
                AND soil_ph_critical_min < soil_ph_min
            )
        ),

    ADD CONSTRAINT fields_soil_ph_critical_max_order_check
        CHECK (
            soil_ph_critical_max IS NULL
            OR (
                soil_ph_max IS NOT NULL
                AND soil_ph_critical_max > soil_ph_max
            )
        ),

    ADD CONSTRAINT fields_soil_ph_threshold_order_check
        CHECK (
            soil_ph_min IS NULL
            OR soil_ph_max IS NULL
            OR soil_ph_min < soil_ph_max
        );


-- Allow the new alert types.
ALTER TABLE public.notifications
    DROP CONSTRAINT notifications_alert_type_check;

ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_alert_type_check
        CHECK (
            alert_type = ANY (
                ARRAY[
                    'low_soil_moisture',
                    'high_temperature',
                    'high_humidity',
                    'low_humidity',
                    'low_soil_ph',
                    'high_soil_ph'
                ]::TEXT[]
            )
        );


-- Shared helper for creating, updating, and resolving alerts.
CREATE OR REPLACE FUNCTION private.apply_environmental_alert(
    p_field_id INTEGER,
    p_reading_id BIGINT,
    p_field_name TEXT,
    p_alert_type TEXT,
    p_sensor_value NUMERIC,
    p_warning_threshold NUMERIC,
    p_critical_threshold NUMERIC,
    p_direction TEXT,
    p_now TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_severity TEXT;
    v_threshold NUMERIC;
    v_message TEXT;
    v_label TEXT;
    v_unit TEXT;
BEGIN
    -- A missing sensor value must not create or resolve an alert.
    IF p_sensor_value IS NULL THEN
        RETURN;
    END IF;

    v_severity := NULL;
    v_threshold := NULL;

    IF p_direction = 'low' THEN

        IF p_critical_threshold IS NOT NULL
           AND p_sensor_value <= p_critical_threshold
        THEN
            v_severity := 'critical';
            v_threshold := p_critical_threshold;

        ELSIF p_warning_threshold IS NOT NULL
           AND p_sensor_value < p_warning_threshold
        THEN
            v_severity := 'warning';
            v_threshold := p_warning_threshold;
        END IF;

    ELSIF p_direction = 'high' THEN

        IF p_critical_threshold IS NOT NULL
           AND p_sensor_value >= p_critical_threshold
        THEN
            v_severity := 'critical';
            v_threshold := p_critical_threshold;

        ELSIF p_warning_threshold IS NOT NULL
           AND p_sensor_value > p_warning_threshold
        THEN
            v_severity := 'warning';
            v_threshold := p_warning_threshold;
        END IF;

    ELSE
        RAISE EXCEPTION 'Unsupported alert direction: %', p_direction;
    END IF;


    IF v_severity IS NULL THEN

        UPDATE public.notifications AS n
        SET
            status = 'resolved',
            resolved_at = p_now,
            updated_at = p_now,
            latest_reading_id = p_reading_id
        WHERE n.field_id = p_field_id
          AND n.alert_type = p_alert_type
          AND n.status = 'active';

        RETURN;
    END IF;


    v_label := CASE p_alert_type
        WHEN 'low_humidity' THEN 'Low humidity'
        WHEN 'low_soil_ph' THEN 'Low soil pH'
        WHEN 'high_soil_ph' THEN 'High soil pH'
        ELSE 'Environmental alert'
    END;

    v_unit := CASE
        WHEN p_alert_type = 'low_humidity' THEN '%'
        ELSE ''
    END;

    v_message := pg_catalog.format(
        '%s on %s: %s%s (threshold: %s%s).',
        v_label,
        p_field_name,
        p_sensor_value,
        v_unit,
        v_threshold,
        v_unit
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
        p_alert_type,
        v_severity,
        v_message,
        p_sensor_value,
        v_threshold,
        'active',
        p_reading_id,
        p_now,
        p_now,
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
END;
$function$;


-- Evaluate low humidity after an accepted reading is inserted.
-- Evaluate soil pH after the five-parameter function updates the
-- accepted reading with its pH value.
CREATE OR REPLACE FUNCTION private.evaluate_environmental_sensor_alerts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_field_name TEXT;
    v_humidity_min NUMERIC(5,2);
    v_humidity_critical_min NUMERIC(5,2);
    v_soil_ph_min NUMERIC(4,2);
    v_soil_ph_critical_min NUMERIC(4,2);
    v_soil_ph_max NUMERIC(4,2);
    v_soil_ph_critical_max NUMERIC(4,2);
    v_now TIMESTAMPTZ;
BEGIN
    SELECT
        f.name,
        f.humidity_min,
        f.humidity_critical_min,
        f.soil_ph_min,
        f.soil_ph_critical_min,
        f.soil_ph_max,
        f.soil_ph_critical_max
    INTO
        v_field_name,
        v_humidity_min,
        v_humidity_critical_min,
        v_soil_ph_min,
        v_soil_ph_critical_min,
        v_soil_ph_max,
        v_soil_ph_critical_max
    FROM public.fields AS f
    WHERE f.id = NEW.field_id;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    v_now := COALESCE(NEW.read_at, pg_catalog.clock_timestamp());


    IF TG_OP = 'INSERT' THEN

        PERFORM private.apply_environmental_alert(
            NEW.field_id,
            NEW.id,
            v_field_name,
            'low_humidity',
            NEW.humidity,
            v_humidity_min,
            v_humidity_critical_min,
            'low',
            v_now
        );

    ELSIF TG_OP = 'UPDATE' THEN

        PERFORM private.apply_environmental_alert(
            NEW.field_id,
            NEW.id,
            v_field_name,
            'low_soil_ph',
            NEW.soil_ph,
            v_soil_ph_min,
            v_soil_ph_critical_min,
            'low',
            v_now
        );

        PERFORM private.apply_environmental_alert(
            NEW.field_id,
            NEW.id,
            v_field_name,
            'high_soil_ph',
            NEW.soil_ph,
            v_soil_ph_max,
            v_soil_ph_critical_max,
            'high',
            v_now
        );

    END IF;

    RETURN NEW;
END;
$function$;


-- Prevent direct execution by application roles.
REVOKE ALL ON FUNCTION private.apply_environmental_alert(
    INTEGER,
    BIGINT,
    TEXT,
    TEXT,
    NUMERIC,
    NUMERIC,
    NUMERIC,
    TEXT,
    TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION private.evaluate_environmental_sensor_alerts()
FROM PUBLIC, anon, authenticated, service_role;


-- Create the low-humidity trigger.
CREATE TRIGGER sensor_readings_low_humidity_alert
AFTER INSERT ON public.sensor_readings
FOR EACH ROW
EXECUTE FUNCTION private.evaluate_environmental_sensor_alerts();


-- Create the soil-pH triggers.
CREATE TRIGGER sensor_readings_soil_ph_alert
AFTER UPDATE OF soil_ph ON public.sensor_readings
FOR EACH ROW
EXECUTE FUNCTION private.evaluate_environmental_sensor_alerts();


COMMIT;