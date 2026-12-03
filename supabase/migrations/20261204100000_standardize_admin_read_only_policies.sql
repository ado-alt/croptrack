
BEGIN;

-- Standardize crop read access on the private Admin helper.
ALTER POLICY "Users can view permitted crops"
ON public.crops
USING (
    (SELECT private.is_admin())
    OR EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = crops.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Standardize farm input read access.
ALTER POLICY "Users can view permitted farm inputs"
ON public.farm_inputs
USING (
    (SELECT private.is_admin())
    OR EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = farm_inputs.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Farmers can create fields only for their own accounts.
ALTER POLICY "Users can create permitted fields"
ON public.fields
WITH CHECK (
    user_id = (SELECT auth.uid())
);

-- Farmers can delete only their own fields.
ALTER POLICY "Users can delete permitted fields"
ON public.fields
USING (
    user_id = (SELECT auth.uid())
);

-- Farmers can update only their own fields.
ALTER POLICY "Users can update permitted fields"
ON public.fields
USING (
    user_id = (SELECT auth.uid())
)
WITH CHECK (
    user_id = (SELECT auth.uid())
);

-- Farmers can view their own fields.
-- Admins can view all fields.
ALTER POLICY "Users can view permitted fields"
ON public.fields
USING (
    user_id = (SELECT auth.uid())
    OR (SELECT private.is_admin())
);

-- Standardize profile visibility.
ALTER POLICY "Users can view their own profile"
ON public.profiles
USING (
    id = (SELECT auth.uid())
    OR (SELECT private.is_admin())
);

-- Standardize sensor reading visibility.
ALTER POLICY "Users can view permitted sensor readings"
ON public.sensor_readings
USING (
    (SELECT private.is_admin())
    OR EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = sensor_readings.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Remove unnecessary anonymous execution access.
-- Keep authenticated access until all dependencies are verified.
REVOKE EXECUTE
ON FUNCTION public.is_admin()
FROM anon;

COMMIT;
