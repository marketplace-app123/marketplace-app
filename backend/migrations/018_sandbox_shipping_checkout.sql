begin;

create table public.sandbox_shipping_quotes (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid not null references public.listings(id),
  listing_updated_at timestamptz not null,
  shipping_cents integer not null check (shipping_cents between 0 and 10000000),
  service_code text not null,
  origin_postal_code text not null check (origin_postal_code ~ '^\d{5}$'),
  destination_postal_code text not null check (destination_postal_code ~ '^\d{5}$'),
  packages jsonb not null check (jsonb_typeof(packages)='array'),
  delivery text not null check (delivery in ('home','pickup')),
  service_point_id text,
  expires_at timestamptz not null default (now()+interval '15 minutes'),
  check ((delivery='pickup')=(service_point_id is not null))
);
alter table public.sandbox_shipping_quotes enable row level security;
revoke all on public.sandbox_shipping_quotes from anon, authenticated;
grant select,insert,delete on public.sandbox_shipping_quotes to service_role;
create index sandbox_shipping_quotes_expiry on public.sandbox_shipping_quotes(expires_at);

alter table public.sandbox_orders
  add column shipping_quote_id uuid references public.sandbox_shipping_quotes(id),
  drop constraint sandbox_orders_shipping_cents_check,
  drop constraint sandbox_orders_fulfillment_check,
  add constraint sandbox_orders_shipping_check check (
    (fulfillment in ('in_person','tucano_fiere') and shipping_cents=0 and shipping_quote_id is null)
    or (fulfillment='shipping' and shipping_cents between 0 and 10000000 and shipping_quote_id is not null)
  ),
  add unique (shipping_quote_id);

create function public.reserve_shipped_sandbox_order(item_uuid uuid, request_uuid uuid, quote_uuid uuid, agreed_offer uuid)
returns public.sandbox_orders language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := auth.uid();
  quote public.sandbox_shipping_quotes;
  reserved public.sandbox_orders;
begin
  if buyer is null or request_uuid is null or not exists (
    select 1 from public.commercial_settings where sandbox_orders_enabled
  ) then raise exception 'Ordini di prova disabilitati'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(buyer::text,1));
  select * into reserved from public.sandbox_orders where buyer_id=buyer and purchase_request_id=request_uuid;
  if found then
    if reserved.listing_id is distinct from item_uuid or reserved.shipping_quote_id is distinct from quote_uuid
      or reserved.fulfillment <> 'shipping' or reserved.accepted_offer_id is distinct from agreed_offer
      then raise exception 'Riferimento già usato per una richiesta diversa'; end if;
    return reserved;
  end if;

  select * into quote from public.sandbox_shipping_quotes
    where id=quote_uuid and buyer_id=buyer and listing_id=item_uuid and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Preventivo scaduto o non disponibile'; end if;

  reserved := public.reserve_sandbox_order(item_uuid,request_uuid,'in_person',agreed_offer);
  if not exists (
    select 1 from public.listings where id=item_uuid and updated_at=quote.listing_updated_at
  ) then raise exception 'Annuncio aggiornato dopo il preventivo'; end if;

  update public.sandbox_orders
    set fulfillment='shipping',shipping_quote_id=quote.id,shipping_cents=quote.shipping_cents
    where id=reserved.id returning * into reserved;
  return reserved;
end;
$$;
revoke all on function public.reserve_shipped_sandbox_order(uuid,uuid,uuid,uuid) from public;
grant execute on function public.reserve_shipped_sandbox_order(uuid,uuid,uuid,uuid) to authenticated;

commit;
