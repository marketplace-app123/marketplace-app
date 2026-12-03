begin;
create table public.free_promotion_claims (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id),
  service_code text not null references public.promotion_prices(code),
  listing_id uuid references public.listings(id),
  request_id uuid not null,
  entitlement text not null check (entitlement in ('launch','exhibitor')),
  window_started_at timestamptz not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  unique (seller_id,request_id),
  check (ends_at>starts_at)
);
create index promotion_claim_quota on public.free_promotion_claims(seller_id,service_code,entitlement,window_started_at);
alter table public.free_promotion_claims enable row level security;
create policy own_promotion_claims on public.free_promotion_claims for select to authenticated
  using (seller_id=auth.uid() or public.is_market_admin());
grant select on public.free_promotion_claims to authenticated;

create function public.claim_free_promotion(promotion_code text, item_uuid uuid, request_uuid uuid)
returns public.free_promotion_claims language plpgsql security definer set search_path = '' as $$
declare
  seller uuid := auth.uid();
  campaign public.commercial_settings;
  service public.promotion_prices;
  reward public.free_promotion_claims;
  starts timestamptz;
  ends timestamptz;
  source text;
  quota integer;
begin
  if seller is null or request_uuid is null then raise exception 'Richiesta non valida'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(seller::text,2));
  select * into reward from public.free_promotion_claims where seller_id=seller and request_id=request_uuid;
  if found then
    if reward.service_code is distinct from promotion_code or reward.listing_id is distinct from item_uuid then
      raise exception 'Riferimento già usato per una richiesta diversa';
    end if;
    return reward;
  end if;
  select * into campaign from public.commercial_settings where launched_at<=now();
  if not found then raise exception 'I servizi di lancio non sono ancora attivi'; end if;
  select * into service from public.promotion_prices where code=promotion_code and enabled;
  if not found then raise exception 'Servizio non disponibile'; end if;

  if service.code='premium' then
    if item_uuid is not null then raise exception 'La promozione riguarda il profilo'; end if;
  elsif not exists (
    select 1 from public.listings
    where id=item_uuid and seller_id=seller and status='active' and kind in ('sale','lot')
  ) then raise exception 'Annuncio non disponibile per la promozione'; end if;

  if now()<campaign.launched_at+make_interval(days=>campaign.launch_days) then
    source := 'launch';
    starts := campaign.launched_at;
    ends := starts+make_interval(days=>campaign.launch_days);
    quota := service.launch_quota;
  else
    select max(attended_at) into starts from public.verified_attendances
      where seller_id=seller and attended_at<=now();
    if starts is null or now()>=starts+make_interval(days=>campaign.exhibitor_days) then
      raise exception 'Nessuna promozione gratuita disponibile';
    end if;
    source := 'exhibitor';
    ends := starts+make_interval(days=>campaign.exhibitor_days);
    quota := service.exhibitor_quota;
  end if;

  if (select count(*) from public.free_promotion_claims where seller_id=seller
      and service_code=promotion_code and entitlement=source and window_started_at=starts)>=quota then
    raise exception 'Quota promozionale esaurita';
  end if;
  if exists (
    select 1 from public.free_promotion_claims where seller_id=seller and service_code=promotion_code
      and listing_id is not distinct from item_uuid and ends_at>now()
  ) then raise exception 'Promozione già attiva'; end if;
  insert into public.free_promotion_claims(seller_id,service_code,listing_id,request_id,entitlement,window_started_at,ends_at)
    values (seller,promotion_code,item_uuid,request_uuid,source,starts,
      least(ends,now()+make_interval(days=>service.duration_days)))
    returning * into reward;
  return reward;
end;
$$;
revoke all on function public.claim_free_promotion(text,uuid,uuid) from public;
grant execute on function public.claim_free_promotion(text,uuid,uuid) to authenticated;
commit;
