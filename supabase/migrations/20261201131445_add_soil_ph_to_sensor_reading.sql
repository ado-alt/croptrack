
BEGIN;

-- Keep the existing four-parameter notification-enabled function.
-- Remove only a previously created five-parameter version, if present.
DROP FUNCTION IF EXISTS public.record_sensor_reading(
    INTEGER,
    NUMERIC,
    NUMERIC,
    NUMERIC,
    NUMERIC
);

-- Add a five-parameter wrapper that preserves the existing
-- notification workflow and stores optional soil pH.
CREATE FUNCTION public.record_sensor_reading(
    p_field_id INTEGER,
    p_moisture NUMERIC,
    p_temperature NUMERIC,
    p_humidity NUMERIC,
    p_soil_ph NUMERIC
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
    v_result RECORD;

BEGIN

    -- Validate optional soil pH before processing the reading.
    IF p_soil_ph IS NOT NULL
       AND (
           p_soil_ph < 0
           OR p_soil_ph > 14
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


    -- Call the original notification-enabled sensor function.
    -- This preserves:
    -- Farmer account checks
    -- Sensor validation
    -- 60-second rate limiting
    -- Moisture notifications
    -- Temperature notifications
    -- Humidity notifications
    -- Automatic notification resolution

    SELECT *
    INTO v_result
    FROM public.record_sensor_reading(
        p_field_id,
        p_moisture,
        p_temperature,
        p_humidity
    );


    -- Only update pH after the original function accepts
    -- and successfully inserts the sensor reading.

    IF v_result.ok IS TRUE THEN

        UPDATE public.sensor_readings
        SET soil_ph = p_soil_ph
        WHERE id = v_result.reading_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Could not update soil pH for sensor reading %',
                v_result.reading_id;
        END IF;

    END IF;


    -- Return the original sensor function response.

    ok := v_result.ok;
    code := v_result.code;
    retry_after_seconds := v_result.retry_after_seconds;
    reading_id := v_result.reading_id;
    read_at := v_result.read_at;

    RETURN NEXT;

END;
$function$;


-- Restrict execution to the trusted sensor-reading backend.

REVOKE ALL ON FUNCTION public.record_sensor_reading(
    INTEGER,
    NUMERIC,
    NUMERIC,
    NUMERIC,
    NUMERIC
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.record_sensor_reading(
    INTEGER,
    NUMERIC,
    NUMERIC,
    NUMERIC,
    NUMERIC
)
TO service_role;

COMMIT;
