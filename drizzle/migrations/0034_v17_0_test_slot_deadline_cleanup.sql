-- Media Buying Hub V17.0 — one operational deadline per test slot
--
-- Keeps the two legacy columns synchronized for API compatibility while the
-- product exposes a single "Launch deadline". Operational views count each
-- unfinished test slot at most once, even when both legacy dates were overdue.
--
-- Apply after 0033_v16_9_reporting_geo_cleanup.sql.

BEGIN;

-- The former "Full launch deadline" is the closest match to the single launch
-- target. Fall back to the funnel deadline for rows where it was not filled.
UPDATE public.client_test_slots
SET
  funnel_deadline = coalesce(full_launch_deadline, funnel_deadline),
  full_launch_deadline = coalesce(full_launch_deadline, funnel_deadline)
WHERE funnel_deadline IS DISTINCT FROM coalesce(full_launch_deadline, funnel_deadline)
   OR full_launch_deadline IS DISTINCT FROM coalesce(full_launch_deadline, funnel_deadline);

CREATE OR REPLACE FUNCTION public.sync_test_slot_launch_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  canonical_deadline date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    canonical_deadline := coalesce(NEW.full_launch_deadline, NEW.funnel_deadline);
  ELSIF NEW.full_launch_deadline IS DISTINCT FROM OLD.full_launch_deadline THEN
    canonical_deadline := NEW.full_launch_deadline;
  ELSIF NEW.funnel_deadline IS DISTINCT FROM OLD.funnel_deadline THEN
    canonical_deadline := NEW.funnel_deadline;
  ELSE
    canonical_deadline := coalesce(NEW.full_launch_deadline, NEW.funnel_deadline);
  END IF;

  NEW.funnel_deadline := canonical_deadline;
  NEW.full_launch_deadline := canonical_deadline;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_test_slot_launch_deadline
ON public.client_test_slots;

CREATE TRIGGER sync_test_slot_launch_deadline
BEFORE INSERT OR UPDATE OF funnel_deadline, full_launch_deadline
ON public.client_test_slots
FOR EACH ROW
EXECUTE FUNCTION public.sync_test_slot_launch_deadline();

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
    WHERE coalesce(btrim(slot.funnel_url), '') <> ''
      AND slot.tech_qa_status = 'Done'
  )::int AS fully_launched,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.funnel_url), '') <> ''
      AND slot.tech_qa_status <> 'Done'
  )::int AS stuck_in_qa,
  -- Legacy columns retained so older clients do not break.
  count(*) FILTER (
    WHERE coalesce(btrim(slot.funnel_url), '') = ''
      AND slot.funnel_deadline < current_date
  )::int AS overdue_funnels,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.funnel_url), '') = ''
      AND slot.funnel_deadline BETWEEN current_date AND current_date + 7
  )::int AS funnels_due_soon,
  count(*) FILTER (
    WHERE NOT (
      coalesce(btrim(slot.funnel_url), '') <> ''
      AND slot.tech_qa_status = 'Done'
    )
      AND slot.full_launch_deadline < current_date
  )::int AS overdue_launches,
  count(*) FILTER (
    WHERE NOT (
      coalesce(btrim(slot.funnel_url), '') <> ''
      AND slot.tech_qa_status = 'Done'
    )
      AND slot.full_launch_deadline BETWEEN current_date AND current_date + 7
  )::int AS launches_due_soon,
  -- Canonical counters: one row can contribute no more than one count.
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND NOT (
        coalesce(btrim(slot.funnel_url), '') <> ''
        AND slot.tech_qa_status = 'Done'
      )
      AND coalesce(slot.full_launch_deadline, slot.funnel_deadline) < current_date
  )::int AS overdue_slots,
  count(*) FILTER (
    WHERE coalesce(btrim(slot.product), '') <> ''
      AND NOT (
        coalesce(btrim(slot.funnel_url), '') <> ''
        AND slot.tech_qa_status = 'Done'
      )
      AND coalesce(slot.full_launch_deadline, slot.funnel_deadline)
        BETWEEN current_date AND current_date + 7
  )::int AS slots_due_soon
FROM public.client_test_slots slot
GROUP BY slot.client_id;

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
  )::int AS risk_score
FROM public.clients client
LEFT JOIN public.client_progress progress ON progress.client_id = client.id
LEFT JOIN public.client_test_slot_summary test_slots ON test_slots.client_id = client.id
LEFT JOIN open_commitments ON open_commitments.client_id = client.id
LEFT JOIN latest_report ON latest_report.client_id = client.id;

GRANT SELECT ON public.client_test_slot_summary TO authenticated;
GRANT ALL ON public.client_test_slot_summary TO service_role;
GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

COMMIT;

-- Verification: every boolean should be true. Counts are included for review.
SELECT
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots slot
    WHERE slot.funnel_deadline IS DISTINCT FROM slot.full_launch_deadline
  ) AS deadlines_are_synchronized,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_test_slot_summary'
      AND column_name = 'overdue_slots'
  ) AS unique_overdue_counter_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview risk
    JOIN public.client_test_slot_summary summary
      ON summary.client_id = risk.client_id
    WHERE risk.overdue_slots <> summary.overdue_slots
       OR risk.due_soon_slots <> summary.slots_due_soon
  ) AS risk_view_uses_unique_slot_counts,
  coalesce(sum(summary.overdue_slots), 0)::int AS overdue_test_slots,
  coalesce(sum(summary.slots_due_soon), 0)::int AS test_slots_due_next_7d
FROM public.client_test_slot_summary summary;
