
BEGIN;

-- =========================================================
-- CropTrack: Consolidated account lifecycle migration
-- Target: Hosted Supabase
-- =========================================================

-- ---------------------------------------------------------
-- Account status and contact fields
-- ---------------------------------------------------------

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivated_by UUID,
    ADD COLUMN IF NOT EXISTS auth_access_state TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS phone_number TEXT,
    ADD COLUMN IF NOT EXISTS address TEXT;

-- Add the deactivated_by foreign key if missing.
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

-- Prevent Admin accounts from becoming inactive.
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

-- Keep lifecycle status fields consistent.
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

-- ---------------------------------------------------------
-- Active account helper
-- ---------------------------------------------------------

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

REVOKE ALL ON FUNCTION private.is_active_user()
    FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.is_active_user()
    TO authenticated, postgres;

-- ---------------------------------------------------------
-- Protect the last active Admin
-- ---------------------------------------------------------

CREATE OR REPLACE FUNCTION private.prevent_last_active_admin_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    active_admin_count INTEGER;
BEGIN
    PERFORM pg_advisory_xact_lock(74123, 22026);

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

-- ---------------------------------------------------------
-- Restrict profile updates to contact information
-- ---------------------------------------------------------

REVOKE UPDATE ON TABLE public.profiles
    FROM PUBLIC, anon, authenticated;

GRANT UPDATE (phone_number, address)
    ON TABLE public.profiles
    TO authenticated;

DROP POLICY IF EXISTS
    "Users can update their own contact information"
    ON public.profiles;

DROP POLICY IF EXISTS
    "Users can update their own profile contact details"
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

-- ---------------------------------------------------------
-- Account status history
-- ---------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profile_status_history (
    id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    profile_id UUID NOT NULL,
    action TEXT NOT NULL
        CHECK (action IN ('deactivated', 'reactivated')),
    previous_is_active BOOLEAN NOT NULL,
    new_is_active BOOLEAN NOT NULL,
    auth_access_state TEXT NOT NULL
        CHECK (
            auth_access_state IN (
                'active',
                'pending_unban',
                'pending_ban',
                'banned'
            )
        ),
    changed_by UUID,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT profile_status_history_transition_check
        CHECK (previous_is_active IS DISTINCT FROM new_is_active)
);

CREATE INDEX IF NOT EXISTS profile_status_history_profile_changed_idx
    ON public.profile_status_history (profile_id, changed_at DESC);

ALTER TABLE public.profile_status_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.profile_status_history
    FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.profile_status_history
    TO authenticated;

DROP POLICY IF EXISTS "Admins can view profile status history"
    ON public.profile_status_history;

CREATE POLICY "Admins can view profile status history"
ON public.profile_status_history
FOR SELECT
TO authenticated
USING ((SELECT private.is_admin()));

-- ---------------------------------------------------------
-- Make account history immutable
-- ---------------------------------------------------------

CREATE OR REPLACE FUNCTION private.prevent_profile_status_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    RAISE EXCEPTION 'profile_status_history is immutable';
END;
$function$;

REVOKE ALL ON FUNCTION private.prevent_profile_status_history_mutation()
    FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS profile_status_history_block_update_delete
    ON public.profile_status_history;

CREATE TRIGGER profile_status_history_block_update_delete
BEFORE UPDATE OR DELETE
ON public.profile_status_history
FOR EACH ROW
EXECUTE FUNCTION private.prevent_profile_status_history_mutation();

DROP TRIGGER IF EXISTS profile_status_history_block_truncate
    ON public.profile_status_history;

CREATE TRIGGER profile_status_history_block_truncate
BEFORE TRUNCATE
ON public.profile_status_history
FOR EACH STATEMENT
EXECUTE FUNCTION private.prevent_profile_status_history_mutation();

-- ---------------------------------------------------------
-- Automatically record account status changes
-- ---------------------------------------------------------

CREATE OR REPLACE FUNCTION private.log_profile_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor_id UUID;
    v_actor_text TEXT;
BEGIN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active THEN
        v_actor_text := current_setting(
            'app.croptrack.status_changed_by',
            TRUE
        );

        IF v_actor_text IS NOT NULL AND v_actor_text <> '' THEN
            v_actor_id := v_actor_text::UUID;
        ELSE
            v_actor_id := NEW.deactivated_by;
        END IF;

        INSERT INTO public.profile_status_history (
            profile_id,
            action,
            previous_is_active,
            new_is_active,
            auth_access_state,
            changed_by
        )
        VALUES (
            NEW.id,
            CASE
                WHEN NEW.is_active THEN 'reactivated'
                ELSE 'deactivated'
            END,
            OLD.is_active,
            NEW.is_active,
            NEW.auth_access_state,
            v_actor_id
        );
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.log_profile_status_change()
    FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS profiles_log_status_change
    ON public.profiles;

CREATE TRIGGER profiles_log_status_change
AFTER UPDATE OF is_active
ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION private.log_profile_status_change();

-- ---------------------------------------------------------
-- Admin-only farmer account activation/deactivation
-- ---------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_farmer_account_status(
    p_farmer_id UUID,
    p_actor_id UUID,
    p_is_active BOOLEAN
)
RETURNS TABLE (
    ok BOOLEAN,
    code TEXT,
    is_active BOOLEAN,
    auth_access_state TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor_role TEXT;
    v_target_role TEXT;
    v_current_is_active BOOLEAN;
    v_current_auth_state TEXT;
BEGIN
    IF p_farmer_id IS NULL
       OR p_actor_id IS NULL
       OR p_is_active IS NULL THEN
        RETURN QUERY
        SELECT FALSE, 'INVALID_INPUT', NULL::BOOLEAN, NULL::TEXT;
        RETURN;
    END IF;

    PERFORM pg_advisory_xact_lock(74123, 22026);

    SELECT p.role
    INTO v_actor_role
    FROM public.profiles AS p
    WHERE p.id = p_actor_id
      AND p.is_active IS TRUE
      AND p.auth_access_state = 'active'
    FOR SHARE;

    IF NOT FOUND OR v_actor_role <> 'admin' THEN
        RETURN QUERY
        SELECT FALSE, 'ACTOR_NOT_ADMIN', NULL::BOOLEAN, NULL::TEXT;
        RETURN;
    END IF;

    SELECT p.role, p.is_active, p.auth_access_state
    INTO v_target_role, v_current_is_active, v_current_auth_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT FALSE, 'FARMER_NOT_FOUND', NULL::BOOLEAN, NULL::TEXT;
        RETURN;
    END IF;

    IF v_target_role <> 'farmer' THEN
        RETURN QUERY
        SELECT FALSE, 'TARGET_NOT_FARMER',
            v_current_is_active, v_current_auth_state;
        RETURN;
    END IF;

    IF v_current_is_active = p_is_active THEN
        RETURN QUERY
        SELECT TRUE, 'NO_CHANGE',
            v_current_is_active, v_current_auth_state;
        RETURN;
    END IF;

    IF v_current_auth_state IN ('pending_ban', 'pending_unban') THEN
        RETURN QUERY
        SELECT FALSE, 'AUTH_SYNC_PENDING',
            v_current_is_active, v_current_auth_state;
        RETURN;
    END IF;

    PERFORM set_config(
        'app.croptrack.status_changed_by',
        p_actor_id::TEXT,
        TRUE
    );

    UPDATE public.profiles AS p
    SET
        is_active = p_is_active,
        deactivated_at = CASE
            WHEN p_is_active THEN NULL
            ELSE clock_timestamp()
        END,
        deactivated_by = CASE
            WHEN p_is_active THEN NULL
            ELSE p_actor_id
        END,
        auth_access_state = CASE
            WHEN p_is_active THEN 'pending_unban'
            ELSE 'pending_ban'
        END
    WHERE p.id = p_farmer_id;

    RETURN QUERY
    SELECT TRUE, 'UPDATED', p.is_active, p.auth_access_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_farmer_account_status(UUID, UUID, BOOLEAN)
    FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.set_farmer_account_status(UUID, UUID, BOOLEAN)
    TO service_role;

-- ---------------------------------------------------------
-- Finalize Auth ban/unban state
-- ---------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_farmer_auth_access_state(
    p_farmer_id UUID,
    p_actor_id UUID,
    p_expected_is_active BOOLEAN,
    p_new_auth_access_state TEXT
)
RETURNS TABLE (
    ok BOOLEAN,
    code TEXT,
    auth_access_state TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_actor_role TEXT;
    v_target_role TEXT;
    v_current_is_active BOOLEAN;
    v_current_auth_state TEXT;
BEGIN
    IF p_farmer_id IS NULL
       OR p_actor_id IS NULL
       OR p_expected_is_active IS NULL
       OR p_new_auth_access_state IS NULL THEN
        RETURN QUERY
        SELECT FALSE, 'INVALID_INPUT', NULL::TEXT;
        RETURN;
    END IF;

    IF (
        p_expected_is_active IS TRUE
        AND p_new_auth_access_state <> 'active'
    ) OR (
        p_expected_is_active IS FALSE
        AND p_new_auth_access_state <> 'banned'
    ) THEN
        RETURN QUERY
        SELECT FALSE, 'INVALID_AUTH_STATE', NULL::TEXT;
        RETURN;
    END IF;

    PERFORM pg_advisory_xact_lock(74123, 22026);

    SELECT p.role
    INTO v_actor_role
    FROM public.profiles AS p
    WHERE p.id = p_actor_id
      AND p.is_active IS TRUE
      AND p.auth_access_state = 'active'
    FOR SHARE;

    IF NOT FOUND OR v_actor_role <> 'admin' THEN
        RETURN QUERY
        SELECT FALSE, 'ACTOR_NOT_ADMIN', NULL::TEXT;
        RETURN;
    END IF;

    SELECT p.role, p.is_active, p.auth_access_state
    INTO v_target_role, v_current_is_active, v_current_auth_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY
        SELECT FALSE, 'FARMER_NOT_FOUND', NULL::TEXT;
        RETURN;
    END IF;

    IF v_target_role <> 'farmer' THEN
        RETURN QUERY
        SELECT FALSE, 'TARGET_NOT_FARMER', v_current_auth_state;
        RETURN;
    END IF;

    IF v_current_is_active IS DISTINCT FROM p_expected_is_active THEN
        RETURN QUERY
        SELECT FALSE, 'STATUS_CHANGED', v_current_auth_state;
        RETURN;
    END IF;

    IF v_current_auth_state = p_new_auth_access_state THEN
        RETURN QUERY
        SELECT TRUE, 'NO_CHANGE', v_current_auth_state;
        RETURN;
    END IF;

    IF (
        p_expected_is_active IS TRUE
        AND v_current_auth_state <> 'pending_unban'
    ) OR (
        p_expected_is_active IS FALSE
        AND v_current_auth_state <> 'pending_ban'
    ) THEN
        RETURN QUERY
        SELECT FALSE, 'AUTH_STATE_NOT_PENDING', v_current_auth_state;
        RETURN;
    END IF;

    UPDATE public.profiles AS p
    SET auth_access_state = p_new_auth_access_state
    WHERE p.id = p_farmer_id;

    RETURN QUERY
    SELECT TRUE, 'UPDATED', p.auth_access_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_farmer_auth_access_state(
    UUID, UUID, BOOLEAN, TEXT
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.set_farmer_auth_access_state(
    UUID, UUID, BOOLEAN, TEXT
) TO service_role;

COMMIT;
