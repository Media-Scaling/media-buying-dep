-- 0018 — Ad test runs move the client's last_update (backlog C17 follow-up)
--
-- Decided by Jesiel on 2026-12-01: starting an ad test run (insert) and changing a
-- run's status move clients.last_update to now(), like requirement changes do
-- (private.touch_client_from_requirement, 0014).
--
-- * trg_90_touch_client_from_ad_test_run: AFTER INSERT OR UPDATE OF status on
--   public.ad_test_runs. On UPDATE it only acts when status really changes, so
--   editing metrics, dates, campaign, ad set or notes does not touch the client.
-- * The trigger writes only clients.last_update, a bookkeeping field
--   (private.client_bookkeeping_fields): private.touch_client_update keeps the
--   explicit value and no client.updated history event is written. The run's own
--   history (ad_test_run.started / ad_test_run.updated) is unchanged from 0017.
-- * Deleting a run does not touch the client.
--
-- Non-destructive: one function, one trigger.

BEGIN;

CREATE OR REPLACE FUNCTION private.touch_client_from_ad_test_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.clients SET last_update = now() WHERE id = NEW.client_id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.touch_client_from_ad_test_run() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_90_touch_client_from_ad_test_run ON public.ad_test_runs;
CREATE TRIGGER trg_90_touch_client_from_ad_test_run
AFTER INSERT OR UPDATE OF status ON public.ad_test_runs
FOR EACH ROW EXECUTE FUNCTION private.touch_client_from_ad_test_run();

COMMENT ON COLUMN public.clients.last_update IS
  'Touched automatically when any client field changes, when a requirement changes status, link or notes, and (since 0018) when an ad test run starts or changes status.';

COMMIT;

-- Verification (read-only):
-- SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.ad_test_runs'::regclass AND NOT tgisinternal;
