begin;

alter table public.profiles
  add column seller_type text not null default 'private' check (seller_type in ('private','professional'));

alter table public.listings drop constraint listings_category_check;
alter table public.listings
  add constraint listings_category_check check (category in (
    'Moda','Casa','Vintage','Collezionismo','Giocattoli','Elettronica','Altro',
    'Antiquariato','Modernariato','Artigianato','Libri','Vinili'
  )),
  add column kind text not null default 'sale' check (kind in ('sale','wanted','lot')),
  add column updated_at timestamptz not null default now();

-- Publish and moderate through a trusted operator on the isolated database.
-- A seller edit always sends the record back to moderation.
create function public.edit_listing(
  listing_uuid uuid, new_title text, new_description text, new_price integer,
  new_category text, new_city text, new_kind text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.listings set title=new_title, description=new_description,
    price_cents=new_price, category=new_category, city=new_city, kind=new_kind,
    status='pending', updated_at=now()
  where id=listing_uuid and seller_id=auth.uid() and status in ('active','pending','rejected');
  if not found then raise exception 'Annuncio non modificabile'; end if;
end;
$$;
create function public.close_listing(listing_uuid uuid, final_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if final_status not in ('sold','withdrawn') then raise exception 'Stato non valido'; end if;
  update public.listings set status=final_status, updated_at=now()
  where id=listing_uuid and seller_id=auth.uid() and
    (status='active' or (status in ('pending','rejected') and final_status='withdrawn'));
  if not found then raise exception 'Annuncio non modificabile'; end if;
end;
$$;
revoke all on function public.edit_listing(uuid,text,text,integer,text,text,text) from public;
revoke all on function public.close_listing(uuid,text) from public;
grant execute on function public.edit_listing(uuid,text,text,integer,text,text,text) to authenticated;
grant execute on function public.close_listing(uuid,text) to authenticated;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('listing-photos','listing-photos',false,5242880,array['image/jpeg','image/png','image/webp']);

create policy listing_photo_read on storage.objects for select to anon,authenticated using (
  bucket_id='listing-photos' and exists (
    select 1 from public.listings l where l.id::text=(storage.foldername(name))[1]
      and (l.status='active' or l.seller_id=auth.uid())
  )
);
create policy listing_photo_insert on storage.objects for insert to authenticated with check (
  bucket_id='listing-photos'
  and cardinality(storage.foldername(name))=1
  and storage.filename(name) ~ '^[1-6]$'
  and exists (
    select 1 from public.listings l where l.id::text=(storage.foldername(name))[1]
      and l.seller_id=auth.uid() and l.status='pending'
  )
);

create table public.user_blocks (
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  primary key(user_id,blocked_id),
  check (user_id<>blocked_id)
);
alter table public.user_blocks enable row level security;
create policy own_block_read on public.user_blocks for select to authenticated using (user_id=auth.uid());
create policy own_block_add on public.user_blocks for insert to authenticated with check (user_id=auth.uid());
create policy own_block_remove on public.user_blocks for delete to authenticated using (user_id=auth.uid());

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  listing_id uuid references public.listings(id),
  reported_user_id uuid references public.profiles(id),
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  created_at timestamptz not null default now(),
  check (num_nonnulls(listing_id,reported_user_id)=1)
);
create unique index report_once_per_listing on public.reports(reporter_id,listing_id);
create unique index report_once_per_user on public.reports(reporter_id,reported_user_id);
alter table public.reports enable row level security;
create policy own_report_add on public.reports for insert to authenticated with check (reporter_id=auth.uid());
create policy own_report_read on public.reports for select to authenticated using (reporter_id=auth.uid());

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id),
  buyer_id uuid not null references public.profiles(id),
  seller_id uuid not null references public.profiles(id),
  unique (listing_id,buyer_id),
  check (buyer_id<>seller_id)
);
create index conversation_seller on public.conversations(seller_id);
create index conversation_buyer on public.conversations(buyer_id);
alter table public.conversations enable row level security;
create policy participants_read on public.conversations for select to authenticated
  using (auth.uid() in (buyer_id,seller_id));

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index messages_recent on public.messages(conversation_id,created_at desc,id);
alter table public.messages enable row level security;
create policy participants_read on public.messages for select to authenticated using (
  exists (select 1 from public.conversations c where c.id=conversation_id)
);

create function public.start_conversation(listing_uuid uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare buyer uuid := auth.uid(); seller uuid; conversation uuid;
begin
  select seller_id into seller from public.listings where id=listing_uuid and status='active';
  if buyer is null or seller is null or seller=buyer or exists (
    select 1 from public.user_blocks where (user_id,blocked_id) in ((buyer,seller),(seller,buyer))
  ) then raise exception 'Conversazione non disponibile'; end if;
  insert into public.conversations(listing_id,buyer_id,seller_id)
    values (listing_uuid,buyer,seller)
    on conflict (listing_id,buyer_id) do nothing returning id into conversation;
  if conversation is null then
    select id into conversation from public.conversations where listing_id=listing_uuid and buyer_id=buyer;
  end if;
  return conversation;
end;
$$;
create function public.send_message(conversation_uuid uuid, message_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare sender uuid := auth.uid(); recipient uuid;
begin
  select case when buyer_id=sender then seller_id else buyer_id end into recipient
  from public.conversations where id=conversation_uuid and sender in (buyer_id,seller_id);
  if recipient is null or exists (
    select 1 from public.user_blocks where (user_id,blocked_id) in ((sender,recipient),(recipient,sender))
  ) then raise exception 'Invio non disponibile'; end if;
  if message_body ~* '(https?://|www\.)' then raise exception 'I link esterni non sono consentiti'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(sender::text,0));
  if (select count(*) from public.messages where sender_id=sender and created_at > now()-interval '1 minute')>=12
    then raise exception 'Troppi messaggi. Riprova tra un minuto'; end if;
  insert into public.messages(conversation_id,sender_id,body) values (conversation_uuid,sender,btrim(message_body));
end;
$$;
create index messages_sender_rate on public.messages(sender_id,created_at desc);
revoke all on function public.start_conversation(uuid) from public;
revoke all on function public.send_message(uuid,text) from public;
grant execute on function public.start_conversation(uuid) to authenticated;
grant execute on function public.send_message(uuid,text) to authenticated;
commit;
