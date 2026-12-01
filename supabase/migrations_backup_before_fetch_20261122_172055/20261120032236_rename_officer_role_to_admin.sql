-- Rename the elevated CropTrack role from officer to admin.
-- New registrations continue to receive the farmer role.
-- The helper may live in private (current hosted schema) or public (source bootstrap schema).

begin;

alter table public.profiles
    drop constraint if exists profiles_role_check;

update public.profiles
set role = 'admin'
where role = 'officer';

alter table public.profiles
    add constraint profiles_role_check
    check (role in ('farmer', 'admin'));

do $migration$
declare
    helper_schema text;
begin
    if to_regprocedure('private.is_officer()') is not null
       or to_regprocedure('private.is_admin()') is not null then
        helper_schema := 'private';
    elsif to_regprocedure('public.is_officer()') is not null
          or to_regprocedure('public.is_admin()') is not null then
        helper_schema := 'public';
    else
        raise exception 'Could not find the CropTrack role authorization helper.';
    end if;

    if to_regprocedure(helper_schema || '.is_officer()') is not null then
        execute format(
            'alter function %I.is_officer() rename to is_admin',
            helper_schema
        );
    end if;

    execute format($function$
        create or replace function %I.is_admin()
        returns boolean
        language sql
        stable
        security definer
        set search_path = ''
        as $body$
            select exists (
                select 1
                from public.profiles
                where id = (select auth.uid())
                  and role = 'admin'
            );
        $body$;
    $function$, helper_schema);

    -- The public helper is explicitly restricted; private helpers retain their existing grants.
    if helper_schema = 'public' then
        execute 'revoke all on function public.is_admin() from public';
        execute 'grant execute on function public.is_admin() to authenticated';
    end if;
end;
$migration$;

commit;