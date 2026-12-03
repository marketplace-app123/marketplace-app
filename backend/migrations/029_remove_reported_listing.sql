begin;

create function public.remove_reported_listing(report_uuid uuid, explanation text)
returns void language plpgsql security definer set search_path = '' as $$
declare report public.reports; decision text := btrim(explanation);
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if decision is null or char_length(decision) not between 10 and 1000 then
    raise exception 'Motivazione non valida';
  end if;
  select * into report from public.reports where id=report_uuid and review_state='reviewing' for update;
  if not found or report.listing_id is null then raise exception 'Segnalazione di annuncio non disponibile'; end if;

  update public.listings set status='rejected',updated_at=now()
    where id=report.listing_id and status='active';
  if not found then raise exception 'Annuncio pubblico non disponibile'; end if;
  perform public.review_market_report(report_uuid,'action_taken',decision);
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'listing.removed_by_report',report.listing_id::text,jsonb_build_object('report_id',report_uuid));
end;
$$;

revoke all on function public.remove_reported_listing(uuid,text) from public, anon, authenticated;
grant execute on function public.remove_reported_listing(uuid,text) to authenticated;

commit;
