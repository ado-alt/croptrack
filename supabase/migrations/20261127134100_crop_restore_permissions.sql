-- CropTrack: allow a farmer to restore only crop records they personally archived.
-- This changes the crop UPDATE row policy only. Admin stays read-only, and no
-- hard-DELETE permission or policy is introduced.

BEGIN;

DROP POLICY IF EXISTS "Farmers can update crops in own fields"
    ON public.crops;

CREATE POLICY "Farmers can update crops in own fields"
    ON public.crops
    FOR UPDATE
    TO authenticated
    USING (
        NOT (SELECT private.is_admin())
        AND EXISTS (
            SELECT 1
            FROM public.fields AS f
            WHERE f.id = crops.field_id
              AND f.user_id = (SELECT auth.uid())
        )
        AND (
            (deleted_at IS NULL AND deleted_by IS NULL)
            OR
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
            WHERE f.id = crops.field_id
              AND f.user_id = (SELECT auth.uid())
        )
        AND (
            (deleted_at IS NULL AND deleted_by IS NULL)
            OR
            (
                deleted_at IS NOT NULL
                AND deleted_by = (SELECT auth.uid())
            )
        )
    );

COMMIT;