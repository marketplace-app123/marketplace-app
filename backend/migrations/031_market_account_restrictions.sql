begin;

create table public.market_account_restrictions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 10 and 1000),
  restricted_at timestamptz not null default now()
);
alter table public.market_account_restrictions enable row level security;
revoke all on public.market_account_restrictions from public, anon, authenticated;
grant select on public.market_account_restrictions to authenticated;
create policy market_account_restriction_read on public.market_account_restrictions for select to authenticated
  using (user_id=auth.uid() or public.is_market_admin());

create function public.market_account_restricted(profile_uuid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.market_account_restrictions where user_id=profile_uuid);
$$;
revoke all on function public.market_account_restricted(uuid) from public;
grant execute on function public.market_account_restricted(uuid) to anon, authenticated;

alter policy listing_read on public.listings using (
  seller_id=auth.uid() or (status='active' and not public.market_account_restricted(seller_id))
);

create function public.set_market_account_restriction(profile_uuid uuid, restricted boolean, explanation text)
returns void language plpgsql security definer set search_path = '' as $$
declare decision text := btrim(explanation);
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if restricted is null or decision is null or char_length(decision) not between 10 and 1000 or
    profile_uuid is null or exists (select 1 from public.market_admins where user_id=profile_uuid) then
    raise exception 'Profilo o motivazione non disponibili per questa operazione';
  end if;
  perform 1 from public.profiles where id=profile_uuid for update;
  if not found then raise exception 'Profilo non disponibile'; end if;
  if restricted then
    insert into public.market_account_restrictions(user_id,reason)
      values(profile_uuid,decision) on conflict (user_id) do nothing;
  else
    delete from public.market_account_restrictions where user_id=profile_uuid;
  end if;
  if found then
    insert into public.admin_activity(administrator,action,target,details)
      values(auth.uid(),case when restricted then 'account.restricted' else 'account.restored' end,
        profile_uuid::text,jsonb_build_object('reason',decision));
  end if;
end;
$$;
revoke all on function public.set_market_account_restriction(uuid,boolean,text) from public;
grant execute on function public.set_market_account_restriction(uuid,boolean,text) to authenticated;

create function public.guard_restricted_market_activity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare buyer uuid; seller uuid;
begin
  if tg_table_name='listings' then
    if new.seller_id=auth.uid() and new.status in ('active','pending')
      and public.market_account_restricted(new.seller_id) then raise exception 'Account limitato'; end if;
    return new;
  elsif tg_table_name in ('sandbox_orders','conversations') then
    buyer := new.buyer_id;
    seller := new.seller_id;
  else
    select buyer_id,seller_id into buyer,seller from public.conversations where id=new.conversation_id;
  end if;
  if public.market_account_restricted(buyer) or public.market_account_restricted(seller) then
    raise exception 'Operazione non disponibile per questo account';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_restricted_market_activity() from public;
create trigger guard_restricted_listing before insert or update on public.listings
  for each row execute function public.guard_restricted_market_activity();
create trigger guard_restricted_conversation before insert on public.conversations
  for each row execute function public.guard_restricted_market_activity();
create trigger guard_restricted_message before insert on public.messages
  for each row execute function public.guard_restricted_market_activity();
create trigger guard_restricted_new_offer before insert on public.offers
  for each row execute function public.guard_restricted_market_activity();
create trigger guard_restricted_accepted_offer before update of status on public.offers
  for each row when (new.status='accepted' and old.status is distinct from new.status)
  execute function public.guard_restricted_market_activity();
create trigger guard_restricted_new_order before insert on public.sandbox_orders
  for each row execute function public.guard_restricted_market_activity();

commit;
