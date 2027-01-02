create extension if not exists pg_net;
create extension if not exists pg_cron;

select vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'market_meta_scheduler')
where not exists (select 1 from vault.secrets where name='market_meta_scheduler');

create or replace function public.verify_meta_scheduler(token text)
returns boolean language sql security definer set search_path='' as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name='market_meta_scheduler' and decrypted_secret=token
  );
$$;
revoke all on function public.verify_meta_scheduler(text) from public, anon, authenticated;
grant execute on function public.verify_meta_scheduler(text) to service_role;

-- Run after deploying market-meta-worker and confirming both Make publication receipts.
-- Replace PROJECT_REF with the Supabase project reference before executing this statement.
-- select cron.schedule('market-meta-publication', '*/5 * * * *', $schedule$
--   select net.http_post(
--     url:='https://PROJECT_REF.supabase.co/functions/v1/market-meta-worker',
--     headers:=jsonb_build_object('content-type','application/json','x-market-scheduler',
--       (select decrypted_secret from vault.decrypted_secrets where name='market_meta_scheduler')),
--     body:='{}'::jsonb,timeout_milliseconds:=55000
--   )
--   where exists (
--     select 1 from public.social_queue where channel in ('facebook','instagram')
--       and state='queued' and scheduled_at<=now()
--   );
-- $schedule$);
