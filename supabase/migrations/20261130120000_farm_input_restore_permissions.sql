BEGIN;

DROP POLICY IF EXISTS
    "Farmers can update inputs in own fields"
ON public.farm_inputs;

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
        -- Active records can be edited or removed.
        (deleted_at IS NULL AND deleted_by IS NULL)

        OR

        -- Archived records can only be restored by the farmer
        -- who originally removed them.
        (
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
        -- Restored or active record.
        (deleted_at IS NULL AND deleted_by IS NULL)

        OR

        -- Archived by its own farmer.
        (
            deleted_at IS NOT NULL
            AND deleted_by = (SELECT auth.uid())
        )
    )
);

COMMIT;