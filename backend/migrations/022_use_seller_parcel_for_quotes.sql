begin;

alter table public.sandbox_shipping_quotes add column package_revision uuid;

create function public.check_sandbox_order_package_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.sandbox_shipping_quotes quote
    join public.sandbox_listing_packages parcel
      on parcel.listing_id=quote.listing_id and parcel.revision=quote.package_revision
    where quote.id=new.shipping_quote_id and quote.listing_id=new.listing_id
  ) then raise exception 'Il pacco è cambiato. Richiedi un nuovo preventivo'; end if;
  return new;
end;
$$;

revoke all on function public.check_sandbox_order_package_revision() from public, anon, authenticated;
create trigger check_sandbox_order_package_revision
  before update of shipping_quote_id on public.sandbox_orders
  for each row when (new.shipping_quote_id is not null and old.shipping_quote_id is distinct from new.shipping_quote_id)
  execute function public.check_sandbox_order_package_revision();

commit;
