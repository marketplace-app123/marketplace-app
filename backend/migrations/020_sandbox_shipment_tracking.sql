begin;

alter table public.sandbox_orders
  add column shipment_tracking_code text,
  add constraint sandbox_order_tracking_format check (
    shipment_tracking_code is null or (
      fulfillment='shipping' and shipment_tracking_code ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$'
    )
  );

create function public.set_sandbox_shipment_tracking(order_uuid uuid, tracking_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare normalized text := btrim(tracking_code);
begin
  if normalized is null or normalized !~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$' then
    raise exception 'Codice di tracciamento non valido';
  end if;
  update public.sandbox_orders
    set shipment_tracking_code=normalized
    where id=order_uuid and seller_id=auth.uid() and state='paid' and fulfillment='shipping';
  if not found then raise exception 'Spedizione di prova non disponibile'; end if;
end;
$$;

revoke all on function public.set_sandbox_shipment_tracking(uuid,text) from public, anon, authenticated;
grant execute on function public.set_sandbox_shipment_tracking(uuid,text) to authenticated;

commit;
