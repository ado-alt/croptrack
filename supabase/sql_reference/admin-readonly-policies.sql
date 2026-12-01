-- Remove the earlier policies that included Admin write permission.
DROP POLICY IF EXISTS
"Users can add crops to permitted fields"
ON public.crops;

DROP POLICY IF EXISTS
"Users can update permitted crops"
ON public.crops;

DROP POLICY IF EXISTS
"Users can delete permitted crops"
ON public.crops;

-- Remove policies created by this migration if it is being reapplied.
DROP POLICY IF EXISTS
"Farmers can add crops to own fields"
ON public.crops;

DROP POLICY IF EXISTS
"Farmers can update crops in own fields"
ON public.crops;

DROP POLICY IF EXISTS
"Farmers can delete crops in own fields"
ON public.crops;

-- Farmers may create crops only on their own fields.
CREATE POLICY "Farmers can add crops to own fields"
ON public.crops
FOR INSERT
TO authenticated
WITH CHECK (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = crops.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Farmers may update crops only while the record belongs to their own field.
CREATE POLICY "Farmers can update crops in own fields"
ON public.crops
FOR UPDATE
TO authenticated
USING (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = crops.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
)
WITH CHECK (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = crops.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Farmers may delete crop records only from their own fields.
CREATE POLICY "Farmers can delete crops in own fields"
ON public.crops
FOR DELETE
TO authenticated
USING (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = crops.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Remove the earlier policies that included Admin write permission.
DROP POLICY IF EXISTS
"Users can add inputs to permitted fields"
ON public.farm_inputs;

DROP POLICY IF EXISTS
"Users can update permitted farm inputs"
ON public.farm_inputs;

DROP POLICY IF EXISTS
"Users can delete permitted farm inputs"
ON public.farm_inputs;

-- Remove policies created by this migration if it is being reapplied.
DROP POLICY IF EXISTS
"Farmers can add inputs to own fields"
ON public.farm_inputs;

DROP POLICY IF EXISTS
"Farmers can update inputs in own fields"
ON public.farm_inputs;

DROP POLICY IF EXISTS
"Farmers can delete inputs in own fields"
ON public.farm_inputs;

-- Farmers may create farm inputs only for fields they own.
CREATE POLICY "Farmers can add inputs to own fields"
ON public.farm_inputs
FOR INSERT
TO authenticated
WITH CHECK (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = farm_inputs.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Farmers may update farm inputs only while the record stays on their own field.
CREATE POLICY "Farmers can update inputs in own fields"
ON public.farm_inputs
FOR UPDATE
TO authenticated
USING (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = farm_inputs.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
)
WITH CHECK (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = farm_inputs.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);

-- Farmers may delete farm inputs only from their own fields.
CREATE POLICY "Farmers can delete inputs in own fields"
ON public.farm_inputs
FOR DELETE
TO authenticated
USING (
    NOT (SELECT public.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields
        WHERE fields.id = farm_inputs.field_id
          AND fields.user_id = (SELECT auth.uid())
    )
);