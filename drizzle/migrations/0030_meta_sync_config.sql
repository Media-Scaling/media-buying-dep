-- 0030 - Meta sync secrets in Supabase Vault
--
-- The meta-sync Edge Function reads two secrets from Vault (encrypted at rest) instead of Edge
-- Function secrets: META_ACCESS_TOKEN (Meta system user token, ads_read) and META_SYNC_SECRET
-- (lets the scheduler start a sync). `npm run meta:store-token` writes them; no value is ever in
-- a migration or in the repo.
--
-- public.meta_sync_config() returns both. service_role only: signed-in users cannot run it.
-- Non-destructive: one new function, no data.

BEGIN;

CREATE FUNCTION public.meta_sync_config()
RETURNS TABLE (access_token text, sync_secret text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = 'META_ACCESS_TOKEN'),
    (SELECT s.decrypted_secret FROM vault.decrypted_secrets s WHERE s.name = 'META_SYNC_SECRET');
$$;

COMMENT ON FUNCTION public.meta_sync_config() IS
  'Secrets of the meta-sync Edge Function, from Vault. service_role only. Since 0030.';

REVOKE ALL ON FUNCTION public.meta_sync_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_sync_config() TO service_role;

COMMIT;
