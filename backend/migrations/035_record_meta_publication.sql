begin;
create function public.record_meta_publication(job_uuid uuid, post_reference text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if post_reference is null or post_reference !~ '^[0-9]+(_[0-9]+)?$' then
    raise exception 'Riferimento Meta non valido';
  end if;
  update public.social_queue set state='posted', external_reference=post_reference
  where id=job_uuid and channel in ('facebook','instagram') and state='claimed';
  if not found then raise exception 'Attività Meta non disponibile'; end if;
end;
$$;
revoke all on function public.record_meta_publication(uuid,text) from public, anon, authenticated;
grant execute on function public.record_meta_publication(uuid,text) to service_role;
commit;
