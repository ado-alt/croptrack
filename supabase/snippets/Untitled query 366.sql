SELECT pg_get_functiondef(
  'public.set_farmer_auth_access_state(uuid, uuid, boolean, text)'::regprocedure
);