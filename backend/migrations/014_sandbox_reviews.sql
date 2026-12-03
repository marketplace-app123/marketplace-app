begin;
alter table public.sandbox_orders add column listing_title text;
update public.sandbox_orders o set listing_title=l.title from public.listings l where l.id=o.listing_id;
alter table public.sandbox_orders alter column listing_title set not null;

create function public.capture_sandbox_listing_title()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select title into new.listing_title from public.listings where id=new.listing_id;
  return new;
end;
$$;
revoke all on function public.capture_sandbox_listing_title() from public;
create trigger sandbox_capture_listing_title before insert on public.sandbox_orders
  for each row execute function public.capture_sandbox_listing_title();

create table public.sandbox_order_reviews (
  order_id uuid primary key references public.sandbox_orders(id),
  rating smallint not null check (rating between 1 and 5),
  comment text not null check (char_length(comment)<=500),
  created_at timestamptz not null default now()
);
alter table public.sandbox_order_reviews enable row level security;
create policy sandbox_review_read on public.sandbox_order_reviews for select to authenticated
  using (exists (
    select 1 from public.sandbox_orders o where o.id=order_id
      and o.state in ('received','settled')
      and (auth.uid() in (o.buyer_id,o.seller_id) or public.is_market_admin())
  ));
grant select on public.sandbox_order_reviews to authenticated;

create function public.review_sandbox_order(order_uuid uuid, stars integer, review_comment text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare purchase public.sandbox_orders;
begin
  select * into purchase from public.sandbox_orders
    where id=order_uuid and buyer_id=auth.uid() for update;
  if not found or purchase.received_at is null or purchase.state not in ('received','settled') then
    raise exception 'La recensione è disponibile per chi ha confermato la ricezione';
  end if;
  if stars is null or stars not between 1 and 5 or char_length(coalesce(review_comment,''))>500 then
    raise exception 'Valutazione o commento non validi';
  end if;
  insert into public.sandbox_order_reviews(order_id,rating,comment)
    values (order_uuid,stars,btrim(coalesce(review_comment,'')))
    on conflict (order_id) do nothing;
  if not found and not exists (
    select 1 from public.sandbox_order_reviews r where r.order_id=order_uuid
      and r.rating=stars and r.comment=btrim(coalesce(review_comment,''))
  ) then raise exception 'Hai già inviato una recensione per questo ordine'; end if;
end;
$$;
revoke all on function public.review_sandbox_order(uuid,integer,text) from public;
grant execute on function public.review_sandbox_order(uuid,integer,text) to authenticated;
commit;
