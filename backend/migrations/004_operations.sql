begin;
create table public.market_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.market_admins enable row level security;

create table public.admin_activity (
  id bigint generated always as identity primary key,
  administrator uuid not null,
  action text not null,
  target text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.admin_activity enable row level security;

create function public.can_access_market_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.market_admins where user_id=auth.uid());
$$;
revoke all on function public.can_access_market_admin() from public;
grant execute on function public.can_access_market_admin() to authenticated;

create function public.is_market_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal'='aal2',false)
    and exists (select 1 from public.market_admins where user_id=auth.uid());
$$;
revoke all on function public.is_market_admin() from public;
grant execute on function public.is_market_admin() to authenticated;
create policy moderate_listings_read on public.listings for select to authenticated using (public.is_market_admin());
create policy moderate_photos_read on storage.objects for select to authenticated
  using (bucket_id='listing-photos' and public.is_market_admin());
create policy moderate_reports_read on public.reports for select to authenticated using (public.is_market_admin());
create policy read_admin_activity on public.admin_activity for select to authenticated using (public.is_market_admin());
create policy read_commercial_settings on public.commercial_settings for select to authenticated using (public.is_market_admin());
create policy read_promotion_prices on public.promotion_prices for select to authenticated using (public.is_market_admin());

create function public.moderate_listing(listing_uuid uuid, accepted boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if accepted is null then raise exception 'Esito mancante'; end if;
  update public.listings set status=case when accepted then 'active' else 'rejected' end, updated_at=now()
    where id=listing_uuid and status='pending';
  if not found then raise exception 'Annuncio non disponibile per la moderazione'; end if;
  insert into public.admin_activity(administrator,action,target)
    values (auth.uid(),case when accepted then 'listing.approved' else 'listing.rejected' end,listing_uuid::text);
end;
$$;

create function public.update_commercial_settings(
  launch_time timestamptz, free_days integer, attendance_days integer, claim_hours integer,
  protection_basis_points integer, protection_fixed_cents integer
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  update public.commercial_settings set launched_at=launch_time, launch_days=free_days,
    exhibitor_days=attendance_days, dispute_hours=claim_hours,
    buyer_fee_basis_points=protection_basis_points,buyer_fee_fixed_cents=protection_fixed_cents;
  insert into public.admin_activity(administrator,action,details)
    select auth.uid(),'commercial.settings',to_jsonb(s) from public.commercial_settings s;
end;
$$;

create function public.update_promotion_price(
  promotion_code text, amount_cents integer, valid_days integer,
  trial_quantity integer, exhibitor_quantity integer, is_enabled boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare updated public.promotion_prices;
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  update public.promotion_prices set price_cents=amount_cents,duration_days=valid_days,
    launch_quota=trial_quantity,exhibitor_quota=exhibitor_quantity,enabled=is_enabled
    where code=promotion_code returning * into updated;
  if not found then raise exception 'Servizio sconosciuto'; end if;
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'commercial.price',promotion_code,to_jsonb(updated));
end;
$$;

create function public.market_admin_counts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  return jsonb_build_object(
    'users',(select count(*) from auth.users),
    'active',(select count(*) from public.listings where status='active'),
    'pending',(select count(*) from public.listings where status='pending'),
    'reports',(select count(*) from public.reports)
  );
end;
$$;

revoke all on function public.moderate_listing(uuid,boolean) from public;
revoke all on function public.update_commercial_settings(timestamptz,integer,integer,integer,integer,integer) from public;
revoke all on function public.update_promotion_price(text,integer,integer,integer,integer,boolean) from public;
revoke all on function public.market_admin_counts() from public;
grant execute on function public.moderate_listing(uuid,boolean) to authenticated;
grant execute on function public.update_commercial_settings(timestamptz,integer,integer,integer,integer,integer) to authenticated;
grant execute on function public.update_promotion_price(text,integer,integer,integer,integer,boolean) to authenticated;
grant execute on function public.market_admin_counts() to authenticated;

create table public.founding_sellers (
  seller_id uuid primary key references public.profiles(id) on delete cascade,
  number integer not null unique check (number between 1 and 500),
  awarded_at timestamptz not null default now()
);
alter table public.founding_sellers enable row level security;
create policy own_founder_read on public.founding_sellers for select to authenticated using (seller_id=auth.uid());
create sequence public.founding_seller_number maxvalue 500 no cycle;
revoke all on sequence public.founding_seller_number from anon,authenticated;

create function public.award_founding_seller()
returns trigger language plpgsql security definer set search_path = '' as $$
declare badge_number integer;
begin
  if new.status<>'active' or old.status='active' then return new; end if;
  if not exists (select 1 from public.commercial_settings where launched_at<=now()) then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(5062173);
  if exists (select 1 from public.founding_sellers where seller_id=new.seller_id) then return new; end if;
  begin
    badge_number := nextval('public.founding_seller_number');
  exception when sequence_generator_limit_exceeded then
    return new;
  end;
  insert into public.founding_sellers(seller_id,number) values (new.seller_id,badge_number);
  return new;
end;
$$;
revoke all on function public.award_founding_seller() from public;
create trigger founder_after_approval after update of status on public.listings
  for each row execute function public.award_founding_seller();
commit;
