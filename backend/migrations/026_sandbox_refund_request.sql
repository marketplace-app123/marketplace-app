begin;

alter table public.sandbox_buyer_disputes add column refund_requested_at timestamptz;

create function public.request_sandbox_dispute_refund(order_uuid uuid)
returns public.sandbox_orders language plpgsql security definer set search_path = '' as $$
declare purchase public.sandbox_orders;
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if not exists (select 1 from public.commercial_settings where sandbox_orders_enabled) then
    raise exception 'Ordini di prova disabilitati';
  end if;
  select * into purchase from public.sandbox_orders where id=order_uuid for update;
  if not found or purchase.state<>'disputed' or purchase.payment_intent_id is null or exists (
    select 1 from public.sandbox_payment_events where order_id=order_uuid and event_kind='disputed'
  ) then raise exception 'Rimborso sandbox non disponibile'; end if;

  update public.sandbox_buyer_disputes set refund_requested_at=clock_timestamp()
    where order_id=order_uuid and outcome is null and refund_requested_at is null;
  if found then
    insert into public.admin_activity(administrator,action,target)
      values (auth.uid(),'sandbox.refund.requested',order_uuid::text);
  elsif not exists (
    select 1 from public.sandbox_buyer_disputes where order_id=order_uuid and outcome is null
      and refund_requested_at>clock_timestamp()-interval '23 hours'
  ) then raise exception 'Richiesta non disponibile o da riconciliare in Stripe'; end if;
  return purchase;
end;
$$;

revoke all on function public.request_sandbox_dispute_refund(uuid) from public, anon, authenticated;
grant execute on function public.request_sandbox_dispute_refund(uuid) to authenticated;

create function public.prevent_dismissal_with_requested_refund()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.refund_requested_at is not null and new.outcome='dismissed' then
    raise exception 'Il rimborso richiesto deve essere riconciliato prima di chiudere la contestazione';
  end if;
  return new;
end;
$$;
create trigger prevent_dismissal_with_requested_refund
  before update of outcome on public.sandbox_buyer_disputes
  for each row execute function public.prevent_dismissal_with_requested_refund();

commit;
