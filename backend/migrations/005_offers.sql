begin;
create table public.offers (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  proposed_by uuid not null references public.profiles(id),
  amount_cents integer not null check (amount_cents between 1 and 100000000),
  status text not null default 'open' check (status in ('open','countered','accepted','declined','withdrawn')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index offer_history on public.offers(conversation_id,created_at desc,id);
create unique index offer_conversation_open on public.offers(conversation_id) where status='open';
alter table public.offers enable row level security;
create policy participants_read on public.offers for select to authenticated using (
  exists (select 1 from public.conversations c where c.id=conversation_id)
);

create function public.lock_offer_conversation(conversation_uuid uuid)
returns public.conversations language plpgsql security definer set search_path = '' as $$
declare thread public.conversations;
begin
  select c.* into thread
  from public.conversations c
  join public.listings l on l.id=c.listing_id
  where c.id=conversation_uuid and l.status='active' and l.kind in ('sale','lot')
    and auth.uid() in (c.buyer_id,c.seller_id)
  for update of l,c;
  if not found or exists (
    select 1 from public.user_blocks b where (b.user_id,b.blocked_id) in (
      (thread.buyer_id,thread.seller_id),(thread.seller_id,thread.buyer_id)
    )
  ) then raise exception 'Offerte non disponibili per questa conversazione'; end if;
  return thread;
end;
$$;
revoke all on function public.lock_offer_conversation(uuid) from public;

create function public.propose_offer(conversation_uuid uuid, amount integer, replaces uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare thread public.conversations; proposal uuid;
begin
  thread := public.lock_offer_conversation(conversation_uuid);
  if exists (
    select 1 from public.offers where proposed_by=auth.uid() and created_at > now()-interval '10 seconds'
  ) then raise exception 'Attendi dieci secondi prima di inviare un’altra offerta'; end if;
  if replaces is not null then
    update public.offers set status='countered',decided_at=now()
      where id=replaces and conversation_id=thread.id and status='open' and proposed_by<>auth.uid();
    if not found then raise exception 'Offerta non disponibile per una controfferta'; end if;
  end if;
  insert into public.offers(conversation_id,proposed_by,amount_cents)
    values (thread.id,auth.uid(),amount) returning id into proposal;
  return proposal;
end;
$$;
create index offer_sender_rate on public.offers(proposed_by,created_at desc);

create function public.decide_offer(conversation_uuid uuid, offer_uuid uuid, decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare thread public.conversations;
begin
  thread := public.lock_offer_conversation(conversation_uuid);
  update public.offers set status=decision,decided_at=now()
    where id=offer_uuid and conversation_id=thread.id and status='open'
      and ((decision='withdrawn' and proposed_by=auth.uid())
        or (decision in ('accepted','declined') and proposed_by<>auth.uid()));
  if not found then raise exception 'Decisione non disponibile'; end if;
end;
$$;
revoke all on function public.propose_offer(uuid,integer,uuid) from public;
revoke all on function public.decide_offer(uuid,uuid,text) from public;
grant execute on function public.propose_offer(uuid,integer,uuid) to authenticated;
grant execute on function public.decide_offer(uuid,uuid,text) to authenticated;
commit;
