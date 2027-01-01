-- Account deletion is explicit, password-verified by the Edge Function,
-- and restricted to the authenticated account. Existing requests are never swept.
-- The service-role-only RPCs are intentionally SECURITY INVOKER.
create table public.market_self_deletion_jobs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  request_id uuid not null unique references public.privacy_requests(id) on delete cascade,
  phase text not null check (phase in ('processing','ready','review')),
  created_at timestamptz not null default now()
);
alter table public.market_self_deletion_jobs enable row level security;
revoke all on table public.market_self_deletion_jobs from public, anon, authenticated;
grant select,insert,update on public.market_self_deletion_jobs to service_role;
-- These are server-only privileges, not app privileges. Existing RLS is unchanged.
grant select on public.free_promotion_claims, public.market_account_restrictions to service_role;
grant insert on public.market_account_restrictions to service_role;

-- A private, no-argument predicate is needed to prevent the signed-in user
-- from creating a new profile or uploading photos while deletion is underway.
create schema market_deletion_private;
revoke all on schema market_deletion_private from public, anon, authenticated;
grant usage on schema market_deletion_private to authenticated;
create function market_deletion_private.current_account_deleting()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.market_self_deletion_jobs
    where user_id=(select auth.uid()));
$$;
revoke all on function market_deletion_private.current_account_deleting() from public, anon, authenticated;
grant execute on function market_deletion_private.current_account_deleting() to authenticated;
create policy market_deletion_profile_create_guard on public.profiles
  as restrictive for insert to authenticated
  with check (not market_deletion_private.current_account_deleting());
create policy market_deletion_photo_create_guard on storage.objects
  as restrictive for insert to authenticated
  with check (not market_deletion_private.current_account_deleting());

-- Do not automatically erase records tied to transactions, reports, third-party
-- messages, moderation/attendance or external social publication. The existing
-- privacy queue handles these exceptions. No details about other users are returned.
create function public.market_self_deletion_has_hold(user_uuid uuid)
returns boolean language plpgsql stable security invoker set search_path = ''
as $$
declare has_connect boolean := false;
begin
  -- The shared live backend has Connect records; the original Android branch
  -- may not contain that optional sandbox migration. If present, always check it.
  if to_regclass('public.sandbox_connect_sellers') is not null then
    execute 'select exists (select 1 from public.sandbox_connect_sellers where seller_id=$1)' into has_connect using user_uuid;
  end if;
  return has_connect or
    exists (select 1 from public.market_admins where user_id=user_uuid)
    or exists (select 1 from public.admin_activity a
      where a.administrator=user_uuid or a.target=user_uuid::text
      or position(user_uuid::text in a.details::text)>0
      or exists(select 1 from public.listings l where l.seller_id=user_uuid and l.id::text=a.target))
    or exists (select 1 from public.conversations c
      where c.buyer_id=user_uuid or c.seller_id=user_uuid
      or exists(select 1 from public.listings l where l.seller_id=user_uuid and l.id=c.listing_id))
    or exists (select 1 from public.reports r
      where r.reporter_id=user_uuid or r.reported_user_id=user_uuid
      or exists(select 1 from public.listings l where l.seller_id=user_uuid and l.id=r.listing_id))
    or exists (select 1 from public.sandbox_orders o where o.buyer_id=user_uuid or o.seller_id=user_uuid
      or exists(select 1 from public.listings l where l.seller_id=user_uuid and l.id=o.listing_id))
    or exists (select 1 from public.social_queue q join public.listings l on l.id=q.listing_id where l.seller_id=user_uuid)
    or exists (select 1 from public.listing_social_consents c join public.listings l on l.id=c.listing_id where l.seller_id=user_uuid)
    or exists (select 1 from public.verified_attendances where seller_id=user_uuid)
    or exists (select 1 from public.free_promotion_claims where seller_id=user_uuid
      or exists(select 1 from public.listings l where l.seller_id=user_uuid and l.id=free_promotion_claims.listing_id))
    or exists (select 1 from public.privacy_requests r where r.requester_id=user_uuid and r.kind='export' and r.state in ('open','processing'))
    or exists (select 1 from storage.objects o where o.owner_id=user_uuid::text
      and not (o.bucket_id='listing-photos' and exists(
        select 1 from public.listings l where l.seller_id=user_uuid and l.id::text=split_part(o.name,'/',1))))
    or (select count(*) from storage.objects o join public.listings l on l.id::text=split_part(o.name,'/',1)
      where l.seller_id=user_uuid and o.bucket_id='listing-photos')>500;
end;
$$;
revoke all on function public.market_self_deletion_has_hold(uuid) from public, anon, authenticated;
grant execute on function public.market_self_deletion_has_hold(uuid) to service_role;

create function public.market_prepare_self_deletion(user_uuid uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  job public.market_self_deletion_jobs%rowtype;
  req_id uuid;
  req_state text;
  photos jsonb;
begin
  if user_uuid is null then raise exception 'Accesso richiesto'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(user_uuid::text,991));
  -- Lock the profile (and listings) before checking dependent records.
  perform 1 from public.profiles where id=user_uuid for update;
  perform 1 from public.listings where seller_id=user_uuid for update;
  select * into job from public.market_self_deletion_jobs where user_id=user_uuid;
  if found and job.phase='review' then return jsonb_build_object('status','manual_review'); end if;
  if job.user_id is null then
    -- Reuse an existing open request only after THIS user confirms again.
    insert into public.privacy_requests as r(requester_id,kind)
      values(user_uuid,'deletion')
      on conflict(requester_id,kind) where state in ('open','processing')
      do update set kind=excluded.kind
      returning id,state into req_id,req_state;
    if req_state='processing' or exists (select 1 from public.market_account_restrictions where user_id=user_uuid)
      or public.market_self_deletion_has_hold(user_uuid) then
      return jsonb_build_object('status','manual_review');
    end if;
    insert into public.market_self_deletion_jobs(user_id,request_id,phase)
      values(user_uuid,req_id,'processing');
    update public.privacy_requests set state='processing', updated_at=now() where id=req_id;
    -- The existing restriction guard blocks new marketplace activity. If the
    -- user never created a profile, the restrictive policies above suffice.
    insert into public.market_account_restrictions(user_id,reason)
      select id,'Eliminazione account in corso su richiesta dell’utente'
      from public.profiles where id=user_uuid on conflict(user_id) do nothing;
  elsif public.market_self_deletion_has_hold(user_uuid) then
    update public.market_self_deletion_jobs set phase='review' where user_id=user_uuid;
    return jsonb_build_object('status','manual_review');
  end if;
  select coalesce(jsonb_agg(o.name order by o.name),'[]'::jsonb) into photos
    from storage.objects o join public.listings l on l.id::text=split_part(o.name,'/',1)
    where o.bucket_id='listing-photos' and l.seller_id=user_uuid;
  return jsonb_build_object('status','processing','photos',photos);
end;
$$;
revoke all on function public.market_prepare_self_deletion(uuid) from public, anon, authenticated;
grant execute on function public.market_prepare_self_deletion(uuid) to service_role;

create function public.market_finish_self_deletion(user_uuid uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  job public.market_self_deletion_jobs%rowtype;
begin
  if user_uuid is null then raise exception 'Accesso richiesto'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(user_uuid::text,991));
  select * into job from public.market_self_deletion_jobs where user_id=user_uuid for update;
  if not found then raise exception 'Eliminazione non preparata'; end if;
  if job.phase='review' then return jsonb_build_object('status','manual_review'); end if;
  perform 1 from public.profiles where id=user_uuid for update;
  perform 1 from public.listings where seller_id=user_uuid for update;
  if public.market_self_deletion_has_hold(user_uuid) then
    update public.market_self_deletion_jobs set phase='review' where user_id=user_uuid;
    return jsonb_build_object('status','manual_review');
  end if;
  -- Storage must be deleted through its API, never by deleting SQL metadata.
  if exists (select 1 from storage.objects o where o.owner_id=user_uuid::text
      or (o.bucket_id='listing-photos' and exists(select 1 from public.listings l
        where l.seller_id=user_uuid and l.id::text=split_part(o.name,'/',1)))) then
    return jsonb_build_object('status','processing');
  end if;
  -- The only non-cascading optional records in this eligible path are unused
  -- shipping quotes. Never delete an order or other protected record.
  delete from public.sandbox_shipping_quotes q
    where (q.buyer_id=user_uuid or exists(select 1 from public.listings l where l.id=q.listing_id and l.seller_id=user_uuid))
      and not exists(select 1 from public.sandbox_orders o where o.shipping_quote_id=q.id);
  delete from public.listings where seller_id=user_uuid;
  update public.market_self_deletion_jobs set phase='ready' where user_id=user_uuid;
  -- The Edge Function now hard-deletes the Auth user. The profile, favorites,
  -- blocks, request and job cascade only after successful Auth deletion.
  return jsonb_build_object('status','ready');
end;
$$;
revoke all on function public.market_finish_self_deletion(uuid) from public, anon, authenticated;
grant execute on function public.market_finish_self_deletion(uuid) to service_role;
