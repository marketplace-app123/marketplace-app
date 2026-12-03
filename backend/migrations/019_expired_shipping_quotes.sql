begin;

create function public.prune_expired_sandbox_shipping_quotes()
returns integer language sql security definer set search_path = '' as $$
  with candidates as (
    select quote.id from public.sandbox_shipping_quotes quote
    where quote.expires_at < now()
      and not exists (
        select 1 from public.sandbox_orders orders where orders.shipping_quote_id=quote.id
      )
    order by quote.expires_at, quote.id
    limit 1000
    for update of quote skip locked
  ), deleted as (
    delete from public.sandbox_shipping_quotes quote using candidates
      where quote.id=candidates.id
      returning quote.id
  )
  select count(*)::integer from deleted;
$$;

revoke all on function public.prune_expired_sandbox_shipping_quotes() from public, anon, authenticated;
grant execute on function public.prune_expired_sandbox_shipping_quotes() to service_role;

commit;
