begin;

create table public.sandbox_buyer_disputes (
  order_id uuid primary key references public.sandbox_orders(id),
  reason text not null check (char_length(reason) between 10 and 1000),
  created_at timestamptz not null default now()
);
alter table public.sandbox_buyer_disputes enable row level security;
revoke all on public.sandbox_buyer_disputes from public, anon, authenticated;
grant select on public.sandbox_buyer_disputes to authenticated, service_role;
create policy read_sandbox_buyer_disputes on public.sandbox_buyer_disputes
  for select to authenticated using (public.is_market_admin() or exists (
    select 1 from public.sandbox_orders orders where orders.id=order_id and orders.buyer_id=auth.uid()
  ));

create function public.open_sandbox_buyer_dispute(order_uuid uuid, dispute_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare purchase public.sandbox_orders; reason text := btrim(dispute_reason);
begin
  if reason is null or char_length(reason) not between 10 and 1000 then
    raise exception 'Descrivi il problema usando da 10 a 1000 caratteri';
  end if;
  select * into purchase from public.sandbox_orders where id=order_uuid and buyer_id=auth.uid() for update;
  if not found then raise exception 'Ordine non disponibile per la contestazione'; end if;
  if exists (select 1 from public.sandbox_buyer_disputes where order_id=order_uuid) then return; end if;
  if purchase.state not in ('paid','received') or (
    purchase.state='received' and (purchase.received_at is null or
      clock_timestamp() >= purchase.received_at + make_interval(hours => purchase.dispute_hours))
  ) then raise exception 'Ordine non disponibile per la contestazione'; end if;

  insert into public.sandbox_buyer_disputes(order_id,reason) values (order_uuid,reason);
  update public.sandbox_orders set state='disputed' where id=order_uuid;
end;
$$;

revoke all on function public.open_sandbox_buyer_dispute(uuid,text) from public, anon, authenticated;
grant execute on function public.open_sandbox_buyer_dispute(uuid,text) to authenticated;

create or replace function public.record_sandbox_payment(
  order_uuid uuid, event_id text, event_kind text, intent_id text, paid_cents integer, payment_currency text
) returns void language plpgsql security definer set search_path = '' as $$
declare order_row public.sandbox_orders; event_row public.sandbox_payment_events;
begin
  if event_id is null or event_id !~ '^evt_[[:alnum:]]+$' or event_kind is null or
    event_kind not in ('paid','expired','refunded','disputed') then raise exception 'Evento di prova non valido'; end if;
  select * into order_row from public.sandbox_orders where id=order_uuid for update;
  if not found then raise exception 'Ordine non trovato'; end if;
  insert into public.sandbox_payment_events(event_reference,order_id,event_kind)
    values (event_id,order_uuid,event_kind) on conflict (event_reference) do nothing returning * into event_row;
  if not found then
    if not exists (
      select 1 from public.sandbox_payment_events e
      where e.event_reference=event_id and e.order_id=order_uuid and e.event_kind=record_sandbox_payment.event_kind
    ) then raise exception 'Evento già associato a un’operazione diversa'; end if;
    return;
  end if;
  if event_kind='expired' and order_row.state='reserved' then
    update public.sandbox_orders set state='expired' where id=order_uuid;
  elsif event_kind='paid' and order_row.state='reserved'
    and intent_id ~ '^pi_[[:alnum:]]+$' and paid_cents=order_row.total_cents and payment_currency='eur' then
    update public.sandbox_orders set state='paid',payment_intent_id=intent_id where id=order_uuid;
  elsif event_kind='refunded' and order_row.state in ('paid','received','disputed')
    and intent_id=order_row.payment_intent_id and paid_cents=order_row.total_cents and payment_currency='eur' then
    update public.sandbox_orders set state='refunded' where id=order_uuid;
  elsif event_kind='disputed' and order_row.state in ('paid','received','settled','disputed')
    and intent_id=order_row.payment_intent_id then
    update public.sandbox_orders set state='disputed' where id=order_uuid;
  else
    raise exception 'Evento non coerente con ordine, importi o stato';
  end if;
end;
$$;

commit;
