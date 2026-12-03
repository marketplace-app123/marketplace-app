-- PostgreSQL / Supabase draft migration. Apply only to isolated development database.
create table public.profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null check (char_length(display_name) between 2 and 80),
 created_at timestamptz not null default now()
);
create table public.listings (
 id uuid primary key default gen_random_uuid(),
 seller_id uuid not null references public.profiles(id),
 title text not null check (char_length(title) between 3 and 120),
 description text not null check (char_length(description) between 1 and 5000),
 price_cents integer not null check (price_cents between 0 and 100000000),
 category text not null check (category in ('Moda','Casa','Vintage','Collezionismo','Giocattoli','Elettronica','Altro')),
 city text not null check (char_length(city) between 2 and 100),
 status text not null default 'pending' check (status in ('pending','active','rejected','sold','withdrawn')),
 created_at timestamptz not null default now()
);
create index listings_catalog on public.listings(status,category,created_at desc);
create table public.favorites (
 user_id uuid references public.profiles(id) on delete cascade,
 listing_id uuid references public.listings(id) on delete cascade,
 primary key(user_id,listing_id)
);
alter table public.profiles enable row level security;
alter table public.listings enable row level security;
alter table public.favorites enable row level security;
create policy profile_read on public.profiles for select using (true);
create policy profile_insert on public.profiles for insert to authenticated with check (id=auth.uid());
create policy profile_update on public.profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
create policy listing_read on public.listings for select using (status='active' or seller_id=auth.uid());
create policy listing_insert on public.listings for insert to authenticated with check (seller_id=auth.uid() and status='pending');
-- Edits to approved listings must go through a trusted server and return to moderation.
create policy favorite_read on public.favorites for select to authenticated using (user_id=auth.uid());
create policy favorite_insert on public.favorites for insert to authenticated with check (user_id=auth.uid() and exists(select 1 from public.listings l where l.id=listing_id and l.status='active'));
create policy favorite_delete on public.favorites for delete to authenticated using (user_id=auth.uid());
-- No client-side moderation, premium entitlement, payment or payout permissions.
revoke update, delete on public.listings from anon, authenticated;
