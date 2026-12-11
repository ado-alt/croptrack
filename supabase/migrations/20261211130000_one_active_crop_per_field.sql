-- One active crop per field.
--
-- A new crop is rejected while the same field already has an active crop
-- (status = 'active' and not removed). The rule runs on INSERT only, so the
-- crops that already exist are not touched.
--
-- SECURITY DEFINER lets the check see every crop in the field, even ones
-- that row-level security would hide from the signed-in farmer.
-- The advisory lock stops two simultaneous inserts from both passing.

CREATE OR REPLACE FUNCTION private.prevent_second_active_crop()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    IF NEW.status = 'active' AND NEW.deleted_at IS NULL THEN

        PERFORM pg_catalog.pg_advisory_xact_lock(NEW.field_id);

        IF EXISTS (
            SELECT 1
            FROM public.crops AS c
            WHERE c.field_id = NEW.field_id
              AND c.status = 'active'
              AND c.deleted_at IS NULL
        ) THEN
            RAISE EXCEPTION 'This field already has an active crop. Harvest or remove it before adding a new crop.';
        END IF;

    END IF;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS crops_one_active_per_field
    ON public.crops;

CREATE TRIGGER crops_one_active_per_field
    BEFORE INSERT ON public.crops
    FOR EACH ROW
    EXECUTE FUNCTION private.prevent_second_active_crop();