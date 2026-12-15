begin;

create table public.listing_content_authorizations (
  listing_id uuid not null references public.listings(id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default now(),
  primary key (listing_id, version)
);
alter table public.listing_content_authorizations enable row level security;
revoke all on public.listing_content_authorizations from public, anon, authenticated;

create function public.require_listing_content_authorization()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.listing_content_authorizations
    where listing_id = new.id and version = '2026-12-10'
  ) then
    raise exception 'Autorizzazione alla pubblicazione dell’annuncio mancante';
  end if;
  return new;
end;
$$;
revoke all on function public.require_listing_content_authorization() from public, anon, authenticated;

create trigger require_listing_content_authorization
before update of status on public.listings
for each row when (old.status is distinct from new.status and new.status = 'active')
execute function public.require_listing_content_authorization();

create function public.submit_market_listing(listing_uuid uuid, authorization_version text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if authorization_version is distinct from '2026-12-10' then
    raise exception 'Autorizzazione alla pubblicazione non valida';
  end if;
  perform 1 from public.listings
    where id = listing_uuid and seller_id = auth.uid() and status in ('pending', 'active')
    for update;
  if not found then
    raise exception 'Annuncio non disponibile per la pubblicazione';
  end if;
  insert into public.listing_content_authorizations(listing_id, version)
    values (listing_uuid, authorization_version) on conflict do nothing;
  return public.auto_approve_market_listing(listing_uuid, auth.uid());
end;
$$;
revoke all on function public.submit_market_listing(uuid,text) from public, anon, authenticated;
grant execute on function public.submit_market_listing(uuid,text) to authenticated;

commit;
