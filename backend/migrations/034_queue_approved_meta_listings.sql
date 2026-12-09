begin;

create function public.queue_approved_meta_listing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind <> 'wanted' and exists (
    select 1 from public.listing_social_consents where listing_id = new.id
  ) then
    insert into public.social_queue (listing_id, channel)
      values (new.id, 'facebook'), (new.id, 'instagram')
      on conflict (listing_id, channel) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.queue_approved_meta_listing() from public, anon, authenticated;

create trigger queue_approved_meta_listing
after update of status on public.listings
for each row when (old.status is distinct from new.status and new.status = 'active')
execute function public.queue_approved_meta_listing();

commit;
