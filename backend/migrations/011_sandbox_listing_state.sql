begin;
create or replace function public.freeze_reserved_listing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status='active' and new.status='sold' and exists (
    select 1 from public.sandbox_orders o where o.listing_id=old.id and o.state='paid'
  ) then return new; end if;
  if exists (
    select 1 from public.sandbox_orders o where o.listing_id=old.id and o.state in ('reserved','paid','received','disputed')
  ) then raise exception 'L’annuncio è collegato a un ordine di prova in corso'; end if;
  return new;
end;
$$;

create function public.sync_sandbox_listing_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.state='paid' and old.state='reserved' then
    update public.listings set status='sold',updated_at=now() where id=new.listing_id and status='active';
    if not found then raise exception 'Annuncio non disponibile al momento del pagamento di prova'; end if;
  elsif new.state='refunded' and old.state<>'refunded' then
    update public.listings set status='pending',updated_at=now() where id=new.listing_id and status='sold';
  end if;
  return new;
end;
$$;
revoke all on function public.sync_sandbox_listing_status() from public;
create trigger sandbox_sync_listing after update of state on public.sandbox_orders
  for each row execute function public.sync_sandbox_listing_status();
commit;
