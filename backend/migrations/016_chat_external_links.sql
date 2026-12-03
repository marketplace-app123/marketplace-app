begin;

create or replace function public.send_message(conversation_uuid uuid, message_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare sender uuid := auth.uid(); recipient uuid;
begin
  select case when buyer_id=sender then seller_id else buyer_id end into recipient
  from public.conversations where id=conversation_uuid and sender in (buyer_id,seller_id);
  if recipient is null or exists (
    select 1 from public.user_blocks where (user_id,blocked_id) in ((sender,recipient),(recipient,sender))
  ) then raise exception 'Invio non disponibile'; end if;
  -- Match common URL forms, bare domains and email addresses without rejecting decimal amounts.
  if pg_catalog.translate(message_body, U&'\3002\FF0E\FF61', '...') ~*
    '(https?://|www\.|[[:alnum:]-]+\.[[:alpha:]]{2,63}([[:space:][:punct:]]|$)|[[:alnum:]-]+\.xn--[a-z0-9-]+|([0-9]{1,3}\.){3}[0-9]{1,3})'
    then raise exception 'I link esterni non sono consentiti';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(sender::text,0));
  if (select count(*) from public.messages where sender_id=sender and created_at > now()-interval '1 minute')>=12
    then raise exception 'Troppi messaggi. Riprova tra un minuto'; end if;
  insert into public.messages(conversation_id,sender_id,body) values (conversation_uuid,sender,btrim(message_body));
end;
$$;

commit;
