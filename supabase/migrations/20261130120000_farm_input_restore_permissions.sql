
BEGIN;

-- Remove the existing hosted and previous local policies.
DROP POLICY IF EXISTS "Users can update permitted farm inputs"
ON public.farm_inputs;

DROP POLICY IF EXISTS "Farmers can update inputs in own fields"
ON public.farm_inputs;

-- Farmers can edit and restore only their own farm inputs.
-- Admins remain read-only.
CREATE POLICY "Farmers can update inputs in own fields"
ON public.farm_inputs
FOR UPDATE
TO authenticated
USING (
    NOT (SELECT private.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields AS f
        WHERE f.id = farm_inputs.field_id
          AND f.user_id = (SELECT auth.uid())
    )
    AND (
        (deleted_at IS NULL AND deleted_by IS NULL)
        OR (
            deleted_at IS NOT NULL
            AND deleted_by = (SELECT auth.uid())
        )
    )
)
WITH CHECK (
    NOT (SELECT private.is_admin())
    AND EXISTS (
        SELECT 1
        FROM public.fields AS f
        WHERE f.id = farm_inputs.field_id
          AND f.user_id = (SELECT auth.uid())
    )
    AND (
        (deleted_at IS NULL AND deleted_by IS NULL)
        OR (
            deleted_at IS NOT NULL
            AND deleted_by = (SELECT auth.uid())
        )
    )
);

COMMIT;
