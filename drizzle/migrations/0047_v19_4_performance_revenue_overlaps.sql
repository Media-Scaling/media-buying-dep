-- Media Buying Hub V19.4 — calculated ROAS and overlapping reports
--
-- 1. Performance reports and campaign rows store REVENUE. ROAS is calculated
--    by the database (revenue / spend) and is no longer typed by hand.
--    Existing rows get revenue = spend x ROAS, so history keeps its values.
-- 2. Overlapping reports are counted once per day. When reports of the same
--    client cover the same day, the most recently saved one owns that day; an
--    older report only counts for the days it still owns, proportionally.
-- 3. Portfolio indicators (Reports, Dashboard, Team performance, AM overview)
--    use the CURRENT MONTH TO DATE built from those days. A report crossing
--    the month boundary counts proportionally to its days inside the month.
--    The trend compares with the same days of the previous month.
--
-- Run after 0046. Idempotent: safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Revenue columns and calculated ROAS
-- ---------------------------------------------------------------------------

ALTER TABLE public.performance_reports
  ADD COLUMN IF NOT EXISTS revenue numeric;

ALTER TABLE public.performance_report_campaigns
  ADD COLUMN IF NOT EXISTS revenue numeric;

ALTER TABLE public.performance_reports
  DROP CONSTRAINT IF EXISTS performance_reports_revenue_nonnegative,
  ADD CONSTRAINT performance_reports_revenue_nonnegative
    CHECK (revenue IS NULL OR revenue >= 0);

ALTER TABLE public.performance_report_campaigns
  DROP CONSTRAINT IF EXISTS performance_report_campaigns_revenue_nonnegative,
  ADD CONSTRAINT performance_report_campaigns_revenue_nonnegative
    CHECK (revenue IS NULL OR revenue >= 0);

COMMENT ON COLUMN public.performance_reports.revenue IS
  'Revenue (USD) attributed to the report period.';
COMMENT ON COLUMN public.performance_reports.roas IS
  'Calculated return on ad spend: revenue divided by spend.';
COMMENT ON COLUMN public.performance_report_campaigns.revenue IS
  'Revenue (USD) attributed to the campaign in the report period.';
COMMENT ON COLUMN public.performance_report_campaigns.roas IS
  'Calculated return on ad spend: revenue divided by spend.';

-- Backfill revenue without touching updated_at (it decides which report owns
-- an overlapping day).
ALTER TABLE public.performance_reports DISABLE TRIGGER trg_reports_updated;

UPDATE public.performance_reports
SET revenue = spend * roas
WHERE revenue IS NULL
  AND spend IS NOT NULL
  AND spend > 0
  AND roas IS NOT NULL;

ALTER TABLE public.performance_reports ENABLE TRIGGER trg_reports_updated;

UPDATE public.performance_report_campaigns
SET revenue = spend * roas
WHERE revenue IS NULL
  AND spend IS NOT NULL
  AND spend > 0
  AND roas IS NOT NULL;

CREATE OR REPLACE FUNCTION public.calculate_report_roas()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.roas := CASE
    WHEN NEW.spend IS NOT NULL AND NEW.spend > 0 AND NEW.revenue IS NOT NULL
      THEN round(NEW.revenue / NEW.spend, 4)
    ELSE NULL
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_calculate_report_roas ON public.performance_reports;
CREATE TRIGGER trg_calculate_report_roas
BEFORE INSERT OR UPDATE OF spend, revenue, roas ON public.performance_reports
FOR EACH ROW EXECUTE FUNCTION public.calculate_report_roas();

DROP TRIGGER IF EXISTS trg_calculate_report_campaign_roas ON public.performance_report_campaigns;
CREATE TRIGGER trg_calculate_report_campaign_roas
BEFORE INSERT OR UPDATE OF spend, revenue, roas ON public.performance_report_campaigns
FOR EACH ROW EXECUTE FUNCTION public.calculate_report_roas();

-- ---------------------------------------------------------------------------
-- 2. Month-to-date performance per client (one consolidated number)
-- ---------------------------------------------------------------------------
-- Every day counts once. When reports of the same client overlap, each shared
-- day belongs to the most recently saved report (updated_at); a report then
-- contributes the share of its metrics that matches the days it still owns
-- (e.g. a 9-day range that lost 1 day to a newer daily report counts 8/9).
-- The same proportional rule applies to reports crossing the month boundary.

CREATE OR REPLACE VIEW public.client_performance_month_to_date
WITH (security_invoker = true)
AS
WITH bounds AS (
  SELECT
    date_trunc('month', current_date)::date AS current_start,
    current_date AS current_end,
    (date_trunc('month', current_date) - interval '1 month')::date AS previous_start
),
windows AS (
  SELECT 'current'::text AS window_key, current_start AS window_start, current_end AS window_end
  FROM bounds
  UNION ALL
  SELECT
    'previous',
    previous_start,
    least(previous_start + (current_end - current_start), current_start - 1)
  FROM bounds
),
report_days AS (
  SELECT
    report.id AS report_id,
    report.client_id,
    day::date AS day,
    report.updated_at,
    report.created_at
  FROM public.performance_reports report
  CROSS JOIN bounds
  CROSS JOIN LATERAL generate_series(
    greatest(report.period, bounds.previous_start),
    least(report.period_end, bounds.current_end),
    interval '1 day'
  ) AS day
  WHERE report.period <= bounds.current_end
    AND report.period_end >= bounds.previous_start
),
day_owner AS (
  SELECT DISTINCT ON (client_id, day)
    client_id,
    day,
    report_id
  FROM report_days
  ORDER BY client_id, day, updated_at DESC, created_at DESC, report_id DESC
),
owned AS (
  SELECT
    owner.client_id,
    w.window_key,
    owner.report_id,
    count(*)::int AS owned_days,
    min(owner.day) AS covered_from,
    max(owner.day) AS covered_to
  FROM day_owner owner
  JOIN windows w ON owner.day BETWEEN w.window_start AND w.window_end
  GROUP BY owner.client_id, w.window_key, owner.report_id
),
pieces AS (
  SELECT
    owned.client_id,
    owned.window_key,
    owned.owned_days,
    owned.covered_from,
    owned.covered_to,
    owned.owned_days::numeric / (report.period_end - report.period + 1) AS share,
    report.spend,
    report.revenue,
    report.ctr,
    report.connect_rate,
    report.atc,
    report.ic,
    report.purchases
  FROM owned
  JOIN public.performance_reports report ON report.id = owned.report_id
),
totals AS (
  SELECT
    client_id,
    window_key,
    count(*)::int AS report_count,
    min(covered_from) AS covered_from,
    max(covered_to) AS covered_to,
    sum(owned_days)::int AS covered_days,
    sum(spend * share) AS spend,
    sum(revenue * share) AS revenue,
    sum(spend * share) FILTER (WHERE revenue IS NOT NULL) AS spend_with_revenue,
    sum(ctr * spend * share) FILTER (WHERE ctr IS NOT NULL AND spend IS NOT NULL) AS ctr_weighted,
    sum(spend * share) FILTER (WHERE ctr IS NOT NULL AND spend IS NOT NULL) AS ctr_spend,
    avg(ctr) AS ctr_plain,
    sum(connect_rate * spend * share)
      FILTER (WHERE connect_rate IS NOT NULL AND spend IS NOT NULL) AS connect_weighted,
    sum(spend * share)
      FILTER (WHERE connect_rate IS NOT NULL AND spend IS NOT NULL) AS connect_spend,
    avg(connect_rate) AS connect_plain,
    sum(atc * share) AS atc,
    sum(ic * share) AS ic,
    sum(purchases * share) AS purchases
  FROM pieces
  GROUP BY client_id, window_key
)
SELECT
  client.id AS client_id,
  current_window.window_start,
  current_window.window_end,
  coalesce(cur.report_count, 0) AS report_count,
  cur.covered_from,
  cur.covered_to,
  coalesce(cur.covered_days, 0) AS covered_days,
  round(cur.spend, 2) AS spend,
  round(cur.revenue, 2) AS revenue,
  CASE
    WHEN cur.spend_with_revenue > 0 THEN round(cur.revenue / cur.spend_with_revenue, 4)
  END AS roas,
  round(
    CASE WHEN cur.ctr_spend > 0 THEN cur.ctr_weighted / cur.ctr_spend ELSE cur.ctr_plain END,
    2
  ) AS ctr,
  round(
    CASE
      WHEN cur.connect_spend > 0 THEN cur.connect_weighted / cur.connect_spend
      ELSE cur.connect_plain
    END,
    2
  ) AS connect_rate,
  round(cur.atc, 1) AS atc,
  round(cur.ic, 1) AS ic,
  round(cur.purchases, 1) AS purchases,
  previous_window.window_start AS previous_window_start,
  previous_window.window_end AS previous_window_end,
  coalesce(prev.covered_days, 0) AS previous_covered_days,
  round(prev.spend, 2) AS previous_spend,
  round(prev.revenue, 2) AS previous_revenue,
  CASE
    WHEN prev.spend_with_revenue > 0 THEN round(prev.revenue / prev.spend_with_revenue, 4)
  END AS previous_roas
FROM public.clients client
CROSS JOIN (SELECT * FROM windows WHERE window_key = 'current') current_window
CROSS JOIN (SELECT * FROM windows WHERE window_key = 'previous') previous_window
LEFT JOIN totals cur ON cur.client_id = client.id AND cur.window_key = 'current'
LEFT JOIN totals prev ON prev.client_id = client.id AND prev.window_key = 'previous';

GRANT SELECT ON public.client_performance_month_to_date TO authenticated;
GRANT ALL ON public.client_performance_month_to_date TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Portfolio view: latest_* now means "current month to date"
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_risk_overview
WITH (security_invoker = true)
AS
WITH open_commitments AS (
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
  performance.roas AS latest_roas,
  performance.spend AS latest_spend,
  performance.covered_from AS latest_period,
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
          WHEN performance.roas IS NOT NULL AND performance.roas < 3 THEN 2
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
  test_slots.last_launch_date,
  performance.revenue AS latest_revenue,
  performance.covered_to AS latest_period_end
FROM public.clients client
LEFT JOIN public.client_progress progress ON progress.client_id = client.id
LEFT JOIN public.client_test_slot_summary test_slots ON test_slots.client_id = client.id
LEFT JOIN open_commitments ON open_commitments.client_id = client.id
LEFT JOIN public.client_performance_month_to_date performance
  ON performance.client_id = client.id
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

-- Team totals: revenue is the reported revenue, not spend x ROAS.
CREATE OR REPLACE VIEW public.am_operation_overview
WITH (security_invoker = true)
AS
SELECT
  risk.assigned_am_id AS am_id,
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
    sum(risk.latest_revenue) FILTER (WHERE risk.status <> 'Sleeping'),
    0
  )::numeric AS revenue_est
FROM public.client_risk_overview risk
WHERE public.is_manager() OR auth.role() = 'service_role'
GROUP BY risk.assigned_am_id;

GRANT SELECT ON public.am_operation_overview TO authenticated;
GRANT ALL ON public.am_operation_overview TO service_role;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification: every boolean should be true; legacy_roas_without_revenue is
-- informational (old reports with ROAS but no spend, so revenue is unknown).
-- ---------------------------------------------------------------------------
SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'performance_reports'
      AND column_name = 'revenue'
  ) AS reports_have_revenue,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'performance_report_campaigns'
      AND column_name = 'revenue'
  ) AS campaigns_have_revenue,
  EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_calculate_report_roas'
  ) AS roas_trigger,
  EXISTS (
    SELECT 1 FROM information_schema.views
    WHERE table_schema = 'public' AND table_name = 'client_performance_month_to_date'
  ) AS month_to_date_view,
  NOT EXISTS (
    SELECT client_id FROM public.client_performance_month_to_date
    GROUP BY client_id HAVING count(*) > 1
  ) AS one_row_per_client,
  NOT EXISTS (
    SELECT 1 FROM public.client_performance_month_to_date
    WHERE covered_days > window_end - window_start + 1
  ) AS no_day_counted_twice,
  (
    SELECT count(*) FROM public.performance_reports
    WHERE roas IS NOT NULL AND revenue IS NULL
  ) AS legacy_roas_without_revenue;
