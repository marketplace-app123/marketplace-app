begin;

alter table public.privacy_requests add column updated_at timestamptz;
update public.privacy_requests set updated_at=created_at;
alter table public.privacy_requests alter column updated_at set default now();
alter table public.privacy_requests alter column updated_at set not null;

revoke insert on public.privacy_requests from authenticated;
grant insert(kind) on public.privacy_requests to authenticated;

create function public.request_market_privacy(request_kind text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare requester uuid := auth.uid(); request_id uuid;
begin
  if requester is null then raise exception 'Accesso richiesto'; end if;
  if request_kind is null or request_kind not in ('export','deletion') then
    raise exception 'Tipo di richiesta non valido';
  end if;
  insert into public.privacy_requests as request(requester_id,kind)
    values(requester,request_kind)
    on conflict(requester_id,kind) where state in ('open','processing')
    do update set kind=excluded.kind
    returning request.id into request_id;
  return request_id;
end;
$$;

create function public.set_market_privacy_state(request_uuid uuid, next_state text)
returns void language plpgsql security definer set search_path = '' as $$
declare previous_state text;
begin
  if not public.is_market_admin() then raise exception 'Accesso amministrativo riservato'; end if;
  select state into previous_state from public.privacy_requests
    where id=request_uuid for update;
  if previous_state is null
    or next_state is null
    or not (
      (previous_state='open' and next_state='processing')
      or (previous_state='processing' and next_state in ('completed','rejected'))
    )
    then raise exception 'Passaggio di stato non disponibile';
  end if;
  update public.privacy_requests set state=next_state,updated_at=clock_timestamp()
    where id=request_uuid;
  insert into public.admin_activity(administrator,action,target,details)
    values (auth.uid(),'privacy.state',request_uuid::text,
      jsonb_build_object('previous',previous_state,'state',next_state));
end;
$$;

revoke all on function public.request_market_privacy(text) from public;
grant execute on function public.request_market_privacy(text) to authenticated;
revoke all on function public.set_market_privacy_state(uuid,text) from public;
grant execute on function public.set_market_privacy_state(uuid,text) to authenticated;

commit;
