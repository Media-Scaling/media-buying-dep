-- 0002 — One canonical definition per rule
--
-- Every screen and report reads its client indicators from one view,
-- public.client_overview. Each rule (stage n/7, assets approved of 9, VSL
-- recorded, paused, inactive, ads live, building, stalled, needs attention,
-- risk score, month-to-date metrics) is written once, here.
--
-- Additive and compatible with the published app:
--   * client_progress and client_risk_overview keep their exact columns but
--     become projections of client_overview (dropped in 0004 after deploy);
--   * am_operation_overview keeps its columns and reads client_overview;
--   * client_performance_month_to_date keeps its columns and uses the app
--     calendar (private.business_today) instead of the UTC current_date;
--   * import_clients writes status_id (the catalog) instead of clients.status.
--
-- Rule changes visible to users (documented in docs/DATA_MODEL.md):
--   * paused = phase Paused OR status behavior Paused (was status only in SQL);
--   * stalled = 7+ calendar days without update everywhere (was 14 in SQL);
--   * needs attention = one list of reasons shared by every screen.

BEGIN;

-- ---------------------------------------------------------------------------
-- App calendar and rule constants
-- ---------------------------------------------------------------------------

-- Timezone of the business calendar ("today", month to date, days since
-- update). Timestamps stay timestamptz and are shown in the viewer's local
-- time; only calendar-day rules use this zone. Mirrored by
-- BUSINESS_TIME_ZONE in src/lib/business-calendar.ts.
CREATE OR REPLACE FUNCTION private.app_time_zone()
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT 'America/New_York'::text $$;

CREATE OR REPLACE FUNCTION private.business_today()
RETURNS date
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT (now() AT TIME ZONE private.app_time_zone())::date $$;

CREATE OR REPLACE FUNCTION private.business_date(value timestamptz)
RETURNS date
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT (value AT TIME ZONE private.app_time_zone())::date $$;

-- Days without any update before an active client counts as stalled.
CREATE OR REPLACE FUNCTION private.stall_days()
RETURNS integer
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT 7 $$;

REVOKE ALL ON FUNCTION private.app_time_zone(), private.business_today(),
  private.business_date(timestamptz), private.stall_days() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.app_time_zone(), private.business_today(),
  private.business_date(timestamptz), private.stall_days() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Month to date on the app calendar (same columns as before)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_performance_month_to_date WITH (security_invoker = true) AS
WITH bounds AS (
  SELECT
    date_trunc('month', private.business_today())::date AS current_start,
    private.business_today() AS current_end,
    (date_trunc('month', private.business_today()) - interval '1 month')::date AS previous_start
),
windows AS (
  SELECT 'current'::text AS window_key, current_start AS window_start, current_end AS window_end
  FROM bounds
  UNION ALL
  SELECT 'previous', previous_start,
    least(previous_start + (current_end - current_start), current_start - 1)
  FROM bounds
),
report_days AS (
  SELECT
    r.id AS report_id,
    r.client_id,
    day::date AS day,
    (r.period_end - r.period + 1) AS report_days,
    (
      (r.period_end - r.period + 1)
      - (
        least(r.period_end, (date_trunc('month', day) + interval '1 month - 1 day')::date)
        - greatest(r.period, date_trunc('month', day)::date) + 1
      )
    ) AS days_outside_month,
    r.updated_at,
    r.created_at
  FROM public.performance_reports r
  CROSS JOIN bounds
  CROSS JOIN LATERAL generate_series(
    greatest(r.period, bounds.previous_start),
    least(r.period_end, bounds.current_end),
    interval '1 day'
  ) AS day
  WHERE r.period <= bounds.current_end AND r.period_end >= bounds.previous_start
),
day_owner AS (
  SELECT DISTINCT ON (client_id, day) client_id, day, report_id
  FROM report_days
  ORDER BY client_id, day, report_days ASC, days_outside_month ASC,
    updated_at DESC, created_at DESC, report_id DESC
),
owned AS (
  SELECT o.client_id, w.window_key, o.report_id,
    count(*)::int AS owned_days, min(o.day) AS covered_from, max(o.day) AS covered_to
  FROM day_owner o
  JOIN windows w ON o.day BETWEEN w.window_start AND w.window_end
  GROUP BY o.client_id, w.window_key, o.report_id
),
pieces AS (
  SELECT owned.client_id, owned.window_key, owned.owned_days, owned.covered_from, owned.covered_to,
    owned.owned_days::numeric / (r.period_end - r.period + 1) AS share,
    r.spend, r.impressions, r.clicks, r.leads, r.booked_calls
  FROM owned
  JOIN public.performance_reports r ON r.id = owned.report_id
),
totals AS (
  SELECT client_id, window_key,
    count(*)::int AS report_count,
    min(covered_from) AS covered_from,
    max(covered_to) AS covered_to,
    sum(owned_days)::int AS covered_days,
    sum(spend * share) AS spend,
    sum(impressions * share) AS impressions,
    sum(clicks * share) AS clicks,
    sum(leads * share) AS leads,
    sum(booked_calls * share) AS booked_calls
  FROM pieces
  GROUP BY client_id, window_key
)
SELECT
  c.id AS client_id,
  cw.window_start,
  cw.window_end,
  coalesce(cur.report_count, 0) AS report_count,
  cur.covered_from,
  cur.covered_to,
  coalesce(cur.covered_days, 0) AS covered_days,
  round(cur.spend, 2) AS spend,
  round(cur.impressions) AS impressions,
  round(cur.clicks) AS clicks,
  round(cur.leads, 1) AS leads,
  round(cur.booked_calls, 1) AS booked_calls,
  CASE WHEN cur.impressions > 0 THEN round(cur.clicks * 100 / cur.impressions, 2) END AS ctr,
  CASE WHEN cur.clicks > 0 THEN round(cur.spend / cur.clicks, 2) END AS cpc,
  CASE WHEN cur.leads > 0 THEN round(cur.spend / cur.leads, 2) END AS cpl,
  CASE WHEN cur.booked_calls > 0 THEN round(cur.spend / cur.booked_calls, 2) END AS cost_per_booked_call,
  pw.window_start AS previous_window_start,
  pw.window_end AS previous_window_end,
  coalesce(prev.covered_days, 0) AS previous_covered_days,
  round(prev.spend, 2) AS previous_spend,
  round(prev.leads, 1) AS previous_leads,
  round(prev.booked_calls, 1) AS previous_booked_calls,
  CASE WHEN prev.leads > 0 THEN round(prev.spend / prev.leads, 2) END AS previous_cpl
FROM public.clients c
CROSS JOIN (SELECT * FROM windows WHERE window_key = 'current') cw
CROSS JOIN (SELECT * FROM windows WHERE window_key = 'previous') pw
LEFT JOIN totals cur ON cur.client_id = c.id AND cur.window_key = 'current'
LEFT JOIN totals prev ON prev.client_id = c.id AND prev.window_key = 'previous';

-- ---------------------------------------------------------------------------
-- The canonical read model: one row per client
-- ---------------------------------------------------------------------------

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
    c.client_partner,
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
    m.cost_per_booked_call AS mtd_cost_per_booked_call
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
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
  mtd_cost_per_booked_call
FROM reasons;

COMMENT ON VIEW public.client_overview IS
  'Canonical per-client read model. Every screen and report reads indicators from here; see docs/DATA_MODEL.md.';

-- Portfolio month to date: totals over active clients (not paused, not churned).
CREATE VIEW public.portfolio_performance_month_to_date WITH (security_invoker = true) AS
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
FROM public.client_overview o
WHERE NOT o.is_inactive;

-- ---------------------------------------------------------------------------
-- Manager aggregate per internal owner, from the canonical flags
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.am_operation_overview WITH (security_invoker = true) AS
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
  ) AS client_partners
FROM public.client_overview o
WHERE (SELECT private.is_manager())
GROUP BY o.assigned_am_id;

-- ---------------------------------------------------------------------------
-- Compatibility projections for the published app (dropped in 0004)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_risk_overview WITH (security_invoker = true) AS
SELECT client_id,
  name,
  business,
  status_behavior AS status,
  status_id,
  assigned_am_id,
  offer,
  niche,
  phase,
  stage_number,
  assets_done,
  assets_total,
  assets_sent,
  assets_not_approved,
  next_step,
  missing_from_client,
  onboarding_form,
  last_update,
  days_since_update,
  ad_tests_total,
  ad_tests_live,
  ad_tests_winners,
  mtd_spend AS latest_spend,
  mtd_leads AS latest_leads,
  mtd_booked_calls AS latest_booked_calls,
  mtd_cpl AS latest_cpl,
  mtd_cost_per_booked_call AS latest_cost_per_booked_call,
  mtd_covered_from AS latest_period,
  mtd_covered_to AS latest_period_end,
  is_inactive,
  risk_score,
  client_partner
FROM public.client_overview;

CREATE OR REPLACE VIEW public.client_progress WITH (security_invoker = true) AS
SELECT client_id,
  phase,
  stage_number,
  stage_total,
  assets_done,
  assets_total,
  assets_in_progress,
  assets_sent,
  assets_not_approved,
  last_asset_update,
  client_partner
FROM public.client_overview;

COMMENT ON VIEW public.client_risk_overview IS 'Deprecated: projection of client_overview, dropped in 0004.';
COMMENT ON VIEW public.client_progress IS 'Deprecated: projection of client_overview, dropped in 0004.';

REVOKE ALL ON public.client_overview, public.portfolio_performance_month_to_date FROM anon, authenticated;
GRANT SELECT ON public.client_overview, public.portfolio_performance_month_to_date TO authenticated;
GRANT ALL ON public.client_overview, public.portfolio_performance_month_to_date TO service_role;

-- ---------------------------------------------------------------------------
-- CSV import writes the catalog status (status_id), not clients.status
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
RETURNS TABLE (source_row integer, client_id uuid, client_name text, business text, outcome text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  actor public.profiles%ROWTYPE;
  item jsonb;
  item_index integer := 0;
  row_value integer;
  assigned_value uuid;
  created_id uuid;
  name_value text;
  business_value text;
  status_value uuid;
BEGIN
  IF jsonb_typeof(batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The import payload must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(batch) = 0 OR jsonb_array_length(batch) > 500 THEN
    RAISE EXCEPTION 'An import must contain between 1 and 500 clients.' USING ERRCODE = '22023';
  END IF;
  IF octet_length(batch::text) > 5 * 1024 * 1024 THEN
    RAISE EXCEPTION 'The import payload must be 5 MB or smaller.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active THEN
    RAISE EXCEPTION 'Only active users can import clients.' USING ERRCODE = '42501';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    item_index := item_index + 1;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Import item % must be a JSON object.', item_index USING ERRCODE = '22023';
    END IF;
    IF coalesce(item->>'row_number', '') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Import item % has an invalid row number.', item_index USING ERRCODE = '22023';
    END IF;
    row_value := (item->>'row_number')::integer;
    IF nullif(btrim(item->>'name'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: client name is required.', row_value USING ERRCODE = '23502';
    END IF;
    IF nullif(btrim(item->>'assigned_am_id'), '') IS NULL THEN
      IF NOT actor.is_manager THEN
        RAISE EXCEPTION 'Row %: owner is required.', row_value USING ERRCODE = '23502';
      END IF;
    ELSE
      IF btrim(item->>'assigned_am_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Row %: owner is invalid.', row_value USING ERRCODE = '22023';
      END IF;
      assigned_value := btrim(item->>'assigned_am_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role <> 'tech') THEN
        RAISE EXCEPTION 'Row %: owner is not active.', row_value USING ERRCODE = '23514';
      END IF;
      IF NOT actor.is_manager AND assigned_value <> actor.id THEN
        RAISE EXCEPTION 'You can import clients only into your own portfolio.' USING ERRCODE = '42501';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
        nullif(btrim(item->>'niche'), '')::public.client_niche,
        nullif(btrim(item->>'status'), '')::public.client_status,
        nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
        nullif(btrim(item->>'close_model'), '')::public.close_model,
        nullif(btrim(item->>'phase'), '')::public.client_phase,
        nullif(btrim(item->>'ticket'), '')::numeric,
        nullif(btrim(item->>'monthly_ad_budget'), '')::numeric;
    EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
      RAISE EXCEPTION 'Row %: invalid value (%).', row_value, SQLERRM USING ERRCODE = '22023';
    END;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(batch) AS e(item) GROUP BY (e.item->>'row_number')::integer HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'The import payload contains repeated row numbers.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(batch) AS e(item)
    GROUP BY lower(btrim(e.item->>'name')), lower(btrim(coalesce(e.item->>'business', '')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload repeats the same client and business.' USING ERRCODE = '23505';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch) ORDER BY (value->>'row_number')::integer
  LOOP
    row_value := (item->>'row_number')::integer;
    name_value := btrim(item->>'name');
    business_value := nullif(btrim(item->>'business'), '');
    created_id := NULL;
    -- The CSV carries a status behavior; it maps to that behavior's default catalog status.
    SELECT s.id INTO status_value FROM public.client_statuses s
    WHERE s.is_default
      AND s.behavior = coalesce(nullif(btrim(item->>'status'), '')::public.client_status, 'Onboarding');
    IF status_value IS NULL THEN
      RAISE EXCEPTION 'Row %: no default catalog status for this status.', row_value USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.clients (
      name, business, assigned_am_id, client_partner, offer, niche, status_id, onboarding_form, ticket,
      close_model, monthly_ad_budget, crm, website_platform, ad_account_id, phase,
      missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner'), ''),
      nullif(btrim(item->>'offer'), '')::public.client_offer,
      nullif(btrim(item->>'niche'), '')::public.client_niche,
      status_value,
      nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
      nullif(btrim(item->>'ticket'), '')::numeric,
      nullif(btrim(item->>'close_model'), '')::public.close_model,
      nullif(btrim(item->>'monthly_ad_budget'), '')::numeric,
      nullif(btrim(item->>'crm'), ''),
      nullif(btrim(item->>'website_platform'), ''),
      nullif(btrim(item->>'ad_account_id'), ''),
      coalesce(nullif(btrim(item->>'phase'), '')::public.client_phase, 'Onboarding'),
      nullif(btrim(item->>'missing_from_client'), ''),
      nullif(btrim(item->>'next_step'), ''),
      nullif(btrim(item->>'links'), ''),
      nullif(btrim(item->>'notes'), '')
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO created_id;
    source_row := row_value;
    client_id := created_id;
    client_name := name_value;
    business := business_value;
    outcome := CASE WHEN created_id IS NULL THEN 'skipped_duplicate' ELSE 'created' END;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.import_clients(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO authenticated, service_role;

COMMIT;

-- Verification (read-only):
-- SELECT client_id, status_behavior, phase, pipeline_column, stage_number, assets_done,
--        ads_live, is_stalled, attention_reasons, risk_score FROM public.client_overview;
-- SELECT * FROM public.portfolio_performance_month_to_date;
