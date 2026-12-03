begin;

create table public.sandbox_listing_packages (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  postal_code text not null check (postal_code ~ '^[0-9]{5}$'),
  weight_grams integer not null check (weight_grams between 1 and 50000),
  length_cm integer not null check (length_cm between 1 and 250),
  width_cm integer not null check (width_cm between 1 and 250),
  height_cm integer not null check (height_cm between 1 and 250),
  revision uuid not null default gen_random_uuid()
);

alter table public.sandbox_listing_packages enable row level security;
revoke all on public.sandbox_listing_packages from public, anon, authenticated;
grant select on public.sandbox_listing_packages to authenticated, service_role;
create policy seller_reads_sandbox_package on public.sandbox_listing_packages
  for select to authenticated using (exists (
    select 1 from public.listings item where item.id=listing_id and item.seller_id=auth.uid()
  ));

create function public.save_sandbox_listing_package(
  item_uuid uuid, origin_postal text, grams integer, length integer, width integer, height integer
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.listings where id=item_uuid and seller_id=auth.uid()
    and kind in ('sale','lot') and status in ('pending','active','rejected') for update;
  if not found then raise exception 'Annuncio non disponibile per la spedizione'; end if;

  if origin_postal is null or origin_postal !~ '^[0-9]{5}$' or
    grams is null or grams not between 1 and 50000 or
    length is null or length not between 1 and 250 or
    width is null or width not between 1 and 250 or
    height is null or height not between 1 and 250 then
    raise exception 'CAP, peso o dimensioni del pacco non validi';
  end if;

  insert into public.sandbox_listing_packages as saved(listing_id,postal_code,weight_grams,length_cm,width_cm,height_cm)
    values (item_uuid,origin_postal,grams,length,width,height)
    on conflict (listing_id) do update set postal_code=excluded.postal_code,
      weight_grams=excluded.weight_grams,length_cm=excluded.length_cm,width_cm=excluded.width_cm,
      height_cm=excluded.height_cm,revision=gen_random_uuid()
    where (saved.postal_code,saved.weight_grams,saved.length_cm,saved.width_cm,saved.height_cm)
      is distinct from (excluded.postal_code,excluded.weight_grams,excluded.length_cm,excluded.width_cm,excluded.height_cm);
end;
$$;

revoke all on function public.save_sandbox_listing_package(uuid,text,integer,integer,integer,integer)
  from public, anon, authenticated;
grant execute on function public.save_sandbox_listing_package(uuid,text,integer,integer,integer,integer)
  to authenticated;

commit;
