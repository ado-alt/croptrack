-- Admin harvest review: confirm a report or return it for correction.
-- Confirming also marks the crop as completed.

create or replace function public.admin_review_harvest(
  p_report_id bigint,
  p_action text,
  p_correction_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   uuid := auth.uid();
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_reason text := nullif(btrim(coalesce(p_correction_reason, '')), '');
  v_report public.crop_harvest_reports;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = v_user and role = 'admin' and coalesce(is_active, true)
  ) then
    raise exception 'Only active administrators can review harvest reports'
      using errcode = '42501';
  end if;

  select * into v_report
  from public.crop_harvest_reports
  where id = p_report_id
  for update;

  if not found then
    raise exception 'Harvest report % not found', p_report_id using errcode = 'P0002';
  end if;

  if v_report.status <> 'awaiting_admin_verification' then
    raise exception 'Report is not awaiting verification (current status: %)', v_report.status
      using errcode = 'P0001';
  end if;

  if v_action in ('confirm', 'confirmed', 'approve', 'approved') then
    update public.crop_harvest_reports
    set status = 'confirmed',
        reviewed_at = now(),
        reviewed_by = v_user,
        correction_reason = null
    where id = p_report_id
    returning * into v_report;

    update public.crops
    set status = 'completed'
    where id = v_report.crop_id
      and status = 'active';

  elsif v_action in ('return', 'returned', 'return_for_correction',
                     'returned_for_correction', 'correction') then
    if v_reason is null then
      raise exception 'A reason for correction is required' using errcode = '22023';
    end if;

    update public.crop_harvest_reports
    set status = 'returned_for_correction',
        reviewed_at = now(),
        reviewed_by = v_user,
        correction_reason = v_reason
    where id = p_report_id
    returning * into v_report;

  else
    raise exception 'Unknown action: %', p_action using errcode = '22023';
  end if;

  return to_jsonb(v_report);
end;
$$;

revoke all on function public.admin_review_harvest(bigint, text, text) from public, anon;
grant execute on function public.admin_review_harvest(bigint, text, text) to authenticated;

notify pgrst, 'reload schema';