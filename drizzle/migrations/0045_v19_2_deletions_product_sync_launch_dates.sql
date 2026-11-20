-- Media Buying Hub V19.2 — deletions, product sync, shared launch dates
--
-- 1. Client checklist: a task can be removed for ONE client (excluded_at) and
--    restored later. Excluded tasks leave progress, phase and next action, and
--    survive checklist publications (the row stays, so its key is preserved).
-- 2. Product deliverables: delete_product_deliverable() deletes a deliverable
--    for good when no client has completed it; otherwise it refuses and the
--    app suggests archiving, so completed client history is never lost.
-- 3. Products <-> Primary product, both directions: assigning a product to a
--    client without a primary makes it the primary; completing or removing the
--    primary moves it to the next active product (or clears it).
-- 4. One launch-date source: next_launch_deadline and last_launch_date per
--    client, exposed to every module through the portfolio views.
--
-- Run after 0044. Idempotent: safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Remove a checklist task for one client
-- ---------------------------------------------------------------------------

ALTER TABLE public.client_checklist_items
  ADD COLUMN IF NOT EXISTS excluded_at timestamptz,
  ADD COLUMN IF NOT EXISTS excluded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.client_checklist_items.excluded_at IS
  'Set when this task was removed for this client only. Excluded tasks do not count toward progress.';

CREATE OR REPLACE FUNCTION public.stamp_client_checklist_exclusion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.excluded_at IS NULL THEN
    NEW.excluded_by := NULL;
  ELSIF OLD.excluded_at IS NULL THEN
    NEW.excluded_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_30_stamp_client_checklist_exclusion
ON public.client_checklist_items;

CREATE TRIGGER trg_30_stamp_client_checklist_exclusion
BEFORE UPDATE OF excluded_at
ON public.client_checklist_items
FOR EACH ROW EXECUTE FUNCTION public.stamp_client_checklist_exclusion();

CREATE OR REPLACE VIEW public.client_progress
WITH (security_invoker = true)
AS
SELECT
  client.id AS client_id,
  count(template_item.id)::int AS total_count,
  count(template_item.id) FILTER (WHERE client_item.status = 'Feito')::int AS done_count,
  coalesce(
    min(template_item.phase_number) FILTER (WHERE client_item.status = 'Pendente'),
    max(template_item.phase_number),
    1
  )::int AS current_phase,
  coalesce(activity.last_checklist_update, client.created_at) AS last_checklist_update
FROM public.clients client
LEFT JOIN public.client_checklist_items client_item
  ON client_item.client_id = client.id
 AND client_item.retired_at IS NULL
 AND client_item.excluded_at IS NULL
LEFT JOIN public.checklist_template_items template_item
  ON template_item.id = client_item.template_item_id
 AND template_item.is_active
LEFT JOIN LATERAL (
  SELECT max(history.updated_at) AS last_checklist_update
  FROM public.client_checklist_items history
  WHERE history.client_id = client.id
) activity ON true
GROUP BY client.id, activity.last_checklist_update;

-- ---------------------------------------------------------------------------
-- 4. Shared launch dates (test-slot summary + portfolio view)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_test_slot_summary
WITH (security_invoker = true)
AS
SELECT
  slot.client_id,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
  )::int AS products_filled,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.funnel_url), '') <> ''
  )::int AS funnels_shipped,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND slot.test_started_at IS NOT NULL
      AND slot.test_started_at <= current_date
  )::int AS fully_launched,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.funnel_url), '') <> ''
      AND slot.tech_qa_status <> 'Done'
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
  )::int AS stuck_in_qa,
  -- Compatibility counters retained for older consumers.
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND coalesce(btrim(slot.funnel_url), '') = ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
      AND slot.funnel_deadline < current_date
  )::int AS overdue_funnels,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND coalesce(btrim(slot.funnel_url), '') = ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
      AND slot.funnel_deadline BETWEEN current_date AND current_date + 7
  )::int AS funnels_due_soon,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
      AND slot.full_launch_deadline < current_date
  )::int AS overdue_launches,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
      AND slot.full_launch_deadline BETWEEN current_date AND current_date + 7
  )::int AS launches_due_soon,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
      AND slot.funnel_deadline < current_date
  )::int AS overdue_slots,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
      AND slot.funnel_deadline BETWEEN current_date AND current_date + 7
  )::int AS slots_due_soon,
  -- Launch dates shared by every module (V19.2).
  min(coalesce(slot.funnel_deadline, slot.full_launch_deadline)) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND (slot.test_started_at IS NULL OR slot.test_started_at > current_date)
  ) AS next_launch_deadline,
  max(slot.test_started_at) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND slot.test_started_at <= current_date
  ) AS last_launch_date
FROM public.client_test_slots slot
GROUP BY slot.client_id;

GRANT SELECT ON public.client_test_slot_summary TO authenticated;
GRANT ALL ON public.client_test_slot_summary TO service_role;

CREATE OR REPLACE VIEW public.client_risk_overview
WITH (security_invoker = true)
AS
WITH latest_report AS (
  SELECT DISTINCT ON (report.client_id)
    report.client_id,
    report.period,
    report.period_end,
    report.spend,
    report.roas
  FROM public.performance_reports report
  ORDER BY
    report.client_id,
    report.period_end DESC,
    report.period DESC,
    report.updated_at DESC
),
open_commitments AS (
  SELECT
    commitment.client_id,
    count(*)::int AS open_count,
    count(*) FILTER (WHERE commitment.due_date < current_date)::int AS overdue_count
  FROM public.client_commitments commitment
  WHERE commitment.status IN ('New Handoff', 'In Progress')
  GROUP BY commitment.client_id
)
SELECT
  client.id AS client_id,
  client.name,
  client.status,
  client.priority,
  client.assigned_am_id,
  coalesce(pending_item.phase_order, progress.current_phase, 1) AS current_phase,
  coalesce(progress.done_count, 0) AS checklist_done,
  coalesce(progress.total_count, 0) AS checklist_total,
  (
    now()::date
    - coalesce(progress.last_checklist_update, client.updated_at)::date
  ) AS days_since_movement,
  coalesce(test_slots.products_filled, 0) AS products_filled,
  coalesce(test_slots.funnels_shipped, 0) AS funnels_shipped,
  coalesce(test_slots.fully_launched, 0) AS fully_launched,
  coalesce(test_slots.stuck_in_qa, 0) AS stuck_in_qa,
  coalesce(test_slots.overdue_slots, 0) AS overdue_slots,
  coalesce(test_slots.slots_due_soon, 0) AS due_soon_slots,
  coalesce(open_commitments.open_count, 0) AS open_commitments,
  coalesce(open_commitments.overdue_count, 0) AS overdue_commitments,
  latest_report.roas AS latest_roas,
  latest_report.spend AS latest_spend,
  latest_report.period AS latest_period,
  (
    CASE WHEN client.status = 'Sleeping' THEN 0 ELSE 1 END
    * (
      coalesce(test_slots.overdue_slots, 0) * 3
      + coalesce(open_commitments.overdue_count, 0) * 3
      + CASE
          WHEN client.action_due_date < current_date
           AND (
             coalesce(btrim(client.next_action), '') <> ''
             OR (
               client.status NOT IN ('Live', 'Sleeping')
               AND coalesce(btrim(pending_item.item_text), '') <> ''
             )
           )
          THEN 3
          ELSE 0
        END
      + coalesce(test_slots.stuck_in_qa, 0) * 2
      + CASE
          WHEN latest_report.roas IS NOT NULL AND latest_report.roas < 3 THEN 2
          ELSE 0
        END
      + CASE client.priority
          WHEN 'Critical' THEN 2
          WHEN 'High' THEN 1
          ELSE 0
        END
      + CASE
          WHEN client.status IN ('Start', 'Onboarding')
           AND coalesce(progress.done_count, 0) < coalesce(progress.total_count, 0)
           AND coalesce(progress.last_checklist_update, client.updated_at)
             < now() - interval '14 days'
          THEN 2
          ELSE 0
        END
      + CASE WHEN coalesce(test_slots.products_filled, 0) = 0 THEN 1 ELSE 0 END
    )
  )::int AS risk_score,
  CASE
    WHEN client.status = 'Live' THEN 'Live'
    WHEN client.status = 'Sleeping' THEN 'Sleeping'
    WHEN coalesce(progress.total_count, 0) > 0
     AND coalesce(progress.done_count, 0) >= coalesce(progress.total_count, 0)
      THEN 'Ready to launch'
    ELSE CASE pending_item.operational_stage_key::text
      WHEN 'pending_access' THEN 'Pending access'
      WHEN 'product_definition' THEN 'Product and test definition'
      WHEN 'page_building' THEN 'Page building'
      WHEN 'technical_qa' THEN 'Technical QA'
      WHEN 'creative_production' THEN 'Creative production'
      WHEN 'campaign_setup' THEN 'Campaign setup'
      WHEN 'ready_to_launch' THEN 'Ready to launch'
      WHEN 'launch_verification' THEN 'Launch verification'
      ELSE 'Needs review'
    END
  END AS operational_stage,
  pending_item.item_text AS current_checklist_item,
  client.next_action,
  client.waiting_on,
  client.action_due_date,
  client.blocker_notes,
  client.operational_updated_at,
  (
    client.action_due_date < current_date
    AND (
      coalesce(btrim(client.next_action), '') <> ''
      OR (
        client.status NOT IN ('Live', 'Sleeping')
        AND coalesce(btrim(pending_item.item_text), '') <> ''
      )
    )
  ) AS action_overdue,
  pending_item.operational_stage_key AS current_operational_stage_key,
  client.status_id,
  (client.status = 'Sleeping') AS is_inactive,
  pending_item.phase_key AS current_phase_key,
  pending_item.phase_name AS current_phase_name,
  pending_item.phase_order AS current_phase_order,
  client.checklist_template_version_id,
  test_slots.next_launch_deadline,
  test_slots.last_launch_date
FROM public.clients client
LEFT JOIN public.client_progress progress ON progress.client_id = client.id
LEFT JOIN public.client_test_slot_summary test_slots ON test_slots.client_id = client.id
LEFT JOIN open_commitments ON open_commitments.client_id = client.id
LEFT JOIN latest_report ON latest_report.client_id = client.id
LEFT JOIN LATERAL (
  SELECT
    phase.phase_key,
    phase.phase_name,
    phase.phase_order,
    template_item.item_order,
    template_item.item_text,
    template_item.operational_stage_key
  FROM public.client_checklist_items client_item
  JOIN public.checklist_template_items template_item
    ON template_item.id = client_item.template_item_id
   AND template_item.is_active
  JOIN public.checklist_template_phases phase
    ON phase.id = template_item.phase_id
   AND phase.is_active
  WHERE client_item.client_id = client.id
    AND client_item.retired_at IS NULL
    AND client_item.excluded_at IS NULL
    AND client_item.status = 'Pendente'
  ORDER BY phase.phase_order, template_item.item_order
  LIMIT 1
) pending_item ON true;

GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Delete a product deliverable
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.delete_product_deliverable(target_deliverable_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  completed_count int;
  removed_tasks int;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'Only active managers or administrators can delete deliverables.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.product_deliverables
  WHERE id = target_deliverable_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This deliverable no longer exists.' USING ERRCODE = 'P0002';
  END IF;

  SELECT count(*)
  INTO completed_count
  FROM public.client_product_deliverables
  WHERE source_deliverable_id = target_deliverable_id
    AND status = 'done';

  IF completed_count > 0 THEN
    RAISE EXCEPTION 'Completed by % client%. Archive it instead to keep their history.',
      completed_count, CASE WHEN completed_count = 1 THEN '' ELSE 's' END
      USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.client_product_deliverables
  WHERE source_deliverable_id = target_deliverable_id;
  GET DIAGNOSTICS removed_tasks = ROW_COUNT;

  DELETE FROM public.product_deliverables
  WHERE id = target_deliverable_id;

  RETURN jsonb_build_object('client_tasks_removed', removed_tasks);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_product_deliverable(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_product_deliverable(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_product_deliverable(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Products tab <-> Primary product
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.next_active_primary_product(
  target_client_id uuid,
  excluded_product_id uuid
)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT assignment.product_id
  FROM public.client_products assignment
  JOIN public.products product ON product.id = assignment.product_id
  WHERE assignment.client_id = target_client_id
    AND assignment.status = 'active'
    AND product.status = 'active'
    AND assignment.product_id IS DISTINCT FROM excluded_product_id
  ORDER BY assignment.assigned_at DESC, assignment.id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.next_active_primary_product(uuid, uuid) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.next_active_primary_product(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.sync_primary_product_from_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_primary uuid;
BEGIN
  SELECT primary_product_id
  INTO current_primary
  FROM public.clients
  WHERE id = NEW.client_id;

  IF NEW.status = 'active' THEN
    IF current_primary IS NULL THEN
      UPDATE public.clients
      SET primary_product_id = NEW.product_id
      WHERE id = NEW.client_id
        AND primary_product_id IS NULL
        AND EXISTS (
          SELECT 1 FROM public.products
          WHERE id = NEW.product_id AND status = 'active'
        );
    END IF;
  ELSIF current_primary = NEW.product_id THEN
    UPDATE public.clients
    SET primary_product_id = public.next_active_primary_product(NEW.client_id, NEW.product_id)
    WHERE id = NEW.client_id;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_80_sync_primary_product_from_assignment
ON public.client_products;

CREATE TRIGGER trg_80_sync_primary_product_from_assignment
AFTER INSERT OR UPDATE OF status
ON public.client_products
FOR EACH ROW EXECUTE FUNCTION public.sync_primary_product_from_assignment();

-- One-time alignment of existing clients.
UPDATE public.clients client
SET primary_product_id = public.next_active_primary_product(client.id, client.primary_product_id)
WHERE client.primary_product_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.client_products assignment
    WHERE assignment.client_id = client.id
      AND assignment.product_id = client.primary_product_id
      AND assignment.status = 'active'
  );

UPDATE public.clients client
SET primary_product_id = public.next_active_primary_product(client.id, NULL)
WHERE client.primary_product_id IS NULL
  AND public.next_active_primary_product(client.id, NULL) IS NOT NULL;

COMMIT;

-- Verification: every boolean should be true.
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_checklist_items'
      AND column_name = 'excluded_at'
  ) AS client_task_removal_ready,
  to_regprocedure('public.delete_product_deliverable(uuid)') IS NOT NULL
    AS deliverable_delete_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    WHERE client.primary_product_id IS NULL
      AND public.next_active_primary_product(client.id, NULL) IS NOT NULL
  ) AS every_client_with_products_has_primary,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    WHERE client.primary_product_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.client_products assignment
        WHERE assignment.client_id = client.id
          AND assignment.product_id = client.primary_product_id
          AND assignment.status = 'active'
      )
  ) AS every_primary_is_an_active_assignment,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_risk_overview'
      AND column_name = 'next_launch_deadline'
  ) AS shared_launch_dates_ready;
