begin;
-- Commercial settings are managed by trusted server operators only.
create table public.commercial_settings (
  singleton boolean primary key default true check (singleton),
  launched_at timestamptz,
  launch_days integer not null default 90 check (launch_days between 0 and 730),
  exhibitor_days integer not null default 30 check (exhibitor_days between 0 and 730),
  dispute_hours integer not null default 48 check (dispute_hours between 1 and 720),
  buyer_fee_basis_points integer not null default 500 check (buyer_fee_basis_points between 0 and 10000),
  buyer_fee_fixed_cents integer not null default 70 check (buyer_fee_fixed_cents between 0 and 100000000)
);
insert into public.commercial_settings default values;
alter table public.commercial_settings enable row level security;

create table public.promotion_prices (
  code text primary key,
  price_cents integer not null check (price_cents between 0 and 100000000),
  duration_days integer not null check (duration_days between 1 and 730),
  launch_quota integer not null default 1 check (launch_quota between 0 and 1000),
  exhibitor_quota integer not null default 1 check (exhibitor_quota between 0 and 1000),
  enabled boolean not null default true
);
insert into public.promotion_prices(code,price_cents,duration_days) values
 ('featured',99,1),('week',299,7),('social',299,1),('video',490,1),('social_bundle',790,1),('premium',990,30);
alter table public.promotion_prices enable row level security;

create table public.verified_attendances (
  seller_id uuid not null references public.profiles(id) on delete cascade,
  event_reference text not null,
  attended_at timestamptz not null,
  verified_at timestamptz not null default now(),
  primary key (seller_id,event_reference),
  check (attended_at<=verified_at)
);
create index attendance_latest on public.verified_attendances(seller_id,attended_at desc);
alter table public.verified_attendances enable row level security;

create function public.commercial_terms()
returns table (launch_ends_at timestamptz, launch_active boolean, exhibitor_eligible boolean,
  buyer_fee_basis_points integer, buyer_fee_fixed_cents integer)
language sql stable security definer set search_path = '' as $$
  select s.launched_at + make_interval(days=>s.launch_days),
    coalesce(now()>=s.launched_at and now()<s.launched_at+make_interval(days=>s.launch_days),false),
    exists (select 1 from public.verified_attendances a
      where a.seller_id=auth.uid() and a.attended_at<=now()
        and now()<a.attended_at+make_interval(days=>s.exhibitor_days)),
    s.buyer_fee_basis_points,s.buyer_fee_fixed_cents
  from public.commercial_settings s;
$$;
revoke all on function public.commercial_terms() from public;
grant execute on function public.commercial_terms() to anon,authenticated;
commit;
