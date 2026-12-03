-- CropTrack profile contact fields and self-service update permissions.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone_number TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT;

-- Restrict profile updates to approved contact columns.
REVOKE UPDATE ON TABLE public.profiles FROM PUBLIC;
REVOKE UPDATE ON TABLE public.profiles FROM anon;
REVOKE UPDATE ON TABLE public.profiles FROM authenticated;

GRANT UPDATE (phone_number, address)
ON TABLE public.profiles
TO authenticated;

-- Preserve existing SELECT policies.
DROP POLICY IF EXISTS
  "Users can update their own profile contact details"
ON public.profiles;

CREATE POLICY
  "Users can update their own profile contact details"
ON public.profiles
FOR UPDATE
TO authenticated
USING (
  id = (SELECT auth.uid())
  AND private.is_active_user()
)
WITH CHECK (
  id = (SELECT auth.uid())
  AND private.is_active_user()
);