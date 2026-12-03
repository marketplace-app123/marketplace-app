begin;
create table public.privacy_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('export','deletion')),
  state text not null default 'open' check (state in ('open','processing','completed','rejected')),
  created_at timestamptz not null default now()
);
create unique index privacy_request_open on public.privacy_requests(requester_id,kind)
  where state in ('open','processing');
alter table public.privacy_requests enable row level security;
create policy own_privacy_request_read on public.privacy_requests for select to authenticated
  using (requester_id=auth.uid() or public.is_market_admin());
create policy own_privacy_request_add on public.privacy_requests for insert to authenticated
  with check (requester_id=auth.uid() and state='open' and created_at=now());

create table public.listing_social_consents (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  consented_at timestamptz not null default now()
);
alter table public.listing_social_consents enable row level security;
create policy social_consent_read on public.listing_social_consents for select to authenticated using (
  exists (select 1 from public.listings where id=listing_id and seller_id=auth.uid())
  or public.is_market_admin()
);
create policy social_consent_add on public.listing_social_consents for insert to authenticated with check (
  consented_at=now() and exists (
    select 1 from public.listings where id=listing_id and seller_id=auth.uid() and status in ('pending','active')
  )
);
create policy social_consent_remove on public.listing_social_consents for delete to authenticated using (
  exists (select 1 from public.listings where id=listing_id and seller_id=auth.uid())
);

create table public.social_queue (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id),
  channel text not null check (channel in ('facebook','instagram','tiktok','youtube')),
  scheduled_at timestamptz not null default now(),
  state text not null default 'queued' check (state in ('queued','claimed','posted','failed','cancelled')),
  claimed_at timestamptz,
  external_reference text,
  unique (listing_id,channel)
);
create index social_due on public.social_queue(state,scheduled_at);
alter table public.social_queue enable row level security;
create policy social_queue_admin_read on public.social_queue for select to authenticated using (public.is_market_admin());

create function public.enqueue_social(listing_uuid uuid, network text, publish_at timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare job uuid;
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if not exists (
    select 1 from public.listings l join public.listing_social_consents c on c.listing_id=l.id
      where l.id=listing_uuid and l.status='active'
  ) then raise exception 'Annuncio non disponibile per la promozione'; end if;
  insert into public.social_queue(listing_id,channel,scheduled_at)
    values (listing_uuid,network,publish_at) returning id into job;
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'social.enqueue',job::text,jsonb_build_object('channel',network));
  return job;
end;
$$;
revoke all on function public.enqueue_social(uuid,text,timestamptz) from public;
grant execute on function public.enqueue_social(uuid,text,timestamptz) to authenticated;

-- Called by the future publisher with service credentials. Claim order is deterministic,
-- and every claim revalidates the listing and the seller's current consent.
create function public.claim_social_job(network text)
returns setof public.social_queue language plpgsql security definer set search_path = '' as $$
begin
  update public.social_queue q set state='cancelled' where q.channel=network and q.state='queued'
    and not exists (
      select 1 from public.listings l join public.listing_social_consents c on c.listing_id=l.id
        where l.id=q.listing_id and l.status='active'
    );
  return query
    with available as (
      select q.id from public.social_queue q
      where q.channel=network and q.state='queued' and q.scheduled_at<=now()
      order by q.scheduled_at,q.id limit 1 for update of q skip locked
    )
    update public.social_queue q set state='claimed',claimed_at=now()
      from available a where q.id=a.id returning q.*;
end;
$$;
revoke all on function public.claim_social_job(text) from public;
grant execute on function public.claim_social_job(text) to service_role;
commit;
