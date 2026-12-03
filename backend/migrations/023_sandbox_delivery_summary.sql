begin;

alter table public.sandbox_shipping_quotes
  add column service_point_name text check (char_length(service_point_name)<=160);

alter table public.sandbox_orders
  add column shipping_destination_postal_code text,
  add column shipping_service_point_id text,
  add column shipping_service_point_name text;

update public.sandbox_orders orders set
  shipping_destination_postal_code=quote.destination_postal_code,
  shipping_service_point_id=quote.service_point_id,
  shipping_service_point_name=quote.service_point_name
from public.sandbox_shipping_quotes quote
where orders.shipping_quote_id=quote.id;

create or replace function public.check_sandbox_order_package_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
declare selected public.sandbox_shipping_quotes;
begin
  select quote.* into selected from public.sandbox_shipping_quotes quote
  join public.sandbox_listing_packages parcel
    on parcel.listing_id=quote.listing_id and parcel.revision=quote.package_revision
  where quote.id=new.shipping_quote_id and quote.listing_id=new.listing_id;
  if not found then raise exception 'Il pacco è cambiato. Richiedi un nuovo preventivo'; end if;

  new.shipping_destination_postal_code := selected.destination_postal_code;
  new.shipping_service_point_id := selected.service_point_id;
  new.shipping_service_point_name := selected.service_point_name;
  return new;
end;
$$;

commit;
