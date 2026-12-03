
BEGIN;

-- Ensure the required helper functions already exist.
DO $$
BEGIN
    IF to_regprocedure('private.is_admin()') IS NULL THEN
        RAISE EXCEPTION 'Required function private.is_admin() is missing';
    END IF;

    IF to_regprocedure('private.is_active_user()') IS NULL THEN
        RAISE EXCEPTION 'Required function private.is_active_user() is missing. Apply the account lifecycle migration first.';
    END IF;
END;
$$;

-- Fields
DROP POLICY IF EXISTS "Require active account or admin - fields"
ON public.fields;

CREATE POLICY "Require active account or admin - fields"
ON public.fields
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
)
WITH CHECK (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
);

-- Crops
DROP POLICY IF EXISTS "Require active account or admin - crops"
ON public.crops;

CREATE POLICY "Require active account or admin - crops"
ON public.crops
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
)
WITH CHECK (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
);

-- Farm inputs
DROP POLICY IF EXISTS "Require active account or admin - farm inputs"
ON public.farm_inputs;

CREATE POLICY "Require active account or admin - farm inputs"
ON public.farm_inputs
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
)
WITH CHECK (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
);

-- Sensor readings
DROP POLICY IF EXISTS "Require active account or admin - sensor readings"
ON public.sensor_readings;

CREATE POLICY "Require active account or admin - sensor readings"
ON public.sensor_readings
AS RESTRICTIVE
FOR ALL
TO authenticated
USING (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
)
WITH CHECK (
    (SELECT private.is_admin())
    OR
    (SELECT private.is_active_user())
);

COMMIT;
