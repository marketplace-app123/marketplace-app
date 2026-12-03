begin;
alter table public.social_queue drop constraint social_queue_state_check;
alter table public.social_queue add constraint social_queue_state_check
  check (state in ('queued','claimed','submitted','posted','failed','cancelled'));

create function public.finish_social_submission(job_uuid uuid, next_state text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if next_state is null or next_state not in ('submitted','failed','cancelled') then
    raise exception 'Esito invio social non valido';
  end if;
  update public.social_queue set state=next_state where id=job_uuid and state='claimed';
  if not found then raise exception 'Attività social non disponibile'; end if;
end;
$$;
revoke all on function public.finish_social_submission(uuid,text) from public;
grant execute on function public.finish_social_submission(uuid,text) to service_role;
commit;
