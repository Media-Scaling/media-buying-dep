-- Media Buying Hub V20.0 — automatic client lifecycle
--
-- The editable status catalog remains the source of truth for the label shown
-- to users. Only the four system-default statuses participate in automatic
-- lifecycle changes; custom and inactive statuses are never overwritten.
--
-- Forward-only rules:
--   * default Start -> default Onboarding after the first completed checklist task;
--   * default Start/Onboarding -> default Live after an actual launch is recorded;
--   * Live and Sleeping/custom statuses never move automatically.

BEGIN;

CREATE OR REPLACE FUNCTION public.reconcile_client_lifecycle(
  target_client_id uuid,
  transition_reason text DEFAULT 'manual_reconciliation'
)
RETURNS public.client_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_client public.clients%ROWTYPE;
  current_definition public.client_statuses%ROWTYPE;
  target_definition public.client_statuses%ROWTYPE;
  target_behavior public.client_status;
  event_actor_id uuid;
BEGIN
  SELECT *
  INTO current_client
  FROM public.clients
  WHERE id = target_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT *
  INTO current_definition
  FROM public.client_statuses
  WHERE id = current_client.status_id;

  -- Custom statuses are intentional manual states. Terminal system behaviors
  -- are also protected from automatic regression or reactivation.
  IF NOT FOUND
     OR NOT current_definition.is_default
     OR current_definition.legacy_status IN ('Live', 'Sleeping') THEN
    RETURN current_client.status;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.client_test_slots slot
    WHERE slot.client_id = target_client_id
      AND nullif(btrim(slot.product), '') IS NOT NULL
      AND slot.test_started_at IS NOT NULL
      AND slot.test_started_at <= current_date
  ) THEN
    target_behavior := 'Live';
  ELSIF current_definition.legacy_status = 'Start'
    AND EXISTS (
      SELECT 1
      FROM public.client_checklist_items client_item
      WHERE client_item.client_id = target_client_id
        AND client_item.status = 'Feito'
        AND client_item.retired_at IS NULL
        AND client_item.excluded_at IS NULL
    ) THEN
    target_behavior := 'Onboarding';
  ELSE
    RETURN current_client.status;
  END IF;

  SELECT *
  INTO target_definition
  FROM public.client_statuses
  WHERE legacy_status = target_behavior
    AND is_default
    AND is_active
  LIMIT 1;

  IF NOT FOUND OR target_definition.id = current_client.status_id THEN
    RETURN current_client.status;
  END IF;

  UPDATE public.clients
  SET status_id = target_definition.id
  WHERE id = target_client_id
    AND status_id = current_client.status_id;

  IF NOT FOUND THEN
    RETURN current_client.status;
  END IF;

  SELECT profile.id
  INTO event_actor_id
  FROM public.profiles profile
  WHERE profile.id = auth.uid();

  INSERT INTO public.activity_events (
    event_type,
    actor_id,
    recipient_id,
    client_id,
    subject_type,
    subject_id,
    payload
  ) VALUES (
    'client.status_automatically_changed',
    event_actor_id,
    current_client.assigned_am_id,
    current_client.id,
    'client',
    current_client.id,
    jsonb_build_object(
      'previous_status_id', current_definition.id,
      'previous_status_name', current_definition.name,
      'previous_behavior', current_definition.legacy_status,
      'status_id', target_definition.id,
      'status_name', target_definition.name,
      'behavior', target_definition.legacy_status,
      'reason', transition_reason
    )
  );

  RETURN target_behavior;
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_client_lifecycle(uuid, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_client_lifecycle(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_client_lifecycle_from_checklist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Seeding and publication insert pending rows in bulk. Those writes are
  -- intentionally ignored because they are structure, not client progress.
  IF NEW.status = 'Feito'
     AND (
       TG_OP = 'INSERT'
       OR OLD.status IS DISTINCT FROM NEW.status
       OR OLD.retired_at IS DISTINCT FROM NEW.retired_at
       OR OLD.excluded_at IS DISTINCT FROM NEW.excluded_at
     )
     AND NEW.retired_at IS NULL
     AND NEW.excluded_at IS NULL THEN
    PERFORM public.reconcile_client_lifecycle(
      NEW.client_id,
      'first_checklist_task_completed'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_80_reconcile_client_lifecycle
ON public.client_checklist_items;

CREATE TRIGGER trg_80_reconcile_client_lifecycle
AFTER INSERT OR UPDATE OF status, retired_at, excluded_at
ON public.client_checklist_items
FOR EACH ROW EXECUTE FUNCTION public.reconcile_client_lifecycle_from_checklist();

CREATE OR REPLACE FUNCTION public.reconcile_client_lifecycle_from_test_slot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF nullif(btrim(NEW.product), '') IS NOT NULL
     AND NEW.test_started_at IS NOT NULL
     AND NEW.test_started_at <= current_date THEN
    PERFORM public.reconcile_client_lifecycle(
      NEW.client_id,
      'actual_launch_recorded'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_80_reconcile_client_lifecycle
ON public.client_test_slots;

CREATE TRIGGER trg_80_reconcile_client_lifecycle
AFTER INSERT OR UPDATE OF product, test_started_at
ON public.client_test_slots
FOR EACH ROW EXECUTE FUNCTION public.reconcile_client_lifecycle_from_test_slot();

CREATE OR REPLACE FUNCTION public.reconcile_client_lifecycle_from_status_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.reconcile_client_lifecycle(
    NEW.id,
    'status_assignment_reconciled'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_80_reconcile_client_lifecycle
ON public.clients;

CREATE TRIGGER trg_80_reconcile_client_lifecycle
AFTER INSERT OR UPDATE OF status_id
ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.reconcile_client_lifecycle_from_status_assignment();

-- Bring existing clients into the same forward-only rules. This deliberately
-- leaves every custom, inactive and already-Live status untouched.
DO $$
DECLARE
  client_record record;
BEGIN
  FOR client_record IN
    SELECT client.id
    FROM public.clients client
    JOIN public.client_statuses status_definition
      ON status_definition.id = client.status_id
    WHERE status_definition.is_default
      AND status_definition.legacy_status IN ('Start', 'Onboarding')
  LOOP
    PERFORM public.reconcile_client_lifecycle(
      client_record.id,
      'migration_reconciliation'
    );
  END LOOP;
END;
$$;

COMMIT;

-- Verification: every boolean should be true. Remaining counts should be zero.
SELECT
  to_regprocedure('public.reconcile_client_lifecycle(uuid,text)') IS NOT NULL
    AS lifecycle_function_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.client_checklist_items'::regclass
      AND tgname = 'trg_80_reconcile_client_lifecycle'
      AND NOT tgisinternal
  ) AS checklist_transition_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.client_test_slots'::regclass
      AND tgname = 'trg_80_reconcile_client_lifecycle'
      AND NOT tgisinternal
  ) AS launch_transition_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.clients'::regclass
      AND tgname = 'trg_80_reconcile_client_lifecycle'
      AND NOT tgisinternal
  ) AS status_assignment_reconciliation_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    JOIN public.client_statuses status_definition
      ON status_definition.id = client.status_id
    WHERE status_definition.is_default
      AND status_definition.legacy_status = 'Start'
      AND EXISTS (
        SELECT 1
        FROM public.client_checklist_items client_item
        WHERE client_item.client_id = client.id
          AND client_item.status = 'Feito'
          AND client_item.retired_at IS NULL
          AND client_item.excluded_at IS NULL
      )
  ) AS no_started_client_has_progress,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    JOIN public.client_statuses status_definition
      ON status_definition.id = client.status_id
    WHERE status_definition.is_default
      AND status_definition.legacy_status IN ('Start', 'Onboarding')
      AND EXISTS (
        SELECT 1
        FROM public.client_test_slots slot
        WHERE slot.client_id = client.id
          AND nullif(btrim(slot.product), '') IS NOT NULL
          AND slot.test_started_at IS NOT NULL
          AND slot.test_started_at <= current_date
      )
  ) AS no_launched_client_is_pre_live;
