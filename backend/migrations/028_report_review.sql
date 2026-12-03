begin;

alter table public.reports
  add column review_state text not null default 'open'
    check (review_state in ('open','reviewing','action_taken','dismissed')),
  add column reviewed_at timestamptz,
  add column decision_reason text check (char_length(decision_reason) between 10 and 1000),
  add constraint report_decision_complete check (
    (review_state in ('open','reviewing') and reviewed_at is null and decision_reason is null)
    or (review_state in ('action_taken','dismissed') and reviewed_at is not null and decision_reason is not null)
  );

revoke insert on public.reports from authenticated;
grant insert(listing_id,reported_user_id,reason) on public.reports to authenticated;
create index pending_market_reports on public.reports(created_at) where review_state in ('open','reviewing');

create function public.review_market_report(report_uuid uuid, next_state text, explanation text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare previous_state text; decision text := btrim(explanation);
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  select review_state into previous_state from public.reports where id=report_uuid for update;
  if previous_state is null or next_state is null or not (
    (previous_state='open' and next_state='reviewing' and decision is null)
    or (previous_state='reviewing' and next_state in ('action_taken','dismissed')
      and coalesce(char_length(decision),0) between 10 and 1000)
  ) then raise exception 'Passaggio di moderazione non disponibile'; end if;
  update public.reports set review_state=next_state,decision_reason=decision,
    reviewed_at=case when next_state='reviewing' then null else clock_timestamp() end
    where id=report_uuid;
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'report.review',report_uuid::text,jsonb_build_object('previous',previous_state,'state',next_state));
end;
$$;

revoke all on function public.review_market_report(uuid,text,text) from public, anon, authenticated;
grant execute on function public.review_market_report(uuid,text,text) to authenticated;

commit;
