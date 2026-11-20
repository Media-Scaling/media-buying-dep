-- Media Buying Hub V15.4 — dynamic checklist consumers
--
-- Removes the historical 47-item / 10-phase assumptions from the operational
-- risk view. Completion and staleness now follow each client's published,
-- reconciled checklist version.
--
-- Apply after 0025_v15_3_publish_checklist_draft.sql.

BEGIN;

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
  coalesce(test_slots.overdue_funnels, 0)
    + coalesce(test_slots.overdue_launches, 0) AS overdue_slots,
  coalesce(test_slots.funnels_due_soon, 0)
    + coalesce(test_slots.launches_due_soon, 0) AS due_soon_slots,
  coalesce(open_commitments.open_count, 0) AS open_commitments,
  coalesce(open_commitments.overdue_count, 0) AS overdue_commitments,
  latest_report.roas AS latest_roas,
  latest_report.spend AS latest_spend,
  latest_report.period AS latest_period,
  (
    (
      coalesce(test_slots.overdue_funnels, 0)
      + coalesce(test_slots.overdue_launches, 0)
    ) * 3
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

COMMIT;

-- Verification: every boolean should be true.
SELECT
  to_regclass('public.client_risk_overview') IS NOT NULL AS risk_view_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview risk
    JOIN public.client_progress progress ON progress.client_id = risk.client_id
    WHERE risk.checklist_total <> coalesce(progress.total_count, 0)
       OR risk.checklist_done <> coalesce(progress.done_count, 0)
  ) AS checklist_counts_are_dynamic,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview risk
    WHERE risk.checklist_done > risk.checklist_total
  ) AS checklist_counts_are_valid;

