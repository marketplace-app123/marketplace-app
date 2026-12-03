begin;
create table public.tucano_fair_days (
  fair_id text not null,
  day date not null check (extract(isodow from day) in (6,7)),
  name text not null check (char_length(name) between 1 and 200),
  hours text check (hours ~ '^([01][0-9]|2[0-3]):[0-5][0-9]–([01][0-9]|2[0-3]):[0-5][0-9]$'),
  current boolean not null default true,
  primary key (fair_id, day)
);
alter table public.tucano_fair_days enable row level security;
create policy read_tucano_calendar on public.tucano_fair_days for select to anon,authenticated using (current);
grant select on public.tucano_fair_days to anon,authenticated;
grant select on public.tucano_fair_days to service_role;

create table public.listing_fair_days (
  listing_id uuid not null references public.listings(id) on delete cascade,
  fair_id text not null,
  day date not null,
  pickup boolean not null default false,
  primary key (listing_id,fair_id,day),
  foreign key (fair_id,day) references public.tucano_fair_days(fair_id,day)
);
alter table public.listing_fair_days enable row level security;
create policy read_listing_fair_days on public.listing_fair_days for select to anon,authenticated
  using (exists (select 1 from public.listings l where l.id=listing_id));
grant select on public.listing_fair_days to anon,authenticated,service_role;

create function public.refresh_tucano_calendar(calendar jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(calendar) is distinct from 'array' or jsonb_array_length(calendar)<1 then
    raise exception 'Calendario vuoto o non valido';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(174801105);
  update public.tucano_fair_days set current=false where current;
  insert into public.tucano_fair_days(fair_id,day,name,hours)
    select e.id,d.day::date,e.name,e.hours
    from jsonb_to_recordset(calendar) as e(id text,name text,days jsonb,hours text)
    cross join lateral jsonb_array_elements_text(e.days) as d(day)
    on conflict (fair_id,day) do update set name=excluded.name,hours=excluded.hours,current=true;
  if not found then raise exception 'Nessuna data valida nel calendario'; end if;
end;
$$;
revoke all on function public.refresh_tucano_calendar(jsonb) from public;
grant execute on function public.refresh_tucano_calendar(jsonb) to service_role;

create function public.set_listing_fair_days(listing_uuid uuid, selections jsonb, enable_pickup boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.listings where id=listing_uuid and seller_id=auth.uid() and status='pending' for update;
  if not found then raise exception 'Annuncio non disponibile per queste modifiche'; end if;
  if jsonb_typeof(selections) is distinct from 'array' or exists (
    select 1 from jsonb_to_recordset(selections) as choice(fair_id text,day date)
    where not exists (select 1 from public.tucano_fair_days d where d.fair_id=choice.fair_id
      and d.day=choice.day and d.current and d.day>=(now() at time zone 'Europe/Rome')::date)
  ) then raise exception 'Seleziona solo date del calendario attuale'; end if;
  delete from public.listing_fair_days where listing_id=listing_uuid;
  insert into public.listing_fair_days(listing_id,fair_id,day,pickup)
    select distinct listing_uuid,choice.fair_id,choice.day,coalesce(enable_pickup,false)
    from jsonb_to_recordset(selections) as choice(fair_id text,day date);
end;
$$;
revoke all on function public.set_listing_fair_days(uuid,jsonb,boolean) from public;
grant execute on function public.set_listing_fair_days(uuid,jsonb,boolean) to authenticated;

-- Calendario pubblico iniziale acquisito il 3 dicembre 2026.
select public.refresh_tucano_calendar($calendar$[{"id": "2026-12-05-grande-mercatino-dellusato", "name": "Grande Mercatino dell’Usato", "days": ["2026-12-05", "2026-12-06"], "hours": "09:00–18:30"}, {"id": "2026-12-12-sbaracchiamo", "name": "Sbaracchiamo", "days": ["2026-12-12", "2026-12-13"], "hours": "09:00–18:30"}, {"id": "2026-12-12-fiera-di-santa-lucia", "name": "Fiera di Santa Lucia", "days": ["2026-12-12"], "hours": "09:00–18:30"}, {"id": "2026-12-13-militaria-expo-codevilla", "name": "Militaria Expo Codevilla", "days": ["2026-12-13"], "hours": "09:00–18:30"}, {"id": "2027-01-09-grande-mercatino-dellusato", "name": "Grande Mercatino dell’Usato", "days": ["2027-01-09", "2027-01-10"], "hours": "09:00–18:30"}, {"id": "2027-01-16-sbaracchiamo", "name": "Sbaracchiamo", "days": ["2027-01-16", "2027-01-17"], "hours": "09:00–18:30"}, {"id": "2027-01-23-tu-cosa-collezioni", "name": "Tu cosa collezioni?", "days": ["2027-01-23", "2027-01-24"], "hours": "09:00–18:30"}, {"id": "2027-01-30-svuotatutto", "name": "SvuotaTutto", "days": ["2027-01-30", "2027-01-31"], "hours": "09:00–18:30"}, {"id": "2027-02-14-cardmania", "name": "CardMania", "days": ["2027-02-14"], "hours": "09:00–18:30"}, {"id": "2027-02-28-minerali-in-fiera", "name": "Minerali in Fiera", "days": ["2027-02-28"], "hours": "09:00–18:30"}, {"id": "2027-03-07-sneakersmania", "name": "SneakersMania", "days": ["2027-03-07"], "hours": "09:00–18:30"}, {"id": "2027-03-21-vinylmania", "name": "VinylMania", "days": ["2027-03-21"], "hours": "09:00–18:30"}, {"id": "2027-04-18-giochiamo", "name": "Giochiamo", "days": ["2027-04-18"], "hours": "09:00–18:30"}]$calendar$::jsonb);
alter table public.sandbox_orders
  add column pickup_fair_id text,
  add column pickup_day date,
  add foreign key (pickup_fair_id,pickup_day) references public.tucano_fair_days(fair_id,day) match full;
drop function public.reserve_sandbox_order(uuid,uuid,text,uuid);
create function public.reserve_sandbox_order(
  item_uuid uuid, request_uuid uuid, delivery text, agreed_offer uuid default null,
  pickup_fair text default null, collection_day date default null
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
      or existing.accepted_offer_id is distinct from agreed_offer
      or existing.pickup_fair_id is distinct from pickup_fair or existing.pickup_day is distinct from collection_day then
      raise exception 'Riferimento già usato per una richiesta diversa';
    end if;
    return existing;
  end if;
  select * into item from public.listings where id=item_uuid and status='active' and kind in ('sale','lot') for update;
  if not found or item.seller_id=buyer or exists (
    select 1 from public.user_blocks b where (b.user_id,b.blocked_id) in ((buyer,item.seller_id),(item.seller_id,buyer))
  ) then raise exception 'Articolo non acquistabile'; end if;
  if delivery='tucano_fiere' then
    perform 1 from public.listing_fair_days f
      join public.tucano_fair_days d using(fair_id,day)
      where f.listing_id=item.id and f.fair_id=pickup_fair and f.day=collection_day
        and f.pickup and d.current and d.day>=(now() at time zone 'Europe/Rome')::date
      for share of d;
    if not found then raise exception 'Data di ritiro in fiera non disponibile'; end if;
  elsif pickup_fair is not null or collection_day is not null then
    raise exception 'La data di fiera è riservata al ritiro a Codevilla';
  end if;
  if agreed_offer is not null then
    select o.amount_cents into agreed from public.offers o join public.conversations c on c.id=o.conversation_id
      where o.id=agreed_offer and o.status='accepted' and c.listing_id=item.id and c.buyer_id=buyer
        and o.decided_at>=item.updated_at;
    if not found then raise exception 'Offerta non disponibile'; end if;
  end if;
  agreed := coalesce(agreed,item.price_cents);
  insert into public.sandbox_orders(purchase_request_id,listing_id,accepted_offer_id,buyer_id,seller_id,item_cents,protection_cents,dispute_hours,fulfillment,pickup_fair_id,pickup_day)
  values (request_uuid,item.id,agreed_offer,buyer,item.seller_id,agreed,
    (agreed::bigint*policy.buyer_fee_basis_points+5000)/10000+policy.buyer_fee_fixed_cents,policy.dispute_hours,delivery,pickup_fair,collection_day)
  returning * into existing;
  return existing;
end;
$$;

revoke all on function public.reserve_sandbox_order(uuid,uuid,text,uuid,text,date) from public;
grant execute on function public.reserve_sandbox_order(uuid,uuid,text,uuid,text,date) to authenticated;
commit;
