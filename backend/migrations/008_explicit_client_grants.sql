begin;
grant select on public.profiles, public.listings to anon,authenticated;
grant insert,update on public.profiles to authenticated;
grant insert on public.listings to authenticated;
grant select,insert,delete on public.favorites,public.user_blocks,public.listing_social_consents to authenticated;
grant select,insert on public.reports,public.privacy_requests to authenticated;
grant select on public.conversations,public.messages,public.offers,public.admin_activity,
  public.commercial_settings,public.promotion_prices,public.founding_sellers,public.social_queue,public.sandbox_orders
  to authenticated;
grant all on public.profiles,public.listings,public.favorites,public.user_blocks,public.reports,
  public.conversations,public.messages,public.commercial_settings,public.promotion_prices,
  public.verified_attendances,public.market_admins,public.admin_activity,public.founding_sellers,public.offers,
  public.privacy_requests,public.listing_social_consents,public.social_queue,public.sandbox_orders,public.sandbox_payment_events
  to service_role;
grant usage,select on sequence public.admin_activity_id_seq to service_role;
commit;
