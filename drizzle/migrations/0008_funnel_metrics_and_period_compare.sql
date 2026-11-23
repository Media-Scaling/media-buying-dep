-- 0008 — Funnel metrics, period comparison, daily series, pipeline history
--
-- 1. Funnel metrics on reports. performance_reports and
--    performance_report_campaigns gain page_views, sales and revenue (nullable,
--    >= 0) and three generated ratios, written like ctr / cpl:
--      connect_rate  = page_views x 100 / clicks   (percent, like ctr)
--      cost_per_sale = spend / sales
--      roas          = revenue / spend              (ratio, 3.25 = 3.25x)
--    2 decimals, NULL when the denominator is 0 or a value is missing.
--
-- 2. One day-ownership rule, one aggregation. private.report_day_owners() is
--    the rule client_performance_month_to_date always used (each day counts
--    once; shortest report wins, then fewer days outside that day's month,
--    then the most recently saved), now as a reusable function.
--    private.performance_totals() sums any date range with it (pro-rata by
--    owned day) and computes every blended ratio. The month-to-date view, the
--    portfolio view and the new RPCs all read these two functions.
--
-- 3. RPCs (SECURITY INVOKER: RLS decides which clients and reports count):
--      performance_summary(...)     one row: current + comparison period
--      performance_by_client(...)   one row per client in scope
--      performance_series(...)      one row per day (optionally per client)
--      pipeline_series(...)         pipeline counts per day
--
-- 4. Pipeline history. public.client_daily_snapshots keeps one row per client
--    per business day on which its state changed (phase, status, VSL, CP,
--    niche, deletion). Statement triggers on clients, client_assets and
--    client_statuses upsert today's row from client_overview, so no cron is
--    needed; a day without a row carries the latest earlier state forward.
--    A one-time backfill rebuilds 2026-11-20 .. yesterday from
--    activity_events (complete since 0003) and captures today.
--
-- Additive: existing columns keep name and type (views only gain columns at
-- the end). Idempotent where practical.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Funnel metrics
-- ---------------------------------------------------------------------------

ALTER TABLE public.performance_reports
  ADD COLUMN IF NOT EXISTS page_views bigint CHECK (page_views IS NULL OR page_views >= 0),
  ADD COLUMN IF NOT EXISTS sales integer CHECK (sales IS NULL OR sales >= 0),
  ADD COLUMN IF NOT EXISTS revenue numeric(14, 2) CHECK (revenue IS NULL OR revenue >= 0);

ALTER TABLE public.performance_reports
  ADD COLUMN IF NOT EXISTS connect_rate numeric GENERATED ALWAYS AS (
    CASE WHEN clicks > 0 THEN round(page_views::numeric * 100 / clicks, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS cost_per_sale numeric GENERATED ALWAYS AS (
    CASE WHEN sales > 0 THEN round(spend / sales, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS roas numeric GENERATED ALWAYS AS (
    CASE WHEN spend > 0 THEN round(revenue / spend, 2) END
  ) STORED;

ALTER TABLE public.performance_report_campaigns
  ADD COLUMN IF NOT EXISTS page_views bigint CHECK (page_views IS NULL OR page_views >= 0),
  ADD COLUMN IF NOT EXISTS sales integer CHECK (sales IS NULL OR sales >= 0),
  ADD COLUMN IF NOT EXISTS revenue numeric(14, 2) CHECK (revenue IS NULL OR revenue >= 0);

ALTER TABLE public.performance_report_campaigns
  ADD COLUMN IF NOT EXISTS connect_rate numeric GENERATED ALWAYS AS (
    CASE WHEN clicks > 0 THEN round(page_views::numeric * 100 / clicks, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS cost_per_sale numeric GENERATED ALWAYS AS (
    CASE WHEN sales > 0 THEN round(spend / sales, 2) END
  ) STORED,
  ADD COLUMN IF NOT EXISTS roas numeric GENERATED ALWAYS AS (
    CASE WHEN spend > 0 THEN round(revenue / spend, 2) END
  ) STORED;

COMMENT ON COLUMN public.performance_reports.page_views IS 'Landing page views (manual for now; Meta import later).';
COMMENT ON COLUMN public.performance_reports.booked_calls IS 'Bookings.';
COMMENT ON COLUMN public.performance_reports.connect_rate IS 'Calculated: page_views / clicks x 100 (percent).';
COMMENT ON COLUMN public.performance_reports.cost_per_sale IS 'Calculated: spend / sales.';
COMMENT ON COLUMN public.performance_reports.roas IS 'Calculated: revenue / spend (ratio).';

-- ---------------------------------------------------------------------------
-- 2. Shared helpers
-- ---------------------------------------------------------------------------

-- num x factor / den rounded to 2 decimals; NULL when den is not positive.
CREATE OR REPLACE FUNCTION private.safe_ratio(num numeric, den numeric, factor numeric DEFAULT 1)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT CASE WHEN den > 0 THEN round(num * factor / den, 2) END $$;

-- Which report owns each (client, day) in p_from..p_to. Each day counts once:
-- 1. the report with the shortest period; 2. on a tie, the one with fewer days
-- outside that day's calendar month; 3. the most recently saved. share is the
-- fraction of the owning report's totals that belongs to one day (1 / its days).
-- SECURITY INVOKER: only reports the caller can read take part.
CREATE OR REPLACE FUNCTION private.report_day_owners(
  p_from date,
  p_to date,
  p_client_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (client_id uuid, day date, report_id uuid, share numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT DISTINCT ON (r.client_id, d.day)
    r.client_id,
    d.day::date,
    r.id,
    1::numeric / (r.period_end - r.period + 1)
  FROM public.performance_reports r
  CROSS JOIN LATERAL generate_series(
    greatest(r.period, p_from),
    least(r.period_end, p_to),
    interval '1 day'
  ) AS d(day)
  WHERE r.period <= p_to
    AND r.period_end >= p_from
    AND (p_client_ids IS NULL OR r.client_id = ANY (p_client_ids))
  ORDER BY r.client_id, d.day,
    (r.period_end - r.period + 1) ASC,
    (r.period_end - r.period + 1) - (
      least(r.period_end, (date_trunc('month', d.day) + interval '1 month - 1 day')::date)
      - greatest(r.period, date_trunc('month', d.day)::date) + 1
    ) ASC,
    r.updated_at DESC, r.created_at DESC, r.id DESC
$$;

-- Totals and blended ratios for p_from..p_to over the given clients (NULL =
-- every readable client). One row per client with data when p_by_client,
-- otherwise one row for all of them (no row at all when nothing is reported).
-- A report counts pro-rata: (days it owns in the range) / (its days).
-- Sums are NULL when no counted report filled that field. connect_rate,
-- cost_per_sale and roas only use reports that filled their numerator, so a
-- report without page views does not dilute the connect rate.
CREATE OR REPLACE FUNCTION private.performance_totals(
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
  roas numeric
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
      sum(p.spend * p.share) FILTER (WHERE p.revenue IS NOT NULL) AS spend_with_revenue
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
    private.safe_ratio(s.revenue, s.spend_with_revenue)
  FROM sums s
  JOIN day_counts d ON d.client_key IS NOT DISTINCT FROM s.client_key
$$;

-- Readable clients matching the filters. NULL or empty filter = no filter.
-- p_active_only keeps clients that are not paused or churned today.
CREATE OR REPLACE FUNCTION private.performance_scope(
  p_client_ids uuid[],
  p_client_partner_ids uuid[],
  p_niche_ids uuid[],
  p_active_only boolean
)
RETURNS uuid[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(array_agg(c.id ORDER BY c.id), ARRAY[]::uuid[])
  FROM public.clients c
  WHERE (coalesce(cardinality(p_client_ids), 0) = 0 OR c.id = ANY (p_client_ids))
    AND (coalesce(cardinality(p_client_partner_ids), 0) = 0
      OR c.client_partner_id = ANY (p_client_partner_ids))
    AND (coalesce(cardinality(p_niche_ids), 0) = 0 OR c.niche_id = ANY (p_niche_ids))
    AND (NOT coalesce(p_active_only, false)
      OR c.id IN (SELECT o.client_id FROM public.client_overview o WHERE NOT o.is_inactive))
$$;

-- Rejects missing, inverted or over-long ranges (max 731 days).
CREATE OR REPLACE FUNCTION private.assert_date_range(p_from date, p_to date, p_label text)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL THEN
    RAISE EXCEPTION '% needs a start and an end date.', p_label USING ERRCODE = '22023';
  END IF;
  IF p_to < p_from THEN
    RAISE EXCEPTION '% ends before it starts.', p_label USING ERRCODE = '22023';
  END IF;
  IF p_to - p_from + 1 > 731 THEN
    RAISE EXCEPTION '% is longer than 731 days.', p_label USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.safe_ratio(numeric, numeric, numeric),
  private.report_day_owners(date, date, uuid[]),
  private.performance_totals(date, date, uuid[], boolean),
  private.performance_scope(uuid[], uuid[], uuid[], boolean),
  private.assert_date_range(date, date, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.safe_ratio(numeric, numeric, numeric),
  private.report_day_owners(date, date, uuid[]),
  private.performance_totals(date, date, uuid[], boolean),
  private.performance_scope(uuid[], uuid[], uuid[], boolean),
  private.assert_date_range(date, date, text)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Month to date (existing columns unchanged; new ones appended)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_performance_month_to_date WITH (security_invoker = true) AS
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
  prev.roas AS previous_roas
FROM public.clients c
CROSS JOIN windows w
LEFT JOIN cur ON cur.client_id = c.id
LEFT JOIN prev ON prev.client_id = c.id;

-- client_overview: the 0007 definition plus mtd funnel columns at the end.
CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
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
    m.roas AS mtd_roas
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
  mtd_roas
FROM reasons;

COMMENT ON VIEW public.client_overview IS
  'Canonical per-client read model. Every screen and report reads indicators from here; see docs/DATA_MODEL.md.';

-- Portfolio month to date: existing columns unchanged, funnel columns appended
-- (computed from the reports of the same active clients, not from rounded
-- per-client values).
CREATE OR REPLACE VIEW public.portfolio_performance_month_to_date WITH (security_invoker = true) AS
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
  t.roas
FROM base
LEFT JOIN LATERAL private.performance_totals(
  base.window_start, base.window_end, ARRAY(SELECT a.client_id FROM active a), false
) t ON true;

-- ---------------------------------------------------------------------------
-- 4. Period RPCs
-- ---------------------------------------------------------------------------

-- One row: totals for p_from..p_to and, when given, p_compare_from..p_compare_to.
-- Comparison columns are NULL when there is no comparison period.
CREATE OR REPLACE FUNCTION public.performance_summary(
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
  compare_roas numeric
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
    cmp.ctr, cmp.cpc, cmp.connect_rate, cmp.cpl, cmp.cost_per_booking, cmp.cost_per_sale, cmp.roas
  FROM (SELECT 1) AS one
  LEFT JOIN private.performance_totals(p_from, p_to, scope, false) cur ON true
  LEFT JOIN private.performance_totals(
    CASE WHEN has_compare THEN p_compare_from END,
    CASE WHEN has_compare THEN p_compare_to END,
    scope, false
  ) cmp ON has_compare;
END;
$$;

-- One row per client in scope (clients without reports included, with zeros
-- in the counts and NULL metrics), ordered by spend.
CREATE OR REPLACE FUNCTION public.performance_by_client(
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
  compare_roas numeric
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
    cmp.ctr, cmp.cpc, cmp.connect_rate, cmp.cpl, cmp.cost_per_booking, cmp.cost_per_sale, cmp.roas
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

-- One row per day of p_from..p_to (every day present, NULL metrics when no
-- report covers it). A report is spread evenly over its days: each day it owns
-- gets (its totals) / (its days). With p_by_client, one row per client in
-- scope per day; otherwise client_id is NULL and rows sum every client.
CREATE OR REPLACE FUNCTION public.performance_series(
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
  roas numeric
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
      sum(o.spend * o.share) FILTER (WHERE o.revenue IS NOT NULL) AS spend_with_revenue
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
    private.safe_ratio(x.revenue, x.spend_with_revenue)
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

-- ---------------------------------------------------------------------------
-- 5. Pipeline history: client_daily_snapshots
-- ---------------------------------------------------------------------------

-- State of a client at the end of a business day. A row exists only for days
-- on which something changed; the state of a day without a row is the latest
-- earlier row. No foreign key: history survives a deleted client, whose last
-- row has is_deleted = true.
CREATE TABLE IF NOT EXISTS public.client_daily_snapshots (
  day date NOT NULL,
  client_id uuid NOT NULL,
  phase public.client_phase,
  status_id uuid,
  status_behavior public.client_status,
  client_partner_id uuid,
  niche_id uuid,
  is_deleted boolean NOT NULL DEFAULT false,
  in_pipeline boolean NOT NULL DEFAULT false,
  pipeline_column public.client_phase,
  is_paused boolean NOT NULL DEFAULT false,
  is_churned boolean NOT NULL DEFAULT false,
  ads_live boolean NOT NULL DEFAULT false,
  is_building boolean NOT NULL DEFAULT false,
  vsl_recorded boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'trigger' CHECK (source IN ('trigger', 'capture', 'backfill')),
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, day)
);

CREATE INDEX IF NOT EXISTS idx_client_daily_snapshots_day ON public.client_daily_snapshots (day);

COMMENT ON TABLE public.client_daily_snapshots IS
  'End-of-business-day client state, one row per client per day on which it changed. Written only by triggers and private.capture_client_snapshots(); read with pipeline_series().';

ALTER TABLE public.client_daily_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_daily_snapshots FROM anon, authenticated;
GRANT SELECT ON public.client_daily_snapshots TO authenticated;
GRANT ALL ON public.client_daily_snapshots TO service_role;

DROP POLICY IF EXISTS client_daily_snapshots_select ON public.client_daily_snapshots;
CREATE POLICY client_daily_snapshots_select ON public.client_daily_snapshots
  FOR SELECT TO authenticated
  USING (
    (SELECT private.can_read_all())
    OR client_id IN (SELECT private.accessible_client_ids())
  );

-- Upserts today's row for the given clients (NULL = every client) from
-- client_overview, the single definition of every flag.
CREATE OR REPLACE FUNCTION private.capture_client_snapshots(
  p_client_ids uuid[] DEFAULT NULL,
  p_source text DEFAULT 'capture'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected integer;
BEGIN
  IF p_client_ids IS NOT NULL AND cardinality(p_client_ids) = 0 THEN
    RETURN 0;
  END IF;
  INSERT INTO public.client_daily_snapshots AS s (
    day, client_id, phase, status_id, status_behavior, client_partner_id, niche_id,
    is_deleted, in_pipeline, pipeline_column, is_paused, is_churned, ads_live, is_building,
    vsl_recorded, source, captured_at
  )
  SELECT private.business_today(), o.client_id, o.phase, o.status_id, o.status_behavior,
    o.client_partner_id, o.niche_id,
    false, o.in_pipeline, o.pipeline_column, o.is_paused, o.is_churned, o.ads_live, o.is_building,
    o.vsl_recorded, p_source, now()
  FROM public.client_overview o
  WHERE p_client_ids IS NULL OR o.client_id = ANY (p_client_ids)
  ON CONFLICT (client_id, day) DO UPDATE SET
    phase = EXCLUDED.phase,
    status_id = EXCLUDED.status_id,
    status_behavior = EXCLUDED.status_behavior,
    client_partner_id = EXCLUDED.client_partner_id,
    niche_id = EXCLUDED.niche_id,
    is_deleted = false,
    in_pipeline = EXCLUDED.in_pipeline,
    pipeline_column = EXCLUDED.pipeline_column,
    is_paused = EXCLUDED.is_paused,
    is_churned = EXCLUDED.is_churned,
    ads_live = EXCLUDED.ads_live,
    is_building = EXCLUDED.is_building,
    vsl_recorded = EXCLUDED.vsl_recorded,
    source = EXCLUDED.source,
    captured_at = EXCLUDED.captured_at;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;

-- Trigger bodies. A snapshot failure must never block a client save, so
-- errors become warnings.
CREATE OR REPLACE FUNCTION private.snapshot_clients_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM private.capture_client_snapshots(ARRAY(SELECT DISTINCT n.id FROM new_rows n), 'trigger');
  EXCEPTION WHEN others THEN
    RAISE WARNING 'client snapshot skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.snapshot_clients_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    INSERT INTO public.client_daily_snapshots AS s (
      day, client_id, phase, status_id, client_partner_id, niche_id, is_deleted, source, captured_at
    )
    SELECT private.business_today(), o.id, o.phase, o.status_id, o.client_partner_id, o.niche_id,
      true, 'trigger', now()
    FROM old_rows o
    ON CONFLICT (client_id, day) DO UPDATE SET
      is_deleted = true, in_pipeline = false, pipeline_column = NULL, is_paused = false,
      is_churned = false, ads_live = false, is_building = false, vsl_recorded = false,
      source = 'trigger', captured_at = now();
  EXCEPTION WHEN others THEN
    RAISE WARNING 'client snapshot skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.snapshot_assets_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM private.capture_client_snapshots(
      ARRAY(SELECT DISTINCT n.client_id FROM new_rows n WHERE n.asset = 'vsl_recorded'),
      'trigger'
    );
  EXCEPTION WHEN others THEN
    RAISE WARNING 'client snapshot skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.snapshot_statuses_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM private.capture_client_snapshots(
      ARRAY(SELECT c.id FROM public.clients c WHERE c.status_id IN (SELECT n.id FROM new_rows n)),
      'trigger'
    );
  EXCEPTION WHEN others THEN
    RAISE WARNING 'client snapshot skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_95_snapshot_clients_insert ON public.clients;
CREATE TRIGGER trg_95_snapshot_clients_insert
AFTER INSERT ON public.clients
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.snapshot_clients_changed();

DROP TRIGGER IF EXISTS trg_95_snapshot_clients_update ON public.clients;
CREATE TRIGGER trg_95_snapshot_clients_update
AFTER UPDATE ON public.clients
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.snapshot_clients_changed();

DROP TRIGGER IF EXISTS trg_95_snapshot_clients_delete ON public.clients;
CREATE TRIGGER trg_95_snapshot_clients_delete
AFTER DELETE ON public.clients
REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.snapshot_clients_deleted();

DROP TRIGGER IF EXISTS trg_95_snapshot_assets_update ON public.client_assets;
CREATE TRIGGER trg_95_snapshot_assets_update
AFTER UPDATE ON public.client_assets
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.snapshot_assets_changed();

DROP TRIGGER IF EXISTS trg_95_snapshot_statuses_update ON public.client_statuses;
CREATE TRIGGER trg_95_snapshot_statuses_update
AFTER UPDATE ON public.client_statuses
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.snapshot_statuses_changed();

-- Optional safety net for a scheduler (pg_cron): re-captures every client.
-- Not required; the triggers keep the table current.
CREATE OR REPLACE FUNCTION public.capture_client_daily_snapshots()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT private.capture_client_snapshots(NULL, 'capture') $$;

REVOKE ALL ON FUNCTION private.capture_client_snapshots(uuid[], text),
  private.snapshot_clients_changed(), private.snapshot_clients_deleted(),
  private.snapshot_assets_changed(), private.snapshot_statuses_changed(),
  public.capture_client_daily_snapshots()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_client_daily_snapshots() TO service_role;

-- Pipeline counts per day of p_from..p_to, from the latest snapshot on or
-- before each day. Filters use the client's CP / niche as of that day.
-- has_data is false (and counts NULL) before the first snapshot and after
-- business today.
CREATE OR REPLACE FUNCTION public.pipeline_series(
  p_from date,
  p_to date,
  p_client_ids uuid[] DEFAULT NULL,
  p_client_partner_ids uuid[] DEFAULT NULL,
  p_niche_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  day date,
  has_data boolean,
  clients integer,
  in_pipeline integer,
  building integer,
  onboarding integer,
  ads_live integer,
  paused integer,
  churned integer,
  vsl_recorded integer,
  stage_counts jsonb
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  first_day date;
  today date := private.business_today();
BEGIN
  PERFORM private.assert_date_range(p_from, p_to, 'The period');
  SELECT min(s.day) INTO first_day FROM public.client_daily_snapshots s;

  RETURN QUERY
  WITH days AS (
    SELECT d.day::date AS day
    FROM generate_series(p_from, p_to, interval '1 day') AS d(day)
  ),
  latest AS (
    SELECT DISTINCT ON (d.day, s.client_id) d.day AS on_day, s.*
    FROM days d
    JOIN public.client_daily_snapshots s ON s.day <= d.day
    WHERE coalesce(cardinality(p_client_ids), 0) = 0 OR s.client_id = ANY (p_client_ids)
    ORDER BY d.day, s.client_id, s.day DESC
  ),
  live AS (
    SELECT l.* FROM latest l
    WHERE NOT l.is_deleted
      AND (coalesce(cardinality(p_client_partner_ids), 0) = 0
        OR l.client_partner_id = ANY (p_client_partner_ids))
      AND (coalesce(cardinality(p_niche_ids), 0) = 0 OR l.niche_id = ANY (p_niche_ids))
  ),
  counts AS (
    SELECT l.on_day,
      count(*)::int AS clients,
      count(*) FILTER (WHERE l.in_pipeline)::int AS in_pipeline,
      count(*) FILTER (WHERE l.in_pipeline AND l.is_building)::int AS building,
      count(*) FILTER (WHERE l.in_pipeline AND l.pipeline_column = 'Onboarding')::int AS onboarding,
      count(*) FILTER (WHERE l.in_pipeline AND l.ads_live)::int AS ads_live,
      count(*) FILTER (WHERE l.in_pipeline AND l.is_paused)::int AS paused,
      count(*) FILTER (WHERE l.is_churned)::int AS churned,
      count(*) FILTER (WHERE l.in_pipeline AND l.vsl_recorded)::int AS vsl_recorded
    FROM live l
    GROUP BY l.on_day
  ),
  stages AS (
    SELECT x.on_day, jsonb_object_agg(x.pipeline_column, x.n) AS stage_counts
    FROM (
      SELECT l.on_day, l.pipeline_column, count(*)::int AS n
      FROM live l
      WHERE l.in_pipeline AND l.pipeline_column IS NOT NULL
      GROUP BY l.on_day, l.pipeline_column
    ) x
    GROUP BY x.on_day
  )
  SELECT
    d.day,
    (first_day IS NOT NULL AND d.day >= first_day AND d.day <= today) AS has_data,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.clients, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.in_pipeline, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.building, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.onboarding, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.ads_live, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.paused, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.churned, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(c.vsl_recorded, 0) END,
    CASE WHEN first_day IS NOT NULL AND d.day >= first_day AND d.day <= today
      THEN coalesce(st.stage_counts, '{}'::jsonb) END
  FROM days d
  LEFT JOIN counts c ON c.on_day = d.day
  LEFT JOIN stages st ON st.on_day = d.day
  ORDER BY d.day;
END;
$$;

REVOKE ALL ON FUNCTION public.pipeline_series(date, date, uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pipeline_series(date, date, uuid[], uuid[], uuid[])
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. One-time backfill (only when the table is empty)
-- ---------------------------------------------------------------------------
-- History is complete from migration 0003 (applied 2026-11-21 03:54 UTC =
-- 2026-11-20 22:54 New York), so the end-of-day state of every business day
-- from 2026-11-20 on can be rebuilt: start from the current value and undo the
-- first change logged after that day (its "from"). Phase and status come from
-- client.updated, the VSL asset from asset.updated, CP and niche ids from
-- client.updated (logged since 0007). The flags below mirror client_overview
-- (section 2 of docs/DATA_MODEL.md) because past states are not in the view;
-- today's row comes from client_overview itself.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.client_daily_snapshots) THEN
    RETURN;
  END IF;

  INSERT INTO public.client_daily_snapshots (
    day, client_id, phase, status_id, status_behavior, client_partner_id, niche_id,
    is_deleted, in_pipeline, pipeline_column, is_paused, is_churned, ads_live, is_building,
    vsl_recorded, source, captured_at
  )
  WITH days AS (
    SELECT c.id AS client_id, d.day::date AS day
    FROM public.clients c
    CROSS JOIN LATERAL generate_series(
      greatest(DATE '2026-11-20', private.business_date(c.created_at)),
      private.business_today() - 1,
      interval '1 day'
    ) AS d(day)
  ),
  state AS (
    SELECT d.day, c.id AS client_id,
      CASE WHEN ph.payload IS NULL THEN c.phase
        ELSE (ph.payload #>> '{changes,phase,from}')::public.client_phase END AS phase,
      CASE WHEN st.payload IS NULL THEN c.status_id
        ELSE (st.payload #>> '{changes,status_id,from}')::uuid END AS status_id,
      CASE WHEN cp.payload IS NULL THEN c.client_partner_id
        ELSE (cp.payload #>> '{changes,client_partner_id,from}')::uuid END AS client_partner_id,
      CASE WHEN ni.payload IS NULL THEN c.niche_id
        ELSE (ni.payload #>> '{changes,niche_id,from}')::uuid END AS niche_id,
      CASE WHEN vs.payload IS NULL THEN coalesce(va.status = 'Approved', false)
        ELSE coalesce(vs.payload #>> '{changes,status,from}' = 'Approved', false) END AS vsl_recorded
    FROM days d
    JOIN public.clients c ON c.id = d.client_id
    LEFT JOIN public.client_assets va ON va.client_id = c.id AND va.asset = 'vsl_recorded'
    LEFT JOIN LATERAL (
      SELECT e.payload FROM public.activity_events e
      WHERE e.client_id = c.id AND e.event_type = 'client.updated'
        AND e.payload -> 'changes' ? 'phase' AND private.business_date(e.created_at) > d.day
      ORDER BY e.created_at, e.id LIMIT 1
    ) ph ON true
    LEFT JOIN LATERAL (
      SELECT e.payload FROM public.activity_events e
      WHERE e.client_id = c.id AND e.event_type = 'client.updated'
        AND e.payload -> 'changes' ? 'status_id' AND private.business_date(e.created_at) > d.day
      ORDER BY e.created_at, e.id LIMIT 1
    ) st ON true
    LEFT JOIN LATERAL (
      SELECT e.payload FROM public.activity_events e
      WHERE e.client_id = c.id AND e.event_type = 'client.updated'
        AND e.payload -> 'changes' ? 'client_partner_id' AND private.business_date(e.created_at) > d.day
      ORDER BY e.created_at, e.id LIMIT 1
    ) cp ON true
    LEFT JOIN LATERAL (
      SELECT e.payload FROM public.activity_events e
      WHERE e.client_id = c.id AND e.event_type = 'client.updated'
        AND e.payload -> 'changes' ? 'niche_id' AND private.business_date(e.created_at) > d.day
      ORDER BY e.created_at, e.id LIMIT 1
    ) ni ON true
    LEFT JOIN LATERAL (
      SELECT e.payload FROM public.activity_events e
      WHERE e.client_id = c.id AND e.event_type = 'asset.updated'
        AND e.payload ->> 'asset' = 'vsl_recorded' AND e.payload -> 'changes' ? 'status'
        AND private.business_date(e.created_at) > d.day
      ORDER BY e.created_at, e.id LIMIT 1
    ) vs ON true
  ),
  flagged AS (
    SELECT s.*, cs.behavior,
      (s.phase = 'Paused' OR cs.behavior = 'Paused') AS is_paused,
      coalesce(cs.behavior = 'Churn', false) AS is_churned,
      CASE WHEN s.phase = 'Paused' THEN NULL
        ELSE array_position(enum_range(NULL::public.client_phase), s.phase) END AS stage_number
    FROM state s
    LEFT JOIN public.client_statuses cs ON cs.id = s.status_id
  )
  SELECT f.day, f.client_id, f.phase, f.status_id, f.behavior, f.client_partner_id, f.niche_id,
    false,
    NOT f.is_churned,
    CASE WHEN f.is_churned THEN NULL WHEN f.is_paused THEN 'Paused'::public.client_phase ELSE f.phase END,
    f.is_paused,
    f.is_churned,
    (NOT (f.is_paused OR f.is_churned) AND coalesce(f.stage_number, 0) >= 5),
    (NOT f.is_churned AND NOT f.is_paused
      AND NOT (NOT (f.is_paused OR f.is_churned) AND coalesce(f.stage_number, 0) >= 5)),
    f.vsl_recorded,
    'backfill',
    now()
  FROM flagged f;

  PERFORM private.capture_client_snapshots(NULL, 'backfill');
END;
$$;

COMMIT;

-- Verification (read-only):
-- SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'performance_reports' AND column_name IN ('page_views','sales','revenue','connect_rate','cost_per_sale','roas');
-- SELECT * FROM public.client_performance_month_to_date;     -- same values as before for old columns
-- SELECT * FROM public.portfolio_performance_month_to_date;
-- SELECT * FROM public.performance_summary(date_trunc('month', now())::date, now()::date);
-- SELECT day, count(*), string_agg(source, ',') FROM public.client_daily_snapshots GROUP BY day ORDER BY day;
-- SELECT * FROM public.pipeline_series(DATE '2026-11-15', DATE '2026-11-30');
