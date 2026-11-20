-- Media Buying Hub V17.1 — account operations queue
--
-- Adds the minimum structured fields needed to manage the next action for each
-- account and exposes a checklist-derived operational stage in the existing
-- client risk view.
--
-- Apply after 0034_v17_0_test_slot_deadline_cleanup.sql.

BEGIN;

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS next_action text,
  ADD COLUMN IF NOT EXISTS waiting_on text,
  ADD COLUMN IF NOT EXISTS action_due_date date,
  ADD COLUMN IF NOT EXISTS operational_updated_at timestamptz;

ALTER TABLE public.clients
  DROP CONSTRAINT IF EXISTS clients_waiting_on_valid;

ALTER TABLE public.clients
  ADD CONSTRAINT clients_waiting_on_valid
  CHECK (
    waiting_on IS NULL
    OR waiting_on IN ('Client', 'Account Manager', 'Tech', 'Media Buyer', 'External')
  );

CREATE OR REPLACE FUNCTION public.touch_client_operational_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.next_action IS DISTINCT FROM OLD.next_action
    OR NEW.waiting_on IS DISTINCT FROM OLD.waiting_on
    OR NEW.action_due_date IS DISTINCT FROM OLD.action_due_date
    OR NEW.blocker_notes IS DISTINCT FROM OLD.blocker_notes
  THEN
    NEW.operational_updated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS touch_client_operational_update
ON public.clients;

CREATE TRIGGER touch_client_operational_update
BEFORE UPDATE OF next_action, waiting_on, action_due_date, blocker_notes
ON public.clients
FOR EACH ROW
EXECUTE FUNCTION public.touch_client_operational_update();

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
  coalesce(progress.current_phase, 1) AS current_phase,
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
    coalesce(test_slots.overdue_slots, 0) * 3
    + coalesce(open_commitments.overdue_count, 0) * 3
    + CASE
        WHEN client.action_due_date < current_date
         AND coalesce(btrim(client.next_action), '') <> ''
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
    + CASE
        WHEN coalesce(test_slots.products_filled, 0) = 0 THEN 1
        ELSE 0
      END
  )::int AS risk_score,
  CASE
    WHEN client.status = 'Live' THEN 'Live'
    WHEN client.status = 'Sleeping' THEN 'Sleeping'
    WHEN coalesce(progress.total_count, 0) > 0
     AND coalesce(progress.done_count, 0) >= coalesce(progress.total_count, 0)
      THEN 'Ready to launch'
    WHEN pending_item.phase_number = 1 THEN 'Pending access'
    WHEN pending_item.phase_number = 2 THEN 'Product and test definition'
    WHEN pending_item.phase_number = 3 THEN 'Page building'
    WHEN pending_item.phase_number = 4 THEN 'Technical QA'
    WHEN pending_item.phase_number = 5
     AND (
       pending_item.item_text ILIKE 'Build the campaign%'
       OR pending_item.item_text ILIKE 'Add the approved creatives%'
       OR pending_item.item_text ILIKE 'Review every campaign%'
       OR pending_item.item_text ILIKE 'Approve the campaign%'
     )
      THEN 'Campaign setup'
    WHEN pending_item.phase_number = 5 THEN 'Creative production'
    WHEN pending_item.phase_number = 6
     AND pending_item.item_text ILIKE 'Schedule or publish%'
      THEN 'Ready to launch'
    WHEN pending_item.phase_number = 6 THEN 'Launch verification'
    ELSE 'Needs review'
  END AS operational_stage,
  pending_item.item_text AS current_checklist_item,
  client.next_action,
  client.waiting_on,
  client.action_due_date,
  client.blocker_notes,
  client.operational_updated_at,
  (
    client.action_due_date < current_date
    AND coalesce(btrim(client.next_action), '') <> ''
  ) AS action_overdue
FROM public.clients client
LEFT JOIN public.client_progress progress ON progress.client_id = client.id
LEFT JOIN public.client_test_slot_summary test_slots ON test_slots.client_id = client.id
LEFT JOIN open_commitments ON open_commitments.client_id = client.id
LEFT JOIN latest_report ON latest_report.client_id = client.id
LEFT JOIN LATERAL (
  SELECT
    template_item.phase_number,
    template_item.item_order,
    template_item.item_text
  FROM public.client_checklist_items client_item
  JOIN public.checklist_template_items template_item
    ON template_item.id = client_item.template_item_id
   AND template_item.is_active
  WHERE client_item.client_id = client.id
    AND client_item.retired_at IS NULL
    AND client_item.status = 'Pendente'
  ORDER BY template_item.phase_number, template_item.item_order
  LIMIT 1
) pending_item ON true;

GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

COMMIT;

-- Verification: every boolean should be true.
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'next_action'
  ) AS next_action_ready,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_risk_overview'
      AND column_name = 'operational_stage'
  ) AS operational_stage_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview
    WHERE operational_stage IS NULL
  ) AS every_client_has_a_stage;
