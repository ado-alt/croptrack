
-- Add optional soil pH readings.
-- NULL means no pH sensor reading is available yet.

ALTER TABLE public.sensor_readings
ADD COLUMN IF NOT EXISTS soil_ph NUMERIC(4, 2);

-- Validate soil pH values when provided.
-- Valid soil pH range is 0 to 14.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'sensor_readings_soil_ph_range'
          AND conrelid = 'public.sensor_readings'::regclass
    ) THEN
        ALTER TABLE public.sensor_readings
        ADD CONSTRAINT sensor_readings_soil_ph_range
        CHECK (
            soil_ph IS NULL
            OR soil_ph BETWEEN 0 AND 14
        );
    END IF;
END
$$;

-- Document the purpose of the column.

COMMENT ON COLUMN public.sensor_readings.soil_ph IS
'Optional soil pH measurement, ranging from 0 to 14.';
