begin;

create function public.auto_approve_market_listing(listing_uuid uuid, seller_uuid uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare item public.listings;
begin
  select * into item from public.listings
    where id=listing_uuid and seller_id=seller_uuid for update;
  if not found or item.status not in ('pending','active') then
    raise exception 'Annuncio non disponibile per la pubblicazione';
  end if;
  if item.status='active' then return 'active'; end if;
  if public.market_account_restricted(seller_uuid)
    or not exists (select 1 from auth.users where id=seller_uuid and email_confirmed_at is not null)
    or (item.kind <> 'wanted' and not exists (
      select 1 from storage.objects where bucket_id='listing-photos'
        and name like listing_uuid::text || '/%' and storage.filename(name) ~ '^[1-6]$'
    ))
    or exists (select 1 from public.reports where listing_id=listing_uuid and review_state <> 'dismissed')
    or exists (select 1 from public.admin_activity where target=listing_uuid::text
      and action in ('listing.rejected','listing.removed_by_report'))
  then return 'pending'; end if;

  update public.listings set status='active', updated_at=now() where id=listing_uuid;
  insert into public.admin_activity(administrator,action,target,details)
    values (seller_uuid,'listing.auto_approved',listing_uuid::text,jsonb_build_object('actor','automatic'));
  return 'active';
end;
$$;
revoke all on function public.auto_approve_market_listing(uuid,uuid) from public, anon, authenticated;
grant execute on function public.auto_approve_market_listing(uuid,uuid) to service_role;

create function public.submit_market_listing(listing_uuid uuid)
returns text language sql security definer set search_path = '' as $$
  select public.auto_approve_market_listing(listing_uuid,auth.uid());
$$;
revoke all on function public.submit_market_listing(uuid) from public, anon, authenticated;
grant execute on function public.submit_market_listing(uuid) to authenticated;

commit;
