-- 0004 — Drop the duplicated status column and the compatibility views
--
-- APPLY ONLY AFTER the app that reads client_overview (commit with 0002/0003)
-- is deployed. The previous app still reads clients.status, client_progress
-- and client_risk_overview. Needs the user's go-ahead: it drops a column on
-- the live database (its data is fully derivable from status_id; verified
-- below before dropping).
--
-- After this migration:
--   * clients.status_id is the only status field; the behavior (Active,
--     Onboarding, Paused, Churn) comes from client_statuses.behavior and is
--     exposed as client_overview.status_behavior;
--   * a client inserted without status_id gets the default Onboarding status;
--   * client_progress and client_risk_overview no longer exist: every reader
--     uses client_overview.

BEGIN;

-- Safety: refuse to drop if any row disagrees with its catalog entry.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.clients c
    JOIN public.client_statuses s ON s.id = c.status_id
    WHERE c.status IS DISTINCT FROM s.behavior
  ) THEN
    RAISE EXCEPTION 'clients.status disagrees with status_id for some rows; reconcile before dropping.';
  END IF;
END;
$$;

DROP VIEW public.client_risk_overview;
DROP VIEW public.client_progress;

DROP TRIGGER IF EXISTS trg_00_sync_client_status_catalog ON public.clients;
DROP TRIGGER IF EXISTS trg_20_sync_clients_for_status_behavior ON public.client_statuses;
DROP FUNCTION IF EXISTS private.sync_clients_for_status_behavior();

ALTER TABLE public.clients DROP COLUMN status;

-- status_id: default Onboarding when omitted; archived statuses cannot be newly assigned.
CREATE OR REPLACE FUNCTION private.sync_client_status_catalog()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  selected public.client_statuses%ROWTYPE;
BEGIN
  IF NEW.status_id IS NULL THEN
    SELECT * INTO selected FROM public.client_statuses
    WHERE behavior = 'Onboarding' AND is_default;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No default Onboarding status exists.' USING ERRCODE = '23514';
    END IF;
    NEW.status_id := selected.id;
  ELSIF TG_OP = 'INSERT' OR NEW.status_id IS DISTINCT FROM OLD.status_id THEN
    SELECT * INTO selected FROM public.client_statuses WHERE id = NEW.status_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Client status not found.' USING ERRCODE = '23503';
    END IF;
    IF NOT selected.is_active THEN
      RAISE EXCEPTION 'Archived client statuses cannot be newly assigned.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_00_sync_client_status_catalog
BEFORE INSERT OR UPDATE OF status_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.sync_client_status_catalog();

REVOKE ALL ON FUNCTION private.sync_client_status_catalog() FROM PUBLIC, anon, authenticated;

-- The bookkeeping list no longer needs to skip clients.status.
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update']::text[] $$;

COMMIT;

-- Verification (read-only):
-- SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'status';  -- 0 rows
-- SELECT table_name FROM information_schema.views WHERE table_schema = 'public';
