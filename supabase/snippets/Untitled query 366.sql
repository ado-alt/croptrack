SELECT
    id,
    field_id,
    moisture,
    temperature,
    humidity,
    soil_ph,
    read_at
FROM public.sensor_readings
WHERE id = 38;