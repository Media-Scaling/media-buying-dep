-- 0032 - Meta: business portfolio id and hourly sync
--
-- 1. meta_sync_config() also returns META_BUSINESS_ID (Vault), the Business Manager clients share
--    their ad accounts with. meta-sync lists the shared accounts from it.
-- 2. Every hour the database calls the meta-sync Edge Function (pg_cron + pg_net), which reads
--    every client with an Ad account ID on its profile. The secret is read from Vault at run time,
--    so it is not stored in the job.
--
-- Non-destructive: no table or data changes. Rollback: SELECT cron.unschedule('meta-sync-hourly');
-- and the 0030 definition of meta_sync_config().

BEGIN;

SET LOCAL lock_timeout = '3s';

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- The return type changes, so the function is replaced in the same transaction.
DROP FUNCTION public.meta_sync_config();

CREATE FUNCTION public.meta_sync_config()
RETURNS TABLE (access_token text, sync_secret text, business_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = 'META_ACCESS_TOKEN'),
    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = 'META_SYNC_SECRET'),
    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = 'META_BUSINESS_ID');
$$;

COMMENT ON FUNCTION public.meta_sync_config() IS
  'Secrets and Business Manager id of the meta-sync Edge Function, from Vault. service_role only. Since 0030, business_id since 0032.';

REVOKE ALL ON FUNCTION public.meta_sync_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_sync_config() TO service_role;

-- Minute 7: away from the full hour, when many services call Meta.
SELECT cron.schedule('meta-sync-hourly', '7 * * * *', $job$
  SELECT net.http_post(
    url := 'https://xbixyeviiivzfbtbswsk.supabase.co/functions/v1/meta-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-meta-sync-secret', (SELECT c.sync_secret FROM public.meta_sync_config() c)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$job$);

COMMIT;
