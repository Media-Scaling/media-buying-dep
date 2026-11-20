-- Media Buying Hub V19.5 — the most specific report owns a day
--
-- Replaces the overlap rule from 0047 ("most recently saved wins"). When
-- reports of the same client cover the same day, that day belongs to:
--   1. the report with the SHORTEST period (daily > week > month > 30 days);
--   2. on a tie, the report with fewer days outside that day's calendar month
--      (a Sep 1-30 report beats a Sep 10 - Oct 9 rolling window in September);
--   3. on a tie, the most recently saved report.
-- A report still counts proportionally for the days it owns. Nothing else
-- changes: same columns, same month-to-date window, same portfolio views.
--
-- Run after 0047. Idempotent: safe to run more than once.

BEGIN;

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
    (report.period_end - report.period + 1) AS report_days,
    (
      (report.period_end - report.period + 1)
      - (
        least(report.period_end, (date_trunc('month', day) + interval '1 month - 1 day')::date)
        - greatest(report.period, date_trunc('month', day)::date)
        + 1
      )
    ) AS days_outside_month,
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
  ORDER BY
    client_id,
    day,
    report_days ASC,
    days_outside_month ASC,
    updated_at DESC,
    created_at DESC,
    report_id DESC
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

COMMIT;

-- Verification: every boolean should be true.
SELECT
  NOT EXISTS (
    SELECT client_id FROM public.client_performance_month_to_date
    GROUP BY client_id HAVING count(*) > 1
  ) AS one_row_per_client,
  NOT EXISTS (
    SELECT 1 FROM public.client_performance_month_to_date
    WHERE covered_days > window_end - window_start + 1
  ) AS no_day_counted_twice,
  pg_get_viewdef('public.client_performance_month_to_date'::regclass) LIKE '%days_outside_month%'
    AS specific_report_rule;
