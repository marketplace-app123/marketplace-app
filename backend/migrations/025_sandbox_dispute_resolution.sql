begin;

alter table public.sandbox_buyer_disputes
  add column outcome text check (outcome in ('dismissed','refunded')),
  add column outcome_reason text check (char_length(outcome_reason) between 10 and 1000),
  add column resolved_at timestamptz,
  add constraint dispute_outcome_complete check (
    (outcome is null and outcome_reason is null and resolved_at is null)
    or (outcome is not null and outcome_reason is not null and resolved_at is not null)
  );

create function public.resolve_sandbox_buyer_dispute(order_uuid uuid, next_outcome text, explanation text)
returns void language plpgsql security definer set search_path = '' as $$
declare purchase public.sandbox_orders; decision_reason text := btrim(explanation);
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  if next_outcome is null or next_outcome not in ('dismissed','refunded') or
    decision_reason is null or char_length(decision_reason) not between 10 and 1000 then
    raise exception 'Esito o motivazione non validi';
  end if;
  select * into purchase from public.sandbox_orders where id=order_uuid for update;
  if not found then raise exception 'Ordine non disponibile'; end if;

  if next_outcome='refunded' and purchase.state<>'refunded' then
    raise exception 'Attendi la conferma del rimborso da Stripe';
  elsif next_outcome='dismissed' and (purchase.state<>'disputed' or exists (
    select 1 from public.sandbox_payment_events where order_id=order_uuid and event_kind='disputed'
  )) then
    raise exception 'La contestazione del gestore richiede una verifica separata';
  end if;

  update public.sandbox_buyer_disputes
    set outcome=next_outcome,outcome_reason=decision_reason,resolved_at=clock_timestamp()
    where order_id=order_uuid and outcome is null;
  if not found then raise exception 'Contestazione già chiusa o non disponibile'; end if;

  if next_outcome='dismissed' then
    update public.sandbox_orders set state=case when purchase.received_at is null then 'paid' else 'received' end
      where id=order_uuid;
  end if;
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'sandbox.dispute.resolved',order_uuid::text,jsonb_build_object('outcome',next_outcome));
end;
$$;

revoke all on function public.resolve_sandbox_buyer_dispute(uuid,text,text) from public, anon, authenticated;
grant execute on function public.resolve_sandbox_buyer_dispute(uuid,text,text) to authenticated;

commit;
