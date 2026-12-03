begin;
alter table public.commercial_settings add column sandbox_orders_enabled boolean not null default false;

create table public.sandbox_orders (
  id uuid primary key default gen_random_uuid(),
  purchase_request_id uuid not null,
  listing_id uuid not null references public.listings(id),
  accepted_offer_id uuid references public.offers(id),
  buyer_id uuid not null references public.profiles(id),
  seller_id uuid not null references public.profiles(id),
  item_cents integer not null check (item_cents between 1 and 100000000),
  shipping_cents integer not null default 0 check (shipping_cents=0),
  protection_cents integer not null check (protection_cents>=0),
  total_cents integer generated always as (item_cents+shipping_cents+protection_cents) stored,
  dispute_hours integer not null,
  fulfillment text not null check (fulfillment in ('in_person','tucano_fiere')),
  state text not null default 'reserved'
    check (state in ('reserved','paid','received','disputed','expired','refunded','settled')),
  payment_intent_id text unique,
  created_at timestamptz not null default now(),
  received_at timestamptz,
  unique (buyer_id,purchase_request_id),
  check (buyer_id<>seller_id)
);
create unique index reserve_one_listing on public.sandbox_orders(listing_id)
  where state not in ('expired','refunded');
create index sandbox_orders_buyer on public.sandbox_orders(buyer_id,created_at desc);
create index sandbox_orders_seller on public.sandbox_orders(seller_id,created_at desc);
alter table public.sandbox_orders enable row level security;
create policy sandbox_order_read on public.sandbox_orders for select to authenticated
  using (auth.uid() in (buyer_id,seller_id) or public.is_market_admin());

create table public.sandbox_payment_events (
  event_reference text primary key,
  order_id uuid not null references public.sandbox_orders(id),
  event_kind text not null check (event_kind in ('paid','expired','refunded','disputed')),
  recorded_at timestamptz not null default now()
);
alter table public.sandbox_payment_events enable row level security;

create function public.reserve_sandbox_order(
  item_uuid uuid, request_uuid uuid, delivery text, agreed_offer uuid default null
) returns public.sandbox_orders language plpgsql security definer set search_path = '' as $$
declare
  buyer uuid := auth.uid();
  item public.listings;
  existing public.sandbox_orders;
  policy public.commercial_settings;
  agreed integer;
begin
  select * into policy from public.commercial_settings where sandbox_orders_enabled;
  if not found or buyer is null then raise exception 'Ordini di prova disabilitati'; end if;
  if request_uuid is null then raise exception 'Riferimento di richiesta mancante'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(buyer::text,1));
  select * into existing from public.sandbox_orders where buyer_id=buyer and purchase_request_id=request_uuid;
  if found then
    if existing.listing_id is distinct from item_uuid or existing.fulfillment is distinct from delivery
      or existing.accepted_offer_id is distinct from agreed_offer then
      raise exception 'Riferimento già usato per una richiesta diversa';
    end if;
    return existing;
  end if;
  select * into item from public.listings where id=item_uuid and status='active' and kind in ('sale','lot') for update;
  if not found or item.seller_id=buyer or exists (
    select 1 from public.user_blocks b where (b.user_id,b.blocked_id) in ((buyer,item.seller_id),(item.seller_id,buyer))
  ) then raise exception 'Articolo non acquistabile'; end if;
  if agreed_offer is not null then
    select o.amount_cents into agreed from public.offers o join public.conversations c on c.id=o.conversation_id
      where o.id=agreed_offer and o.status='accepted' and c.listing_id=item.id and c.buyer_id=buyer
        and o.decided_at>=item.updated_at;
    if not found then raise exception 'Offerta non disponibile'; end if;
  end if;
  agreed := coalesce(agreed,item.price_cents);
  insert into public.sandbox_orders(purchase_request_id,listing_id,accepted_offer_id,buyer_id,seller_id,item_cents,protection_cents,dispute_hours,fulfillment)
  values (request_uuid,item.id,agreed_offer,buyer,item.seller_id,agreed,
    (agreed::bigint*policy.buyer_fee_basis_points+5000)/10000+policy.buyer_fee_fixed_cents,policy.dispute_hours,delivery)
  returning * into existing;
  return existing;
end;
$$;

create function public.record_sandbox_payment(
  order_uuid uuid, event_id text, event_kind text, intent_id text, paid_cents integer, payment_currency text
) returns void language plpgsql security definer set search_path = '' as $$
declare order_row public.sandbox_orders; event_row public.sandbox_payment_events;
begin
  if event_id is null or event_id !~ '^evt_[[:alnum:]]+$' or event_kind is null or
    event_kind not in ('paid','expired','refunded','disputed') then raise exception 'Evento di prova non valido'; end if;
  select * into order_row from public.sandbox_orders where id=order_uuid for update;
  if not found then raise exception 'Ordine non trovato'; end if;
  insert into public.sandbox_payment_events(event_reference,order_id,event_kind)
    values (event_id,order_uuid,event_kind) on conflict (event_reference) do nothing returning * into event_row;
  if not found then
    if not exists (
      select 1 from public.sandbox_payment_events e
      where e.event_reference=event_id and e.order_id=order_uuid and e.event_kind=record_sandbox_payment.event_kind
    ) then raise exception 'Evento già associato a un’operazione diversa'; end if;
    return;
  end if;
  if event_kind='expired' and order_row.state='reserved' then
    update public.sandbox_orders set state='expired' where id=order_uuid;
  elsif event_kind='paid' and order_row.state='reserved'
    and intent_id ~ '^pi_[[:alnum:]]+$' and paid_cents=order_row.total_cents and payment_currency='eur' then
    update public.sandbox_orders set state='paid',payment_intent_id=intent_id where id=order_uuid;
  elsif event_kind='refunded' and order_row.state in ('paid','received','disputed')
    and intent_id=order_row.payment_intent_id and paid_cents=order_row.total_cents and payment_currency='eur' then
    update public.sandbox_orders set state='refunded' where id=order_uuid;
  elsif event_kind='disputed' and order_row.state in ('paid','received','settled')
    and intent_id=order_row.payment_intent_id then
    update public.sandbox_orders set state='disputed' where id=order_uuid;
  else
    raise exception 'Evento non coerente con ordine, importi o stato';
  end if;
end;
$$;

create function public.confirm_sandbox_receipt(order_uuid uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.sandbox_orders set state='received',received_at=now()
    where id=order_uuid and buyer_id=auth.uid() and state='paid';
  if not found then raise exception 'Conferma non disponibile'; end if;
end;
$$;

create function public.freeze_reserved_listing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.sandbox_orders o where o.listing_id=old.id and o.state in ('reserved','paid','received','disputed')) then
    raise exception 'L’annuncio è collegato a un ordine di prova in corso';
  end if;
  return new;
end;
$$;
create trigger freeze_reserved_listing before update on public.listings
  for each row execute function public.freeze_reserved_listing();

revoke all on function public.reserve_sandbox_order(uuid,uuid,text,uuid) from public;
revoke all on function public.record_sandbox_payment(uuid,text,text,text,integer,text) from public;
revoke all on function public.confirm_sandbox_receipt(uuid) from public;
revoke all on function public.freeze_reserved_listing() from public;
grant execute on function public.reserve_sandbox_order(uuid,uuid,text,uuid) to authenticated;
grant execute on function public.confirm_sandbox_receipt(uuid) to authenticated;
grant execute on function public.record_sandbox_payment(uuid,text,text,text,integer,text) to service_role;
commit;
