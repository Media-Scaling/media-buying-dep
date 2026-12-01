-- 0019 — Ad test run results also move the client's last_update (backlog C17 follow-up)
--
-- Decided by Jesiel on 2026-12-01: entering or changing a run's results (spend,
-- impressions, clicks, leads, booked_calls, sales, revenue) moves
-- clients.last_update to now(), like starting a run and changing its status
-- (0018). Campaign, ad set, dates and notes still do not.
--
-- * private.touch_client_from_ad_test_run() now also acts when any result column
--   really changes (IS DISTINCT FROM), so saving the same values does not touch.
-- * trg_90_touch_client_from_ad_test_run fires on INSERT and on UPDATE OF status
--   and the seven result columns.
-- * Unchanged from 0018: only the bookkeeping field last_update is written (no
--   client.updated event) and deleting a run does not touch the client. The run's
--   history events (0017) still log status changes only.
--
-- Non-destructive: replaces one function and one trigger.

BEGIN;

CREATE OR REPLACE FUNCTION private.touch_client_from_ad_test_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.spend IS DISTINCT FROM OLD.spend
     OR NEW.impressions IS DISTINCT FROM OLD.impressions
     OR NEW.clicks IS DISTINCT FROM OLD.clicks
     OR NEW.leads IS DISTINCT FROM OLD.leads
     OR NEW.booked_calls IS DISTINCT FROM OLD.booked_calls
     OR NEW.sales IS DISTINCT FROM OLD.sales
     OR NEW.revenue IS DISTINCT FROM OLD.revenue THEN
    UPDATE public.clients SET last_update = now() WHERE id = NEW.client_id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.touch_client_from_ad_test_run() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_90_touch_client_from_ad_test_run ON public.ad_test_runs;
CREATE TRIGGER trg_90_touch_client_from_ad_test_run
AFTER INSERT OR UPDATE OF status, spend, impressions, clicks, leads, booked_calls, sales, revenue
ON public.ad_test_runs
FOR EACH ROW EXECUTE FUNCTION private.touch_client_from_ad_test_run();

COMMENT ON COLUMN public.clients.last_update IS
  'Touched automatically when any client field changes, when a requirement changes status, link or notes, and when an ad test run starts or changes status (0018) or results (0019).';

COMMIT;

-- Verification (read-only):
-- SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname = 'trg_90_touch_client_from_ad_test_run';
