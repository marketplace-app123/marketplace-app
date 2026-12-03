begin;
create function public.confirm_exhibitor_attendance(
  profile_uuid uuid, event_code text, attendance_time timestamptz
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if event_code is null or char_length(btrim(event_code)) not between 2 and 120 or
    attendance_time is null or attendance_time>now() then raise exception 'Dati della presenza non validi'; end if;
  insert into public.verified_attendances(seller_id,event_reference,attended_at)
    values (profile_uuid,btrim(event_code),attendance_time)
    on conflict (seller_id,event_reference) do update set attended_at=excluded.attended_at,verified_at=now();
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'exhibitor.attended',profile_uuid::text,
      jsonb_build_object('event',btrim(event_code),'attended_at',attendance_time));
end;
$$;
create function public.is_verified_exhibitor(profile_uuid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.verified_attendances a
    where a.seller_id=profile_uuid and a.attended_at<=now());
$$;
revoke all on function public.confirm_exhibitor_attendance(uuid,text,timestamptz) from public;
revoke all on function public.is_verified_exhibitor(uuid) from public;
grant execute on function public.confirm_exhibitor_attendance(uuid,text,timestamptz) to authenticated;
grant execute on function public.is_verified_exhibitor(uuid) to anon,authenticated;
create policy read_attendance_admin on public.verified_attendances for select to authenticated using (public.is_market_admin());
grant select on public.verified_attendances to authenticated;
commit;
