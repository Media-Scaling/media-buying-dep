-- Media Buying Hub V19.0 — operational consistency
--
-- One source of truth for test-slot revenue, launch dates, launch deadlines,
-- and the current checklist phase exposed to portfolio consumers.
--
-- Idempotent: safe to run more than once, and safe to re-run after a partial
-- run of an earlier draft of this file.

BEGIN;

-- ---------------------------------------------------------------------------
-- Test result terminology and calculated ROAS
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_test_slots'
      AND column_name = 'gmv'
  ) THEN
    ALTER TABLE public.client_test_slots RENAME COLUMN gmv TO revenue;
  END IF;
END
$$;

ALTER TABLE public.client_test_slots
  DROP CONSTRAINT IF EXISTS client_test_slots_gmv_nonnegative,
  DROP CONSTRAINT IF EXISTS client_test_slots_revenue_nonnegative,
  DROP CONSTRAINT IF EXISTS client_test_slots_completed_result_is_complete;

ALTER TABLE public.client_test_slots
  ADD CONSTRAINT client_test_slots_revenue_nonnegative
    CHECK (revenue IS NULL OR revenue >= 0);

-- NOT VALID: the stricter rule (spend > 0, revenue required) applies to every
-- new or edited result, without failing the migration on legacy rows. Those
-- rows are listed by the verification query at the end of this file.
ALTER TABLE public.client_test_slots
  ADD CONSTRAINT client_test_slots_completed_result_is_complete
    CHECK (
      result IS NULL
      OR (
        test_started_at IS NOT NULL
        AND nullif(btrim(product), '') IS NOT NULL
        AND nullif(btrim(geo), '') IS NOT NULL
        AND spend IS NOT NULL
        AND spend > 0
        AND revenue IS NOT NULL
      )
    ) NOT VALID;

CREATE OR REPLACE FUNCTION public.calculate_test_slot_roas()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.roas := CASE
    WHEN NEW.spend IS NOT NULL AND NEW.spend > 0 AND NEW.revenue IS NOT NULL
      THEN NEW.revenue / NEW.spend
    ELSE NULL
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_calculate_test_slot_roas
ON public.client_test_slots;

CREATE TRIGGER trg_calculate_test_slot_roas
BEFORE INSERT OR UPDATE
ON public.client_test_slots
FOR EACH ROW EXECUTE FUNCTION public.calculate_test_slot_roas();

UPDATE public.client_test_slots
SET roas = CASE
  WHEN spend IS NOT NULL AND spend > 0 AND revenue IS NOT NULL THEN revenue / spend
  ELSE NULL
END;

COMMENT ON COLUMN public.client_test_slots.revenue IS
  'Revenue recorded for this test in the selected currency.';
COMMENT ON COLUMN public.client_test_slots.roas IS
  'Calculated return on ad spend: revenue divided by spend.';
COMMENT ON COLUMN public.client_test_slots.funnel_deadline IS
  'Canonical launch deadline. full_launch_deadline is retained as a compatibility mirror.';
COMMENT ON COLUMN public.client_test_slots.test_started_at IS
  'Actual launch date for this test slot.';

-- ---------------------------------------------------------------------------
-- Test-slot summary: launch means an actual launch date, not readiness alone.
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
  )::int AS slots_due_soon
FROM public.client_test_slots slot
GROUP BY slot.client_id;

GRANT SELECT ON public.client_test_slot_summary TO authenticated;
GRANT ALL ON public.client_test_slot_summary TO service_role;

-- ---------------------------------------------------------------------------
-- Portfolio views expose the client's actual pending phase. Consumers no
-- longer have to combine a numeric phase from one version with labels from
-- another version.
-- ---------------------------------------------------------------------------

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
  client.checklist_template_version_id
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
    AND client_item.status = 'Pendente'
  ORDER BY phase.phase_order, template_item.item_order
  LIMIT 1
) pending_item ON true;

GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

CREATE OR REPLACE VIEW public.am_operation_overview
WITH (security_invoker = true)
AS
SELECT
  risk.assigned_am_id AS am_id,
  -- Indicators count active accounts only (V18.2). clients_sleeping stays as
  -- an informational count of inactive accounts.
  count(*) FILTER (WHERE risk.status <> 'Sleeping')::int AS clients,
  count(*) FILTER (WHERE risk.status = 'Start')::int AS clients_start,
  count(*) FILTER (WHERE risk.status = 'Onboarding')::int AS clients_onboarding,
  count(*) FILTER (WHERE risk.status = 'Live')::int AS clients_live,
  count(*) FILTER (WHERE risk.status = 'Sleeping')::int AS clients_sleeping,
  count(*) FILTER (
    WHERE risk.status <> 'Sleeping' AND risk.priority = 'Critical'
  )::int AS clients_critical,
  count(*) FILTER (
    WHERE risk.status <> 'Sleeping' AND risk.priority = 'High'
  )::int AS clients_high,
  coalesce(sum(risk.checklist_done) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS checklist_done,
  coalesce(sum(risk.checklist_total) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS checklist_total,
  coalesce(sum(risk.products_filled) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS tests_running,
  coalesce(sum(risk.funnels_shipped) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS funnels_shipped,
  coalesce(sum(risk.fully_launched) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS fully_launched,
  coalesce(sum(risk.stuck_in_qa) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS stuck_in_qa,
  coalesce(sum(risk.overdue_slots) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS overdue_slots,
  coalesce(sum(risk.due_soon_slots) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS due_soon_slots,
  coalesce(sum(risk.open_commitments) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS open_commitments,
  coalesce(sum(risk.overdue_commitments) FILTER (WHERE risk.status <> 'Sleeping'), 0)::int
    AS overdue_commitments,
  count(*) FILTER (
    WHERE risk.status <> 'Sleeping' AND risk.products_filled = 0
  )::int AS clients_zero_tests,
  count(*) FILTER (
    WHERE risk.status <> 'Sleeping' AND risk.latest_roas IS NOT NULL AND risk.latest_roas < 3
  )::int AS clients_below_roas,
  count(*) FILTER (
    WHERE risk.status <> 'Sleeping' AND risk.latest_period IS NULL
  )::int AS clients_no_report,
  count(*) FILTER (
    WHERE risk.status IN ('Start', 'Onboarding')
      AND risk.checklist_done < risk.checklist_total
      AND risk.days_since_movement >= 14
  )::int AS clients_stale,
  coalesce(sum(risk.latest_spend) FILTER (WHERE risk.status <> 'Sleeping'), 0)::numeric AS spend,
  coalesce(
    sum(risk.latest_spend * risk.latest_roas) FILTER (WHERE risk.status <> 'Sleeping'),
    0
  )::numeric AS revenue_est
FROM public.client_risk_overview risk
WHERE public.is_manager() OR auth.role() = 'service_role'
GROUP BY risk.assigned_am_id;

GRANT SELECT ON public.am_operation_overview TO authenticated;
GRANT ALL ON public.am_operation_overview TO service_role;

COMMIT;

-- Verification: every boolean should be true and legacy_results_to_review
-- should be 0 (any other number = old test results with spend 0 or no revenue;
-- they keep working, but must be completed the next time they are edited).
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_test_slots'
      AND column_name = 'revenue'
  ) AS revenue_column_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots
    WHERE roas IS DISTINCT FROM CASE
      WHEN spend IS NOT NULL AND spend > 0 AND revenue IS NOT NULL THEN revenue / spend
      ELSE NULL
    END
  ) AS every_roas_is_calculated,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_risk_overview'
      AND column_name = 'current_phase_key'
  ) AS portfolio_phase_source_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview
    WHERE checklist_done < checklist_total
      AND current_phase_key IS NULL
  ) AS every_incomplete_client_has_a_phase,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slot_summary summary
    JOIN public.client_test_slots slot ON slot.client_id = summary.client_id
    GROUP BY summary.client_id, summary.fully_launched
    HAVING summary.fully_launched <> count(*) FILTER (
      WHERE coalesce(btrim(slot.product), '') <> ''
        AND slot.test_started_at IS NOT NULL
        AND slot.test_started_at <= current_date
    )
  ) AS fully_launched_is_consistent,
  NOT EXISTS (
    SELECT 1
    FROM public.am_operation_overview overview
    JOIN (
      SELECT assigned_am_id, count(*) FILTER (WHERE status <> 'Sleeping') AS active_clients
      FROM public.client_risk_overview
      GROUP BY assigned_am_id
    ) active ON active.assigned_am_id IS NOT DISTINCT FROM overview.am_id
    WHERE overview.clients <> active.active_clients
  ) AS team_overview_counts_active_only,
  (
    SELECT count(*)
    FROM public.client_test_slots
    WHERE result IS NOT NULL
      AND (spend IS NULL OR spend <= 0 OR revenue IS NULL)
  ) AS legacy_results_to_review;
