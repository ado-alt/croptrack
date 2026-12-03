
BEGIN;

-- Add account status and contact fields
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivated_by UUID,
    ADD COLUMN IF NOT EXISTS auth_access_state TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS phone_number TEXT,
    ADD COLUMN IF NOT EXISTS address TEXT;

-- Add deactivated_by foreign key if missing
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_deactivated_by_fkey'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_deactivated_by_fkey
            FOREIGN KEY (deactivated_by)
            REFERENCES public.profiles(id)
            ON DELETE SET NULL;
    END IF;
END
$$;

-- Ensure Admin accounts cannot be marked inactive
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_admin_must_remain_active'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_admin_must_remain_active
            CHECK (role <> 'admin' OR is_active IS TRUE);
    END IF;
END
$$;

-- Keep account status fields consistent
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'profiles_account_status_consistency_check'
          AND conrelid = 'public.profiles'::regclass
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_account_status_consistency_check
            CHECK (
                (
                    is_active IS TRUE
                    AND deactivated_at IS NULL
                    AND deactivated_by IS NULL
                    AND auth_access_state IN ('active', 'pending_unban')
                )
                OR
                (
                    is_active IS FALSE
                    AND deactivated_at IS NOT NULL
                    AND auth_access_state IN ('pending_ban', 'banned')
                )
            );
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS profiles_role_active_created_idx
    ON public.profiles (role, is_active, created_at DESC);

-- Check whether the signed-in user has active account access
CREATE OR REPLACE FUNCTION private.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.is_active IS TRUE
          AND p.auth_access_state = 'active'
    );
$function$;

REVOKE ALL ON FUNCTION private.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_active_user() TO authenticated, postgres;

-- Protect the last active, enabled Admin account
CREATE OR REPLACE FUNCTION private.prevent_last_active_admin_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    active_admin_count INTEGER;
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(74123, 22026);

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Permanent profile deletion is not allowed.';
    END IF;

    IF OLD.role = 'admin'
       AND OLD.is_active IS TRUE
       AND OLD.auth_access_state = 'active'
       AND (
           NEW.role IS DISTINCT FROM 'admin'
           OR NEW.is_active IS DISTINCT FROM TRUE
           OR NEW.auth_access_state IS DISTINCT FROM 'active'
       )
    THEN
        SELECT COUNT(*)
        INTO active_admin_count
        FROM public.profiles AS p
        WHERE p.role = 'admin'
          AND p.is_active IS TRUE
          AND p.auth_access_state = 'active';

        IF active_admin_count <= 1 THEN
            RAISE EXCEPTION
                'The last active Admin account cannot be deactivated, disabled, or demoted.';
        END IF;
    END IF;

    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS profiles_protect_last_active_admin
    ON public.profiles;

CREATE TRIGGER profiles_protect_last_active_admin
BEFORE DELETE OR UPDATE OF role, is_active, auth_access_state
ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION private.prevent_last_active_admin_change();

-- Restrict profile updates to contact fields
REVOKE UPDATE ON TABLE public.profiles FROM PUBLIC, anon, authenticated;

GRANT UPDATE (phone_number, address)
ON TABLE public.profiles
TO authenticated;

DROP POLICY IF EXISTS "Users can update their own contact information"
    ON public.profiles;

CREATE POLICY "Users can update their own contact information"
ON public.profiles
FOR UPDATE
TO authenticated
USING (
    id = (SELECT auth.uid())
    AND (SELECT private.is_active_user())
)
WITH CHECK (
    id = (SELECT auth.uid())
    AND (SELECT private.is_active_user())
);

COMMIT;
