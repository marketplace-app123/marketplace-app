begin;

create index market_reports_by_reporter_time on public.reports(reporter_id,created_at desc);

create function public.check_market_report_submission()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reporter_id=new.reported_user_id or exists (
    select 1 from public.listings where id=new.listing_id and seller_id=new.reporter_id
  ) then raise exception 'Puoi segnalare solo annunci o utenti diversi dal tuo profilo'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.reporter_id::text,30));
  if (select count(*) from public.reports where reporter_id=new.reporter_id
    and created_at > clock_timestamp()-interval '24 hours') >= 10 then
    raise exception 'Hai raggiunto il limite di segnalazioni per 24 ore';
  end if;
  return new;
end;
$$;

revoke all on function public.check_market_report_submission() from public, anon, authenticated;
create trigger check_market_report_submission
  before insert on public.reports for each row execute function public.check_market_report_submission();

commit;
