-- 0009 — Funnel step rates computed in the database
--
-- Three new percentages, written like ctr / connect_rate (x 100, 2 decimals,
-- NULL when the denominator is 0 or a value is missing):
--   opt_in_rate  = leads x 100 / page_views
--   booking_rate = booked_calls x 100 / leads
--   close_rate   = sales x 100 / booked_calls
--
-- On a single report (generated columns on performance_reports and
-- performance_report_campaigns) they are plain ratios. Over a range
-- (private.performance_totals, performance_series) they follow the 0008 rule
-- for the funnel fields: only reports that filled the optional field count,
-- so partial reporting does not inflate or dilute them:
--   opt_in_rate  = leads of the reports with page views / page views
--   close_rate   = sales / bookings of the reports with sales
--   booking_rate = bookings / leads (both core fields: plain ratio of totals)
--
-- New columns, appended at the end (nothing existing changes name or type):
--   performance_reports, performance_report_campaigns: opt_in_rate,
--     booking_rate, close_rate
--   private.performance_totals: opt_in_rate, booking_rate, close_rate
--   client_performance_month_to_date: opt_in_rate, booking_rate, close_rate,
--     previous_opt_in_rate, previous_booking_rate, previous_close_rate
--   client_overview: mtd_opt_in_rate, mtd_booking_rate, mtd_close_rate
--   portfolio_performance_month_to_date: opt_in_rate, booking_rate, close_rate
--   performance_summary: opt_in_rate, booking_rate, close_rate and the
--     compare_ versions
--   performance_by_client: same as performance_summary
--   performance_series: opt_in_rate, booking_rate, close_rate
--
-- Postgres cannot change a function's OUT columns in place, so
-- private.performance_totals and the three period RPCs are dropped and
-- recreated with identical arguments and grants. performance_totals is read
-- by client_performance_month_to_date and portfolio_performance_month_to_date,
-- and client_overview / am_operation_overview / portfolio sit on top of the
-- month-to-date view, so those four views are dropped and recreated in
-- dependency order with the same definitions (0007 / 0008), the same grants
-- and comments, plus the appended columns. No other database object depends
-- on them (checked with pg_depend). Everything runs in one transaction.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Per-report rates (generated columns)
-- ---------------------------------------------------------------------------

ALTER TABLE public.performance_reports
  ADD COLUMN IF NOT EXISTS opt_in_rate numeric GENERATED ALWAYS AS (
    CASE WHEN page_views > 0 THEN round(leads::numeric * 100 / page_views, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS booking_rate numeric GENERATED ALWAYS AS (
    CASE WHEN leads > 0 THEN round(booked_calls::numeric * 100 / leads, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS close_rate numeric GENERATED ALWAYS AS (
    CASE WHEN booked_calls > 0 THEN round(sales::numeric * 100 / booked_calls, 2) END
  ) STORED;

ALTER TABLE public.performance_report_campaigns
  ADD COLUMN IF NOT EXISTS opt_in_rate numeric GENERATED ALWAYS AS (
    CASE WHEN page_views > 0 THEN round(leads::numeric * 100 / page_views, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS booking_rate numeric GENERATED ALWAYS AS (
    CASE WHEN leads > 0 THEN round(booked_calls::numeric * 100 / leads, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS close_rate numeric GENERATED ALWAYS AS (
    CASE WHEN booked_calls > 0 THEN round(sales::numeric * 100 / booked_calls, 2) END
  ) STORED;

COMMENT ON COLUMN public.performance_reports.opt_in_rate IS 'Calculated: leads / page_views x 100 (percent).';
COMMENT ON COLUMN public.performance_reports.booking_rate IS 'Calculated: booked_calls / leads x 100 (percent).';
COMMENT ON COLUMN public.performance_reports.close_rate IS 'Calculated: sales / booked_calls x 100 (percent).';

-- ---------------------------------------------------------------------------
-- 2. Drop the objects whose output columns change (dependents first)
-- ---------------------------------------------------------------------------

DROP VIEW public.portfolio_performance_month_to_date;
DROP VIEW public.am_operation_overview;
DROP VIEW public.client_overview;
DROP VIEW public.client_performance_month_to_date;
DROP FUNCTION private.performance_totals(date, date, uuid[], boolean);
DROP FUNCTION public.performance_summary(date, date, date, date, uuid[], uuid[], uuid[], boolean);
DROP FUNCTION public.performance_by_client(date, date, date, date, uuid[], uuid[], uuid[], boolean);
DROP FUNCTION public.performance_series(date, date, uuid[], uuid[], uuid[], boolean, boolean);

-- ---------------------------------------------------------------------------
-- 3. private.performance_totals (0008 + three rates at the end)
-- ---------------------------------------------------------------------------

-- Totals and blended ratios for p_from..p_to over the given clients (NULL =
-- every readable client). One row per client with data when p_by_client,
-- otherwise one row for all of them (no row at all when nothing is reported).
-- A report counts pro-rata: (days it owns in the range) / (its days).
-- Sums are NULL when no counted report filled that field. connect_rate,
-- opt_in_rate, close_rate, cost_per_sale and roas only use reports that filled
-- their optional funnel field (page views, sales, revenue), so a report
-- without it neither dilutes nor inflates the rate.
CREATE FUNCTION private.performance_totals(
  p_from date,
  p_to date,
  p_client_ids uuid[] DEFAULT NULL,
  p_by_client boolean DEFAULT false
)
RETURNS TABLE (
  client_id uuid,
  report_count integer,
  clients_with_data integer,
  covered_from date,
  covered_to date,
  covered_days integer,
  covered_client_days integer,
  spend numeric,
  impressions numeric,
  clicks numeric,
  page_views numeric,
  leads numeric,
  booked_calls numeric,
  sales numeric,
  revenue numeric,
  ctr numeric,
  cpc numeric,
  connect_rate numeric,
  cpl numeric,
  cost_per_booking numeric,
  cost_per_sale numeric,
  roas numeric,
  opt_in_rate numeric,
  booking_rate numeric,
  close_rate numeric
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH owners AS (
    SELECT o.client_id, o.day, o.report_id
    FROM private.report_day_owners(p_from, p_to, p_client_ids) o
  ),
  per_report AS (
    SELECT o.client_id, o.report_id, count(*)::numeric AS owned_days,
      min(o.day) AS covered_from, max(o.day) AS covered_to
    FROM owners o
    GROUP BY o.client_id, o.report_id
  ),
  pieces AS (
    SELECT pr.client_id, pr.owned_days, pr.covered_from, pr.covered_to,
      pr.owned_days / (r.period_end - r.period + 1) AS share,
      r.spend, r.impressions, r.clicks, r.page_views, r.leads, r.booked_calls, r.sales, r.revenue
    FROM per_report pr
    JOIN public.performance_reports r ON r.id = pr.report_id
  ),
  sums AS (
    SELECT
      CASE WHEN p_by_client THEN p.client_id END AS client_key,
      count(*)::int AS report_count,
      count(DISTINCT p.client_id)::int AS clients_with_data,
      min(p.covered_from) AS covered_from,
      max(p.covered_to) AS covered_to,
      sum(p.owned_days)::int AS covered_client_days,
      sum(p.spend * p.share) AS spend,
      sum(p.impressions * p.share) AS impressions,
      sum(p.clicks * p.share) AS clicks,
      sum(p.page_views * p.share) AS page_views,
      sum(p.leads * p.share) AS leads,
      sum(p.booked_calls * p.share) AS booked_calls,
      sum(p.sales * p.share) AS sales,
      sum(p.revenue * p.share) AS revenue,
      sum(p.clicks * p.share) FILTER (WHERE p.page_views IS NOT NULL) AS clicks_with_page_views,
      sum(p.spend * p.share) FILTER (WHERE p.sales IS NOT NULL) AS spend_with_sales,
      sum(p.spend * p.share) FILTER (WHERE p.revenue IS NOT NULL) AS spend_with_revenue,
      sum(p.leads * p.share) FILTER (WHERE p.page_views IS NOT NULL) AS leads_with_page_views,
      sum(p.booked_calls * p.share) FILTER (WHERE p.sales IS NOT NULL) AS booked_calls_with_sales
    FROM pieces p
    GROUP BY 1
  ),
  day_counts AS (
    SELECT CASE WHEN p_by_client THEN o.client_id END AS client_key,
      count(DISTINCT o.day)::int AS covered_days
    FROM owners o
    GROUP BY 1
  )
  SELECT
    s.client_key,
    s.report_count,
    s.clients_with_data,
    s.covered_from,
    s.covered_to,
    d.covered_days,
    s.covered_client_days,
    round(s.spend, 2),
    round(s.impressions),
    round(s.clicks),
    round(s.page_views),
    round(s.leads, 1),
    round(s.booked_calls, 1),
    round(s.sales, 1),
    round(s.revenue, 2),
    private.safe_ratio(s.clicks, s.impressions, 100),
    private.safe_ratio(s.spend, s.clicks),
    private.safe_ratio(s.page_views, s.clicks_with_page_views, 100),
    private.safe_ratio(s.spend, s.leads),
    private.safe_ratio(s.spend, s.booked_calls),
    private.safe_ratio(s.spend_with_sales, s.sales),
    private.safe_ratio(s.revenue, s.spend_with_revenue),
    private.safe_ratio(s.leads_with_page_views, s.page_views, 100),
    private.safe_ratio(s.booked_calls, s.leads, 100),
    private.safe_ratio(s.sales, s.booked_calls_with_sales, 100)
  FROM sums s
  JOIN day_counts d ON d.client_key IS NOT DISTINCT FROM s.client_key
$$;

REVOKE ALL ON FUNCTION private.performance_totals(date, date, uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.performance_totals(date, date, uuid[], boolean)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Views, recreated in dependency order (0008 definitions + appended columns)
-- ---------------------------------------------------------------------------

CREATE VIEW public.client_performance_month_to_date WITH (security_invoker = true) AS
WITH bounds AS (
  SELECT
    date_trunc('month', private.business_today())::date AS current_start,
    private.business_today() AS current_end,
    (date_trunc('month', private.business_today()) - interval '1 month')::date AS previous_start
),
windows AS (
  SELECT current_start, current_end, previous_start,
    least(previous_start + (current_end - current_start), current_start - 1) AS previous_end
  FROM bounds
),
cur AS (
  SELECT t.* FROM windows w
  CROSS JOIN LATERAL private.performance_totals(w.current_start, w.current_end, NULL, true) t
),
prev AS (
  SELECT t.* FROM windows w
  CROSS JOIN LATERAL private.performance_totals(w.previous_start, w.previous_end, NULL, true) t
)
SELECT
  c.id AS client_id,
  w.current_start AS window_start,
  w.current_end AS window_end,
  coalesce(cur.report_count, 0) AS report_count,
  cur.covered_from,
  cur.covered_to,
  coalesce(cur.covered_days, 0) AS covered_days,
  cur.spend,
  cur.impressions,
  cur.clicks,
  cur.leads,
  cur.booked_calls,
  cur.ctr,
  cur.cpc,
  cur.cpl,
  cur.cost_per_booking AS cost_per_booked_call,
  w.previous_start AS previous_window_start,
  w.previous_end AS previous_window_end,
  coalesce(prev.covered_days, 0) AS previous_covered_days,
  prev.spend AS previous_spend,
  prev.leads AS previous_leads,
  prev.booked_calls AS previous_booked_calls,
  prev.cpl AS previous_cpl,
  -- 0008
  cur.page_views,
  cur.sales,
  cur.revenue,
  cur.connect_rate,
  cur.cost_per_sale,
  cur.roas,
  coalesce(prev.report_count, 0) AS previous_report_count,
  prev.clicks AS previous_clicks,
  prev.page_views AS previous_page_views,
  prev.sales AS previous_sales,
  prev.revenue AS previous_revenue,
  prev.connect_rate AS previous_connect_rate,
  prev.cost_per_booking AS previous_cost_per_booked_call,
  prev.roas AS previous_roas,
  -- 0009
  cur.opt_in_rate,
  cur.booking_rate,
  cur.close_rate,
  prev.opt_in_rate AS previous_opt_in_rate,
  prev.booking_rate AS previous_booking_rate,
  prev.close_rate AS previous_close_rate
FROM public.clients c
CROSS JOIN windows w
LEFT JOIN cur ON cur.client_id = c.id
LEFT JOIN prev ON prev.client_id = c.id;

CREATE VIEW public.client_overview WITH (security_invoker = true) AS
WITH asset_counts AS (
  SELECT a.client_id,
    count(*)::int AS assets_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS assets_done,
    count(*) FILTER (WHERE a.status = 'In progress')::int AS assets_in_progress,
    count(*) FILTER (WHERE a.status = 'Sent')::int AS assets_sent,
    count(*) FILTER (WHERE a.status = 'Not approved')::int AS assets_not_approved,
    count(*) FILTER (WHERE a.status = 'Not started')::int AS assets_not_started,
    coalesce(bool_or(a.asset = 'vsl_recorded' AND a.status = 'Approved'), false) AS vsl_recorded,
    max(a.status_changed_at) AS last_asset_update
  FROM public.client_assets a
  GROUP BY a.client_id
),
tests AS (
  SELECT t.client_id,
    count(*)::int AS ad_tests_total,
    count(*) FILTER (WHERE t.status = 'Live')::int AS ad_tests_live,
    count(*) FILTER (WHERE t.status = 'Winner')::int AS ad_tests_winners
  FROM public.ad_tests t
  GROUP BY t.client_id
),
base AS (
  SELECT
    c.id AS client_id,
    c.name,
    c.business,
    cp.name AS client_partner,
    c.assigned_am_id,
    c.status_id,
    s.key AS status_key,
    s.name AS status_name,
    s.color AS status_color,
    s.behavior AS status_behavior,
    c.offer,
    c.niche,
    c.onboarding_form,
    c.ticket,
    c.close_model,
    c.monthly_ad_budget,
    c.crm,
    c.website_platform,
    c.ad_account_id,
    c.phase,
    c.missing_from_client,
    c.next_step,
    c.links,
    c.notes,
    c.last_update,
    c.created_at,
    c.updated_at,
    CASE WHEN c.phase = 'Paused' THEN NULL
      ELSE array_position(enum_range(NULL::public.client_phase), c.phase)
    END AS stage_number,
    coalesce(ac.assets_total, 0) AS assets_total,
    coalesce(ac.assets_done, 0) AS assets_done,
    coalesce(ac.assets_in_progress, 0) AS assets_in_progress,
    coalesce(ac.assets_sent, 0) AS assets_sent,
    coalesce(ac.assets_not_approved, 0) AS assets_not_approved,
    coalesce(ac.assets_not_started, 0) AS assets_not_started,
    coalesce(ac.vsl_recorded, false) AS vsl_recorded,
    ac.last_asset_update,
    coalesce(t.ad_tests_total, 0) AS ad_tests_total,
    coalesce(t.ad_tests_live, 0) AS ad_tests_live,
    coalesce(t.ad_tests_winners, 0) AS ad_tests_winners,
    (c.phase = 'Paused' OR s.behavior = 'Paused') AS is_paused,
    (s.behavior = 'Churn') AS is_churned,
    (private.business_today() - private.business_date(c.last_update))::int AS days_since_update,
    coalesce(m.report_count, 0) AS mtd_report_count,
    m.covered_from AS mtd_covered_from,
    m.covered_to AS mtd_covered_to,
    coalesce(m.covered_days, 0) AS mtd_covered_days,
    m.spend AS mtd_spend,
    m.impressions AS mtd_impressions,
    m.clicks AS mtd_clicks,
    m.leads AS mtd_leads,
    m.booked_calls AS mtd_booked_calls,
    m.ctr AS mtd_ctr,
    m.cpc AS mtd_cpc,
    m.cpl AS mtd_cpl,
    m.cost_per_booked_call AS mtd_cost_per_booked_call,
    c.client_partner_id,
    c.niche_id,
    n.name AS niche_name,
    m.page_views AS mtd_page_views,
    m.sales AS mtd_sales,
    m.revenue AS mtd_revenue,
    m.connect_rate AS mtd_connect_rate,
    m.cost_per_sale AS mtd_cost_per_sale,
    m.roas AS mtd_roas,
    m.opt_in_rate AS mtd_opt_in_rate,
    m.booking_rate AS mtd_booking_rate,
    m.close_rate AS mtd_close_rate
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.niches n ON n.id = c.niche_id
  LEFT JOIN asset_counts ac ON ac.client_id = c.id
  LEFT JOIN tests t ON t.client_id = c.id
  LEFT JOIN public.client_performance_month_to_date m ON m.client_id = c.id
),
flags AS (
  SELECT base.*,
    (base.is_paused OR base.is_churned) AS is_inactive,
    NOT base.is_churned AS in_pipeline,
    (NOT (base.is_paused OR base.is_churned) AND coalesce(base.stage_number, 0) >= 5) AS ads_live,
    (NOT (base.is_paused OR base.is_churned)
      AND base.days_since_update >= private.stall_days()) AS is_stalled
  FROM base
),
reasons AS (
  -- Ordered by urgency. Inactive clients (paused or churned) never need attention.
  SELECT flags.*,
    CASE WHEN flags.is_inactive THEN ARRAY[]::text[] ELSE array_remove(ARRAY[
      CASE WHEN flags.assets_not_approved > 0 THEN 'not_approved' END,
      CASE WHEN coalesce(btrim(flags.missing_from_client), '') <> '' THEN 'waiting_on_client' END,
      CASE WHEN flags.onboarding_form = 'Missing Info' THEN 'onboarding_incomplete' END,
      CASE WHEN flags.ads_live AND flags.mtd_report_count = 0 THEN 'no_report' END,
      CASE WHEN coalesce(btrim(flags.next_step), '') = '' THEN 'no_next_step' END,
      CASE WHEN flags.next_step ~* '\y(wait|waiting|awaiting|pending|blocked|chase|follow[- ]?up)\y'
        THEN 'next_step_waiting' END,
      CASE WHEN flags.is_stalled THEN 'stalled' END
    ], NULL) END AS attention_reasons
  FROM flags
)
SELECT
  client_id,
  name,
  business,
  client_partner,
  assigned_am_id,
  status_id,
  status_key,
  status_name,
  status_color,
  status_behavior,
  offer,
  niche,
  onboarding_form,
  ticket,
  close_model,
  monthly_ad_budget,
  crm,
  website_platform,
  ad_account_id,
  phase,
  missing_from_client,
  next_step,
  links,
  notes,
  last_update,
  created_at,
  updated_at,
  stage_number,
  7 AS stage_total,
  CASE WHEN stage_number IS NULL THEN NULL ELSE round(stage_number * 100.0 / 7)::int END AS stage_pct,
  assets_total,
  assets_done,
  assets_in_progress,
  assets_sent,
  assets_not_approved,
  assets_not_started,
  CASE WHEN assets_total > 0 THEN round(assets_done * 100.0 / assets_total)::int ELSE 0 END AS assets_pct,
  vsl_recorded,
  last_asset_update,
  ad_tests_total,
  ad_tests_live,
  ad_tests_winners,
  is_paused,
  is_churned,
  is_inactive,
  in_pipeline,
  CASE WHEN is_churned THEN NULL
    WHEN is_paused THEN 'Paused'::public.client_phase
    ELSE phase
  END AS pipeline_column,
  ads_live,
  (in_pipeline AND NOT is_paused AND NOT ads_live) AS is_building,
  days_since_update,
  is_stalled,
  attention_reasons,
  cardinality(attention_reasons) > 0 AS needs_attention,
  (
    CASE WHEN 'not_approved' = ANY (attention_reasons) THEN 2 * assets_not_approved ELSE 0 END
    + CASE WHEN 'waiting_on_client' = ANY (attention_reasons) THEN 2 ELSE 0 END
    + CASE WHEN 'onboarding_incomplete' = ANY (attention_reasons) THEN 1 ELSE 0 END
    + CASE WHEN 'no_report' = ANY (attention_reasons) THEN 2 ELSE 0 END
    + CASE WHEN 'no_next_step' = ANY (attention_reasons) THEN 1 ELSE 0 END
    + CASE WHEN 'next_step_waiting' = ANY (attention_reasons) THEN 1 ELSE 0 END
    + CASE WHEN 'stalled' = ANY (attention_reasons) THEN 2 ELSE 0 END
  )::int AS risk_score,
  mtd_report_count,
  mtd_covered_from,
  mtd_covered_to,
  mtd_covered_days,
  mtd_spend,
  mtd_impressions,
  mtd_clicks,
  mtd_leads,
  mtd_booked_calls,
  mtd_ctr,
  mtd_cpc,
  mtd_cpl,
  mtd_cost_per_booked_call,
  client_partner_id,
  niche_id,
  niche_name,
  mtd_page_views,
  mtd_sales,
  mtd_revenue,
  mtd_connect_rate,
  mtd_cost_per_sale,
  mtd_roas,
  mtd_opt_in_rate,
  mtd_booking_rate,
  mtd_close_rate
FROM reasons;

COMMENT ON VIEW public.client_overview IS
  'Canonical per-client read model. Every screen and report reads indicators from here; see docs/DATA_MODEL.md.';
COMMENT ON COLUMN public.client_overview.client_partner IS 'Name from client_partners (via client_partner_id).';
COMMENT ON COLUMN public.client_overview.niche IS 'DEPRECATED legacy enum mirror; use niche_id / niche_name.';
COMMENT ON COLUMN public.client_overview.niche_name IS 'Name from niches (via niche_id).';

CREATE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT o.assigned_am_id AS am_id,
  count(*)::integer AS clients,
  count(*) FILTER (WHERE o.status_behavior = 'Active')::integer AS clients_active,
  count(*) FILTER (WHERE o.status_behavior = 'Onboarding')::integer AS clients_onboarding,
  count(*) FILTER (WHERE o.is_paused AND NOT o.is_churned)::integer AS clients_paused,
  count(*) FILTER (WHERE o.is_churned)::integer AS clients_churn,
  count(*) FILTER (WHERE o.is_building)::integer AS clients_building,
  count(*) FILTER (WHERE o.ads_live)::integer AS clients_live,
  coalesce(sum(o.assets_done) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_done,
  coalesce(sum(o.assets_total) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_total,
  coalesce(sum(o.assets_sent) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_awaiting_approval,
  coalesce(sum(o.assets_not_approved) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_not_approved,
  count(*) FILTER (WHERE 'waiting_on_client' = ANY (o.attention_reasons))::integer AS clients_missing_info,
  count(*) FILTER (WHERE o.is_stalled)::integer AS clients_stale,
  count(*) FILTER (WHERE 'no_report' = ANY (o.attention_reasons))::integer AS clients_no_report,
  coalesce(sum(o.ad_tests_live), 0)::integer AS ad_tests_live,
  coalesce(sum(o.mtd_spend) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS spend,
  coalesce(sum(o.mtd_leads) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS leads,
  coalesce(sum(o.mtd_booked_calls) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS booked_calls,
  coalesce(
    array_agg(DISTINCT btrim(o.client_partner) ORDER BY btrim(o.client_partner))
      FILTER (WHERE coalesce(btrim(o.client_partner), '') <> ''),
    ARRAY[]::text[]
  ) AS client_partners,
  coalesce(
    array_agg(DISTINCT o.client_partner_id) FILTER (WHERE o.client_partner_id IS NOT NULL),
    ARRAY[]::uuid[]
  ) AS client_partner_ids
FROM public.client_overview o
WHERE (SELECT private.can_read_all())
GROUP BY o.assigned_am_id;

-- Portfolio month to date: old columns from rounded per-client values (as
-- before); funnel columns from the reports of the same active clients.
CREATE VIEW public.portfolio_performance_month_to_date WITH (security_invoker = true) AS
WITH active AS (
  SELECT o.* FROM public.client_overview o WHERE NOT o.is_inactive
),
base AS (
  SELECT
    date_trunc('month', private.business_today())::date AS window_start,
    private.business_today() AS window_end,
    count(*)::int AS active_clients,
    count(*) FILTER (WHERE o.mtd_report_count > 0)::int AS clients_with_data,
    round(coalesce(sum(o.mtd_spend), 0), 2) AS spend,
    round(coalesce(sum(o.mtd_impressions), 0)) AS impressions,
    round(coalesce(sum(o.mtd_clicks), 0)) AS clicks,
    round(coalesce(sum(o.mtd_leads), 0), 1) AS leads,
    round(coalesce(sum(o.mtd_booked_calls), 0), 1) AS booked_calls,
    CASE WHEN sum(o.mtd_impressions) > 0
      THEN round(sum(o.mtd_clicks) * 100 / sum(o.mtd_impressions), 2) END AS ctr,
    CASE WHEN sum(o.mtd_clicks) > 0 THEN round(sum(o.mtd_spend) / sum(o.mtd_clicks), 2) END AS cpc,
    CASE WHEN sum(o.mtd_leads) > 0 THEN round(sum(o.mtd_spend) / sum(o.mtd_leads), 2) END AS cpl,
    CASE WHEN sum(o.mtd_booked_calls) > 0
      THEN round(sum(o.mtd_spend) / sum(o.mtd_booked_calls), 2) END AS cost_per_booked_call
  FROM active o
)
SELECT base.*,
  t.page_views,
  t.sales,
  t.revenue,
  t.connect_rate,
  t.cost_per_sale,
  t.roas,
  t.opt_in_rate,
  t.booking_rate,
  t.close_rate
FROM base
LEFT JOIN LATERAL private.performance_totals(
  base.window_start, base.window_end, ARRAY(SELECT a.client_id FROM active a), false
) t ON true;

REVOKE ALL ON public.client_performance_month_to_date, public.client_overview,
  public.am_operation_overview, public.portfolio_performance_month_to_date
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_performance_month_to_date, public.client_overview,
  public.am_operation_overview, public.portfolio_performance_month_to_date
  TO authenticated;
GRANT ALL ON public.client_performance_month_to_date, public.client_overview,
  public.am_operation_overview, public.portfolio_performance_month_to_date
  TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Period RPCs (0008 + three rates; same arguments and grants)
-- ---------------------------------------------------------------------------

CREATE FUNCTION public.performance_summary(
  p_from date,
  p_to date,
  p_compare_from date DEFAULT NULL,
  p_compare_to date DEFAULT NULL,
  p_client_ids uuid[] DEFAULT NULL,
  p_client_partner_ids uuid[] DEFAULT NULL,
  p_niche_ids uuid[] DEFAULT NULL,
  p_active_only boolean DEFAULT false
)
RETURNS TABLE (
  period_from date,
  period_to date,
  period_days integer,
  compare_from date,
  compare_to date,
  compare_days integer,
  clients_in_scope integer,
  report_count integer,
  clients_with_data integer,
  covered_days integer,
  covered_client_days integer,
  covered_from date,
  covered_to date,
  spend numeric,
  impressions numeric,
  clicks numeric,
  page_views numeric,
  leads numeric,
  booked_calls numeric,
  sales numeric,
  revenue numeric,
  ctr numeric,
  cpc numeric,
  connect_rate numeric,
  cpl numeric,
  cost_per_booking numeric,
  cost_per_sale numeric,
  roas numeric,
  compare_report_count integer,
  compare_clients_with_data integer,
  compare_covered_days integer,
  compare_covered_client_days integer,
  compare_covered_from date,
  compare_covered_to date,
  compare_spend numeric,
  compare_impressions numeric,
  compare_clicks numeric,
  compare_page_views numeric,
  compare_leads numeric,
  compare_booked_calls numeric,
  compare_sales numeric,
  compare_revenue numeric,
  compare_ctr numeric,
  compare_cpc numeric,
  compare_connect_rate numeric,
  compare_cpl numeric,
  compare_cost_per_booking numeric,
  compare_cost_per_sale numeric,
  compare_roas numeric,
  opt_in_rate numeric,
  booking_rate numeric,
  close_rate numeric,
  compare_opt_in_rate numeric,
  compare_booking_rate numeric,
  compare_close_rate numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  scope uuid[];
  has_compare boolean := p_compare_from IS NOT NULL OR p_compare_to IS NOT NULL;
BEGIN
  PERFORM private.assert_date_range(p_from, p_to, 'The period');
  IF has_compare THEN
    PERFORM private.assert_date_range(p_compare_from, p_compare_to, 'The comparison period');
  END IF;
  scope := private.performance_scope(p_client_ids, p_client_partner_ids, p_niche_ids, p_active_only);

  RETURN QUERY
  SELECT
    p_from, p_to, (p_to - p_from + 1)::int,
    CASE WHEN has_compare THEN p_compare_from END,
    CASE WHEN has_compare THEN p_compare_to END,
    CASE WHEN has_compare THEN (p_compare_to - p_compare_from + 1)::int END,
    cardinality(scope)::int,
    coalesce(cur.report_count, 0), coalesce(cur.clients_with_data, 0),
    coalesce(cur.covered_days, 0), coalesce(cur.covered_client_days, 0),
    cur.covered_from, cur.covered_to,
    cur.spend, cur.impressions, cur.clicks, cur.page_views, cur.leads, cur.booked_calls,
    cur.sales, cur.revenue,
    cur.ctr, cur.cpc, cur.connect_rate, cur.cpl, cur.cost_per_booking, cur.cost_per_sale, cur.roas,
    CASE WHEN has_compare THEN coalesce(cmp.report_count, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.clients_with_data, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.covered_days, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.covered_client_days, 0) END,
    cmp.covered_from, cmp.covered_to,
    cmp.spend, cmp.impressions, cmp.clicks, cmp.page_views, cmp.leads, cmp.booked_calls,
    cmp.sales, cmp.revenue,
    cmp.ctr, cmp.cpc, cmp.connect_rate, cmp.cpl, cmp.cost_per_booking, cmp.cost_per_sale, cmp.roas,
    cur.opt_in_rate, cur.booking_rate, cur.close_rate,
    cmp.opt_in_rate, cmp.booking_rate, cmp.close_rate
  FROM (SELECT 1) AS one
  LEFT JOIN private.performance_totals(p_from, p_to, scope, false) cur ON true
  LEFT JOIN private.performance_totals(
    CASE WHEN has_compare THEN p_compare_from END,
    CASE WHEN has_compare THEN p_compare_to END,
    scope, false
  ) cmp ON has_compare;
END;
$$;

CREATE FUNCTION public.performance_by_client(
  p_from date,
  p_to date,
  p_compare_from date DEFAULT NULL,
  p_compare_to date DEFAULT NULL,
  p_client_ids uuid[] DEFAULT NULL,
  p_client_partner_ids uuid[] DEFAULT NULL,
  p_niche_ids uuid[] DEFAULT NULL,
  p_active_only boolean DEFAULT false
)
RETURNS TABLE (
  client_id uuid,
  period_days integer,
  compare_days integer,
  report_count integer,
  covered_days integer,
  covered_from date,
  covered_to date,
  spend numeric,
  impressions numeric,
  clicks numeric,
  page_views numeric,
  leads numeric,
  booked_calls numeric,
  sales numeric,
  revenue numeric,
  ctr numeric,
  cpc numeric,
  connect_rate numeric,
  cpl numeric,
  cost_per_booking numeric,
  cost_per_sale numeric,
  roas numeric,
  compare_report_count integer,
  compare_covered_days integer,
  compare_covered_from date,
  compare_covered_to date,
  compare_spend numeric,
  compare_impressions numeric,
  compare_clicks numeric,
  compare_page_views numeric,
  compare_leads numeric,
  compare_booked_calls numeric,
  compare_sales numeric,
  compare_revenue numeric,
  compare_ctr numeric,
  compare_cpc numeric,
  compare_connect_rate numeric,
  compare_cpl numeric,
  compare_cost_per_booking numeric,
  compare_cost_per_sale numeric,
  compare_roas numeric,
  opt_in_rate numeric,
  booking_rate numeric,
  close_rate numeric,
  compare_opt_in_rate numeric,
  compare_booking_rate numeric,
  compare_close_rate numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  scope uuid[];
  has_compare boolean := p_compare_from IS NOT NULL OR p_compare_to IS NOT NULL;
BEGIN
  PERFORM private.assert_date_range(p_from, p_to, 'The period');
  IF has_compare THEN
    PERFORM private.assert_date_range(p_compare_from, p_compare_to, 'The comparison period');
  END IF;
  scope := private.performance_scope(p_client_ids, p_client_partner_ids, p_niche_ids, p_active_only);

  RETURN QUERY
  SELECT
    s.id,
    (p_to - p_from + 1)::int,
    CASE WHEN has_compare THEN (p_compare_to - p_compare_from + 1)::int END,
    coalesce(cur.report_count, 0), coalesce(cur.covered_days, 0),
    cur.covered_from, cur.covered_to,
    cur.spend, cur.impressions, cur.clicks, cur.page_views, cur.leads, cur.booked_calls,
    cur.sales, cur.revenue,
    cur.ctr, cur.cpc, cur.connect_rate, cur.cpl, cur.cost_per_booking, cur.cost_per_sale, cur.roas,
    CASE WHEN has_compare THEN coalesce(cmp.report_count, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.covered_days, 0) END,
    cmp.covered_from, cmp.covered_to,
    cmp.spend, cmp.impressions, cmp.clicks, cmp.page_views, cmp.leads, cmp.booked_calls,
    cmp.sales, cmp.revenue,
    cmp.ctr, cmp.cpc, cmp.connect_rate, cmp.cpl, cmp.cost_per_booking, cmp.cost_per_sale, cmp.roas,
    cur.opt_in_rate, cur.booking_rate, cur.close_rate,
    cmp.opt_in_rate, cmp.booking_rate, cmp.close_rate
  FROM unnest(scope) AS s(id)
  LEFT JOIN private.performance_totals(p_from, p_to, scope, true) cur ON cur.client_id = s.id
  LEFT JOIN private.performance_totals(
    CASE WHEN has_compare THEN p_compare_from END,
    CASE WHEN has_compare THEN p_compare_to END,
    scope, true
  ) cmp ON has_compare AND cmp.client_id = s.id
  ORDER BY cur.spend DESC NULLS LAST, s.id;
END;
$$;

CREATE FUNCTION public.performance_series(
  p_from date,
  p_to date,
  p_client_ids uuid[] DEFAULT NULL,
  p_client_partner_ids uuid[] DEFAULT NULL,
  p_niche_ids uuid[] DEFAULT NULL,
  p_active_only boolean DEFAULT false,
  p_by_client boolean DEFAULT false
)
RETURNS TABLE (
  day date,
  client_id uuid,
  clients_with_data integer,
  spend numeric,
  impressions numeric,
  clicks numeric,
  page_views numeric,
  leads numeric,
  booked_calls numeric,
  sales numeric,
  revenue numeric,
  ctr numeric,
  cpc numeric,
  connect_rate numeric,
  cpl numeric,
  cost_per_booking numeric,
  cost_per_sale numeric,
  roas numeric,
  opt_in_rate numeric,
  booking_rate numeric,
  close_rate numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  scope uuid[];
BEGIN
  PERFORM private.assert_date_range(p_from, p_to, 'The period');
  scope := private.performance_scope(p_client_ids, p_client_partner_ids, p_niche_ids, p_active_only);

  RETURN QUERY
  WITH owners AS (
    SELECT o.client_id, o.day, o.share, r.spend, r.impressions, r.clicks, r.page_views,
      r.leads, r.booked_calls, r.sales, r.revenue
    FROM private.report_day_owners(p_from, p_to, scope) o
    JOIN public.performance_reports r ON r.id = o.report_id
  ),
  daily AS (
    SELECT o.day,
      CASE WHEN p_by_client THEN o.client_id END AS client_key,
      count(DISTINCT o.client_id)::int AS clients_with_data,
      sum(o.spend * o.share) AS spend,
      sum(o.impressions * o.share) AS impressions,
      sum(o.clicks * o.share) AS clicks,
      sum(o.page_views * o.share) AS page_views,
      sum(o.leads * o.share) AS leads,
      sum(o.booked_calls * o.share) AS booked_calls,
      sum(o.sales * o.share) AS sales,
      sum(o.revenue * o.share) AS revenue,
      sum(o.clicks * o.share) FILTER (WHERE o.page_views IS NOT NULL) AS clicks_with_page_views,
      sum(o.spend * o.share) FILTER (WHERE o.sales IS NOT NULL) AS spend_with_sales,
      sum(o.spend * o.share) FILTER (WHERE o.revenue IS NOT NULL) AS spend_with_revenue,
      sum(o.leads * o.share) FILTER (WHERE o.page_views IS NOT NULL) AS leads_with_page_views,
      sum(o.booked_calls * o.share) FILTER (WHERE o.sales IS NOT NULL) AS booked_calls_with_sales
    FROM owners o
    GROUP BY 1, 2
  ),
  grid AS (
    SELECT d.day::date AS day, k.client_key
    FROM generate_series(p_from, p_to, interval '1 day') AS d(day)
    CROSS JOIN (
      SELECT unnest(scope) AS client_key WHERE p_by_client
      UNION ALL
      SELECT NULL::uuid WHERE NOT p_by_client
    ) k
  )
  SELECT
    g.day,
    g.client_key,
    coalesce(x.clients_with_data, 0),
    round(x.spend, 2),
    round(x.impressions, 2),
    round(x.clicks, 2),
    round(x.page_views, 2),
    round(x.leads, 2),
    round(x.booked_calls, 2),
    round(x.sales, 2),
    round(x.revenue, 2),
    private.safe_ratio(x.clicks, x.impressions, 100),
    private.safe_ratio(x.spend, x.clicks),
    private.safe_ratio(x.page_views, x.clicks_with_page_views, 100),
    private.safe_ratio(x.spend, x.leads),
    private.safe_ratio(x.spend, x.booked_calls),
    private.safe_ratio(x.spend_with_sales, x.sales),
    private.safe_ratio(x.revenue, x.spend_with_revenue),
    private.safe_ratio(x.leads_with_page_views, x.page_views, 100),
    private.safe_ratio(x.booked_calls, x.leads, 100),
    private.safe_ratio(x.sales, x.booked_calls_with_sales, 100)
  FROM grid g
  LEFT JOIN daily x ON x.day = g.day AND x.client_key IS NOT DISTINCT FROM g.client_key
  ORDER BY g.client_key NULLS FIRST, g.day;
END;
$$;

REVOKE ALL ON FUNCTION
  public.performance_summary(date, date, date, date, uuid[], uuid[], uuid[], boolean),
  public.performance_by_client(date, date, date, date, uuid[], uuid[], uuid[], boolean),
  public.performance_series(date, date, uuid[], uuid[], uuid[], boolean, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.performance_summary(date, date, date, date, uuid[], uuid[], uuid[], boolean),
  public.performance_by_client(date, date, date, date, uuid[], uuid[], uuid[], boolean),
  public.performance_series(date, date, uuid[], uuid[], uuid[], boolean, boolean)
  TO authenticated, service_role;

COMMIT;

-- PostgREST caches function signatures; Supabase reloads it on DDL, but if a
-- call reports an unknown column right after applying: NOTIFY pgrst, 'reload schema';
--
-- Verification (read-only):
-- SELECT id, leads, page_views, opt_in_rate, booking_rate, close_rate FROM public.performance_reports LIMIT 5;
-- SELECT client_id, mtd_connect_rate, mtd_opt_in_rate, mtd_booking_rate, mtd_close_rate FROM public.client_overview;
-- SELECT * FROM public.portfolio_performance_month_to_date;
-- SELECT opt_in_rate, booking_rate, close_rate, compare_opt_in_rate
--   FROM public.performance_summary(date_trunc('month', now())::date, now()::date);
