-- Media Buying Hub — performance reporting period hotfix
--
-- A report can now represent either one day (period = period_end) or an exact
-- date range. Re-entering the same client + start + end updates that report.
-- Existing month-based rows are preserved as full calendar-month ranges.
--
-- Apply after 0020_v14_2_operational_groups.sql and deploy the matching app code
-- immediately afterwards because the upsert conflict key changes in this release.

BEGIN;

ALTER TABLE public.performance_reports
  ADD COLUMN period_end date;

UPDATE public.performance_reports
SET period_end = (
  date_trunc('month', period)::date
  + interval '1 month'
  - interval '1 day'
)::date
WHERE period_end IS NULL;

ALTER TABLE public.performance_reports
  ALTER COLUMN period_end SET NOT NULL,
  ADD CONSTRAINT performance_reports_period_order
    CHECK (period_end >= period);

ALTER TABLE public.performance_reports
  DROP CONSTRAINT performance_reports_client_id_period_key,
  ADD CONSTRAINT performance_reports_client_period_range_key
    UNIQUE (client_id, period, period_end);

CREATE INDEX idx_performance_reports_client_latest
  ON public.performance_reports (client_id, period_end DESC, period DESC, updated_at DESC);

-- Risk and operation dashboards now choose the report whose range ends most
-- recently. The output contract stays unchanged: latest_period remains a date.
CREATE OR REPLACE VIEW public.client_risk_overview
WITH (security_invoker = true)
AS
WITH latest_report AS (
  SELECT DISTINCT ON (r.client_id)
    r.client_id,
    r.period_end AS period,
    r.spend,
    r.roas
  FROM public.performance_reports r
  ORDER BY r.client_id, r.period_end DESC, r.period DESC, r.updated_at DESC
),
open_commitments AS (
  SELECT
    cm.client_id,
    count(*)::int AS open_count,
    count(*) FILTER (WHERE cm.due_date < current_date)::int AS overdue_count
  FROM public.client_commitments cm
  WHERE cm.status IN ('New Handoff', 'In Progress')
  GROUP BY cm.client_id
)
SELECT
  c.id AS client_id,
  c.name,
  c.status,
  c.priority,
  c.assigned_am_id,
  coalesce(p.current_phase, 1) AS current_phase,
  coalesce(p.done_count, 0) AS checklist_done,
  coalesce(nullif(p.total_count, 0), 47) AS checklist_total,
  (now()::date - coalesce(p.last_checklist_update, c.updated_at)::date) AS days_since_movement,
  coalesce(ts.products_filled, 0) AS products_filled,
  coalesce(ts.funnels_shipped, 0) AS funnels_shipped,
  coalesce(ts.fully_launched, 0) AS fully_launched,
  coalesce(ts.stuck_in_qa, 0) AS stuck_in_qa,
  coalesce(ts.overdue_funnels, 0) + coalesce(ts.overdue_launches, 0) AS overdue_slots,
  coalesce(ts.funnels_due_soon, 0) + coalesce(ts.launches_due_soon, 0) AS due_soon_slots,
  coalesce(oc.open_count, 0) AS open_commitments,
  coalesce(oc.overdue_count, 0) AS overdue_commitments,
  lr.roas AS latest_roas,
  lr.spend AS latest_spend,
  lr.period AS latest_period,
  (
    (coalesce(ts.overdue_funnels, 0) + coalesce(ts.overdue_launches, 0)) * 3
    + coalesce(oc.overdue_count, 0) * 3
    + coalesce(ts.stuck_in_qa, 0) * 2
    + CASE WHEN lr.roas IS NOT NULL AND lr.roas < 3 THEN 2 ELSE 0 END
    + CASE c.priority WHEN 'Critical' THEN 2 WHEN 'High' THEN 1 ELSE 0 END
    + CASE
        WHEN c.status IN ('Start', 'Onboarding')
         AND coalesce(p.current_phase, 1) < 10
         AND coalesce(p.last_checklist_update, c.updated_at) < now() - interval '14 days'
        THEN 2 ELSE 0
      END
    + CASE WHEN coalesce(ts.products_filled, 0) = 0 THEN 1 ELSE 0 END
  )::int AS risk_score
FROM public.clients c
LEFT JOIN public.client_progress p ON p.client_id = c.id
LEFT JOIN public.client_test_slot_summary ts ON ts.client_id = c.id
LEFT JOIN open_commitments oc ON oc.client_id = c.id
LEFT JOIN latest_report lr ON lr.client_id = c.id;

COMMENT ON COLUMN public.performance_reports.period IS
  'Inclusive start date for a daily or range performance report.';
COMMENT ON COLUMN public.performance_reports.period_end IS
  'Inclusive end date. Equal to period for a daily report.';

COMMIT;

-- Verification: every boolean should be true.
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'performance_reports'
      AND column_name = 'period_end'
      AND is_nullable = 'NO'
  ) AS period_end_ready,
  EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.performance_reports'::regclass
      AND conname = 'performance_reports_period_order'
  ) AS period_order_check_ready,
  EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.performance_reports'::regclass
      AND conname = 'performance_reports_client_period_range_key'
  ) AS exact_range_upsert_ready,
  NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.performance_reports'::regclass
      AND conname = 'performance_reports_client_id_period_key'
  ) AS legacy_month_key_removed,
  NOT EXISTS (
    SELECT 1
    FROM public.performance_reports
    WHERE period_end < period
  ) AS all_periods_valid,
  position(
    'period_end' IN pg_get_viewdef('public.client_risk_overview'::regclass, true)
  ) > 0 AS latest_report_uses_period_end;

SELECT
  count(*) AS reports,
  count(*) FILTER (WHERE period = period_end) AS daily_reports,
  count(*) FILTER (WHERE period < period_end) AS range_reports
FROM public.performance_reports;
