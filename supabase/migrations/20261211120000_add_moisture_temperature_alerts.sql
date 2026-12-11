-- Moisture and temperature notifications for CropTrack.
--
-- 1) private.apply_environmental_alert: identical to the live function except
--    for the two CASE blocks, which now know the labels and units of the new
--    alert types (low_soil_moisture, high_temperature).
-- 2) private.evaluate_moisture_temperature_alerts + trigger: checks
--    fields.moisture_min and fields.temp_max on every NEW sensor reading.
--    Critical limits are passed as NULL because only the warning limits
--    are known to exist on the fields table.


-- 1) Extended labels and units -------------------------------------------

CREATE OR REPLACE FUNCTION private.apply_environmental_alert(p_field_id integer, p_reading_id bigint, p_field_name text, p_alert_type text, p_sensor_value numeric, p_warning_threshold numeric, p_critical_threshold numeric, p_direction text, p_now timestamp with time zone)
 RETURNS void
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
        WHEN 'low_soil_moisture' THEN 'Low soil moisture'
        WHEN 'high_temperature' THEN 'High temperature'
        ELSE 'Environmental alert'
    END;

    v_unit := CASE
        WHEN p_alert_type IN ('low_humidity', 'low_soil_moisture') THEN '%'
        WHEN p_alert_type = 'high_temperature' THEN '°C'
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


-- 2) Moisture and temperature trigger ------------------------------------

CREATE OR REPLACE FUNCTION private.evaluate_moisture_temperature_alerts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_field_name TEXT;
    v_moisture_min NUMERIC;
    v_temp_max NUMERIC;
    v_now TIMESTAMPTZ;
BEGIN
    SELECT
        f.name,
        f.moisture_min,
        f.temp_max
    INTO
        v_field_name,
        v_moisture_min,
        v_temp_max
    FROM public.fields AS f
    WHERE f.id = NEW.field_id;

    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    v_now := COALESCE(NEW.read_at, pg_catalog.clock_timestamp());

    PERFORM private.apply_environmental_alert(
        NEW.field_id,
        NEW.id,
        v_field_name,
        'low_soil_moisture',
        NEW.moisture,
        v_moisture_min,
        NULL,
        'low',
        v_now
    );

    PERFORM private.apply_environmental_alert(
        NEW.field_id,
        NEW.id,
        v_field_name,
        'high_temperature',
        NEW.temperature,
        v_temp_max,
        NULL,
        'high',
        v_now
    );

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS sensor_readings_moisture_temperature_alert
    ON public.sensor_readings;

CREATE TRIGGER sensor_readings_moisture_temperature_alert
    AFTER INSERT ON public.sensor_readings
    FOR EACH ROW
    EXECUTE FUNCTION private.evaluate_moisture_temperature_alerts();