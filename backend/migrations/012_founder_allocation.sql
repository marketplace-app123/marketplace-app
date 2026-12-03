begin;
create table public.founding_seller_counter (
  singleton boolean primary key default true check (singleton),
  issued integer not null check (issued between 0 and 500)
);
alter table public.founding_seller_counter enable row level security;
insert into public.founding_seller_counter(issued)
select greatest(
  coalesce((select max(number) from public.founding_sellers),0),
  case when is_called then last_value::integer else 0 end
) from public.founding_seller_number;

create or replace function public.award_founding_seller()
returns trigger language plpgsql security definer set search_path = '' as $$
declare badge_number integer;
begin
  if new.status<>'active' or old.status='active' or new.kind='wanted' then return new; end if;
  if not exists (select 1 from public.commercial_settings where launched_at<=now()) then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(5062173);
  if exists (select 1 from public.founding_sellers where seller_id=new.seller_id) then return new; end if;
  update public.founding_seller_counter set issued=issued+1 where issued<500 returning issued into badge_number;
  if not found then return new; end if;
  insert into public.founding_sellers(seller_id,number) values (new.seller_id,badge_number);
  return new;
end;
$$;
drop sequence public.founding_seller_number;
commit;
