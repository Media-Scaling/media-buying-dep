-- 0015 — Management dashboard (backlog C11) and overlapping reports (backlog C15)
--
-- 1. clients.onboarding_started_at (timestamptz): when the client entered the
--    Onboarding stage. Set by trg_02_onboarding_started_at:
--      - INSERT with phase = Onboarding: now();
--      - UPDATE that moves phase to Onboarding while the column is NULL: now();
--      - the first entry is kept: leaving and re-entering Onboarding does not
--        overwrite it ("new client" means new to the agency, not a restart);
--      - API users (role authenticated) cannot write it; only privileged roles
--        (migrations, service role, SQL editor) can set or correct it by hand.
--    It is a bookkeeping field: it never moves last_update or writes history on
--    its own (the phase change that sets it is already logged).
--    Backfill: the first logged move to Onboarding (client.created with phase
--    Onboarding, client.updated with changes.phase.to = Onboarding); otherwise
--    created_at when the client started in Onboarding (its first daily snapshot,
--    or its current phase when it has none). Clients imported in a later stage
--    stay NULL: they never count as new.
--    client_overview appends onboarding_started_at.
--
-- 2. C15, overlapping reports. Ownership is unchanged (each (client, day) is
--    owned by one report: shortest period, then fewer days outside that day's
--    month, then most recently saved). What changed is the value a report puts
--    on the days it owns. Before, a report always spread its whole total evenly
--    over its days and counted (owned days / its days) of it, so a Nov 1-30
--    report of $3,000 with a Nov 8-14 report of $1,000 inside it summed to
--    $3,300 for November: the week was counted twice (once inside the month's
--    average, once on its own). Now a report puts its *remainder* on the days
--    it owns: its total minus what more specific (strictly shorter) reports
--    already put on the other days of its span, never below zero, spread
--    evenly. November is then $3,000 = the monthly report, with the week's real
--    split. Without nesting nothing changes (remainder = total).
--    Second bug: ownership was per day for every field at once, so a weekly
--    report without sales or revenue erased the monthly report's sales and
--    revenue on its 7 days (and ROAS mixed the two). The rule now applies field
--    by field: a report only takes part in the fields it filled. Coverage and
--    report counts still use the whole-day owner (private.report_day_owners).
--    private.report_day_values() computes the value of every owned day; it is
--    now the single source for private.performance_totals (month-to-date views,
--    performance_summary, performance_by_client, management_dashboard) and
--    performance_series. Both keep their signatures and output columns.
--
-- 3. public.management_dashboard(...): one row with every Overview / Reports
--    headline indicator (clients, results, sales funnel) for a period and an
--    optional comparison period, same arguments as performance_summary.
--
-- Non-destructive: one nullable column, one view column appended, functions
-- replaced in place, one new type, new functions.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. onboarding_started_at
-- ---------------------------------------------------------------------------

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS onboarding_started_at timestamptz;

COMMENT ON COLUMN public.clients.onboarding_started_at IS
  'When the client first entered the Onboarding stage. Set by trigger; kept on re-entry; NULL when unknown (imported past Onboarding). Drives "new clients" on the management dashboard.';

CREATE INDEX IF NOT EXISTS idx_clients_onboarding_started_at
  ON public.clients (onboarding_started_at) WHERE onboarding_started_at IS NOT NULL;

-- Bookkeeping fields never count as a change by themselves (last_update, history).
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update', 'onboarding_started_at']::text[] $$;

CREATE OR REPLACE FUNCTION private.set_onboarding_started_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  privileged boolean := current_user NOT IN ('authenticated', 'anon');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF privileged AND NEW.onboarding_started_at IS NOT NULL THEN
      RETURN NEW;
    END IF;
    NEW.onboarding_started_at := CASE WHEN NEW.phase = 'Onboarding' THEN now() END;
    RETURN NEW;
  END IF;

  IF NOT (privileged AND NEW.onboarding_started_at IS DISTINCT FROM OLD.onboarding_started_at) THEN
    NEW.onboarding_started_at := OLD.onboarding_started_at;
    IF NEW.onboarding_started_at IS NULL
       AND NEW.phase = 'Onboarding'
       AND OLD.phase IS DISTINCT FROM 'Onboarding' THEN
      NEW.onboarding_started_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.set_onboarding_started_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_02_onboarding_started_at ON public.clients;
CREATE TRIGGER trg_02_onboarding_started_at
BEFORE INSERT OR UPDATE ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.set_onboarding_started_at();

-- Backfill (bookkeeping field: no last_update move, no history event).
WITH logged AS (
  SELECT e.client_id, min(e.created_at) AS entered_at
  FROM public.activity_events e
  WHERE e.client_id IS NOT NULL
    AND (
      (e.event_type = 'client.created' AND e.payload->>'phase' = 'Onboarding')
      OR (e.event_type = 'client.updated' AND e.payload->'changes'->'phase'->>'to' = 'Onboarding')
      OR (e.event_type = 'client.phase_changed' AND e.payload->>'to' = 'Onboarding')
    )
  GROUP BY e.client_id
),
first_snapshot AS (
  SELECT DISTINCT ON (s.client_id) s.client_id, s.phase
  FROM public.client_daily_snapshots s
  ORDER BY s.client_id, s.day
),
resolved AS (
  SELECT c.id,
    coalesce(
      l.entered_at,
      CASE WHEN coalesce(fs.phase, c.phase) = 'Onboarding' THEN c.created_at END
    ) AS started_at
  FROM public.clients c
  LEFT JOIN logged l ON l.client_id = c.id
  LEFT JOIN first_snapshot fs ON fs.client_id = c.id
  WHERE c.onboarding_started_at IS NULL
)
UPDATE public.clients c
SET onboarding_started_at = r.started_at
FROM resolved r
WHERE r.id = c.id AND r.started_at IS NOT NULL;

-- client_overview: 0014 definition + onboarding_started_at appended.
CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
WITH active_requirements AS (
  -- Archived requirements are out of every count.
  SELECT cr.client_id, r.stage, r.legacy_asset, cr.status, cr.status_changed_at
  FROM public.client_requirements cr
  JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
),
asset_counts AS (
  SELECT a.client_id,
    count(*)::int AS assets_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS assets_done,
    count(*) FILTER (WHERE a.status = 'In progress')::int AS assets_in_progress,
    count(*) FILTER (WHERE a.status = 'Sent')::int AS assets_sent,
    count(*) FILTER (WHERE a.status = 'Not approved')::int AS assets_not_approved,
    count(*) FILTER (WHERE a.status = 'Not started')::int AS assets_not_started,
    coalesce(bool_or(a.legacy_asset = 'vsl_recorded' AND a.status = 'Approved'), false) AS vsl_recorded,
    max(a.status_changed_at) AS last_asset_update
  FROM active_requirements a
  GROUP BY a.client_id
),
stage_counts AS (
  -- Active requirements of the client's current phase (none for Paused).
  SELECT a.client_id,
    count(*)::int AS stage_requirements_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS stage_requirements_done
  FROM active_requirements a
  JOIN public.clients c ON c.id = a.client_id AND c.phase = a.stage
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
    m.close_rate AS mtd_close_rate,
    c.close_model_id,
    cm.name AS close_model_name,
    c.crm_id,
    cr.name AS crm_name,
    coalesce(sc.stage_requirements_total, 0) AS stage_requirements_total,
    coalesce(sc.stage_requirements_done, 0) AS stage_requirements_done,
    c.onboarding_started_at
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.niches n ON n.id = c.niche_id
  LEFT JOIN public.close_models cm ON cm.id = c.close_model_id
  LEFT JOIN public.crms cr ON cr.id = c.crm_id
  LEFT JOIN asset_counts ac ON ac.client_id = c.id
  LEFT JOIN stage_counts sc ON sc.client_id = c.id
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
  -- Needs attention is disabled since 0013 (backlog C9): no reason is computed.
  -- The previous rules are kept in docs/DATA_MODEL.md for the redesign.
  SELECT flags.*,
    ARRAY[]::text[] AS attention_reasons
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
  false AS needs_attention,
  0 AS risk_score,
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
  mtd_close_rate,
  close_model_id,
  close_model_name,
  crm_id,
  crm_name,
  stage_requirements_total,
  stage_requirements_done,
  onboarding_started_at
FROM reasons;

COMMENT ON COLUMN public.client_overview.onboarding_started_at IS
  'When the client first entered Onboarding (clients.onboarding_started_at).';

-- ---------------------------------------------------------------------------
-- 2. C15: value of each day (field-level most specific report, remainder rule)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'private' AND t.typname = 'report_day_value'
  ) THEN
    -- One owned (client, day) with the value of every field on that day.
    CREATE TYPE private.report_day_value AS (
      client_id uuid,
      day date,
      report_id uuid,
      spend numeric,
      impressions numeric,
      clicks numeric,
      page_views numeric,
      leads numeric,
      booked_calls numeric,
      sales numeric,
      revenue numeric
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'private' AND t.typname = 'report_field_value'
  ) THEN
    -- Working row of report_day_values: the value one report puts on one field
    -- of one (client, day). field: 1 spend, 2 impressions, 3 clicks,
    -- 4 page_views, 5 leads, 6 booked_calls, 7 sales, 8 revenue.
    CREATE TYPE private.report_field_value AS (
      client_id uuid,
      day date,
      field smallint,
      report_id uuid,
      value numeric
    );
  END IF;
END;
$$;

-- (total - used) / free_days, never below 0.
CREATE OR REPLACE FUNCTION private.report_remainder_per_day(total numeric, used numeric, free_days numeric)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE WHEN total IS NULL OR free_days IS NULL OR free_days <= 0 THEN NULL
    ELSE greatest(total - coalesce(used, 0), 0) / free_days END
$$;

-- The value of every (client, day) in p_from..p_to. Rule (C15), applied field
-- by field (spend, impressions, clicks, page views, leads, bookings, sales,
-- revenue); a report takes part in a field only when it filled that field:
--   1. Each (client, day, field) counts once. It belongs to the most specific
--      report that filled the field and covers the day: the shortest period;
--      on a tie, fewer days outside that day's calendar month; then the most
--      recently saved (updated_at, created_at, id).
--   2. A report's value is its remainder: its total minus what more specific
--      (strictly shorter) reports already hold on the other days of its span,
--      never below 0, spread evenly over the days of its span that no shorter
--      report holds. Reports are valued from the shortest period up.
-- Consequences: nested reports never double count (a month that contains a
-- week sums to the month's total); a weekly report without revenue does not
-- erase the month's revenue on its days; a report fully covered by shorter ones
-- adds nothing for that field; same-length reports never reduce each other
-- (they split shared days by the tie-breaks); with no overlap a day gets
-- total / days, as before 0015.
-- report_id is the report that owns the day as a whole
-- (private.report_day_owners: same order, any field), used for report counts
-- and coverage. Reports outside the range take part when they are needed to
-- value a day in it (a shorter report overlapping a counted one, transitively).
-- SECURITY INVOKER: only reports the caller can read take part.
CREATE OR REPLACE FUNCTION private.report_day_values(
  p_from date,
  p_to date,
  p_client_ids uuid[] DEFAULT NULL
)
RETURNS SETOF private.report_day_value
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  cand uuid[];
  lens integer[];
  lvl integer;
  placed private.report_field_value[] := ARRAY[]::private.report_field_value[];
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RETURN;
  END IF;

  WITH RECURSIVE c(id, client_id, period, period_end, len) AS (
    SELECT r.id, r.client_id, r.period, r.period_end, r.period_end - r.period + 1
    FROM public.performance_reports r
    WHERE r.period <= p_to
      AND r.period_end >= p_from
      AND (p_client_ids IS NULL OR r.client_id = ANY (p_client_ids))
    UNION
    SELECT s.id, s.client_id, s.period, s.period_end, s.period_end - s.period + 1
    FROM c
    JOIN public.performance_reports s
      ON s.client_id = c.client_id
     AND s.period <= c.period_end
     AND s.period_end >= c.period
     AND s.period_end - s.period + 1 < c.len
  )
  SELECT array_agg(DISTINCT c.id), array_agg(DISTINCT c.len ORDER BY c.len)
  INTO cand, lens
  FROM c;

  IF cand IS NULL THEN
    RETURN;
  END IF;

  FOREACH lvl IN ARRAY lens LOOP
    placed := placed || ARRAY(
      WITH lvl_values AS (
        SELECT r.id, r.client_id, r.period, r.period_end, r.updated_at, r.created_at,
          f.field, f.total
        FROM public.performance_reports r
        CROSS JOIN LATERAL (VALUES
          (1::smallint, r.spend::numeric),
          (2::smallint, r.impressions::numeric),
          (3::smallint, r.clicks::numeric),
          (4::smallint, r.page_views::numeric),
          (5::smallint, r.leads::numeric),
          (6::smallint, r.booked_calls::numeric),
          (7::smallint, r.sales::numeric),
          (8::smallint, r.revenue::numeric)
        ) AS f(field, total)
        WHERE r.id = ANY (cand)
          AND r.period_end - r.period + 1 = lvl
          AND f.total IS NOT NULL
      ),
      taken AS (
        SELECT t.* FROM unnest(placed) AS t
      ),
      rep_days AS (
        SELECT v.id, v.client_id, v.field, d.day::date AS day
        FROM lvl_values v
        CROSS JOIN LATERAL generate_series(v.period::timestamp, v.period_end::timestamp, interval '1 day') AS d(day)
      ),
      free AS (
        SELECT rd.id, rd.client_id, rd.field, rd.day
        FROM rep_days rd
        WHERE NOT EXISTS (
          SELECT 1 FROM taken t
          WHERE t.client_id = rd.client_id AND t.field = rd.field AND t.day = rd.day
        )
      ),
      free_counts AS (
        SELECT f.id, f.field, count(*)::numeric AS free_days
        FROM free f
        GROUP BY f.id, f.field
      ),
      used AS (
        SELECT rd.id, rd.field, sum(t.value) AS used
        FROM rep_days rd
        JOIN taken t ON t.client_id = rd.client_id AND t.field = rd.field AND t.day = rd.day
        GROUP BY rd.id, rd.field
      ),
      per_day AS (
        SELECT v.id, v.field, v.period, v.period_end, v.updated_at, v.created_at,
          private.report_remainder_per_day(v.total, u.used, fc.free_days) AS value
        FROM lvl_values v
        JOIN free_counts fc ON fc.id = v.id AND fc.field = v.field
        LEFT JOIN used u ON u.id = v.id AND u.field = v.field
      )
      SELECT DISTINCT ON (f.client_id, f.field, f.day)
        ROW(f.client_id, f.day, f.field, p.id, p.value)::private.report_field_value
      FROM free f
      JOIN per_day p ON p.id = f.id AND p.field = f.field
      ORDER BY f.client_id, f.field, f.day,
        lvl - (
          least(p.period_end, (date_trunc('month', f.day::timestamp) + interval '1 month - 1 day')::date)
          - greatest(p.period, date_trunc('month', f.day::timestamp)::date) + 1
        ) ASC,
        p.updated_at DESC, p.created_at DESC, p.id DESC
    );
  END LOOP;

  RETURN QUERY
  WITH vals AS (
    SELECT v.client_id, v.day, v.field, v.value
    FROM unnest(placed) AS v
    WHERE v.day BETWEEN p_from AND p_to
  ),
  pivot AS (
    SELECT v.client_id, v.day,
      max(v.value) FILTER (WHERE v.field = 1) AS spend,
      max(v.value) FILTER (WHERE v.field = 2) AS impressions,
      max(v.value) FILTER (WHERE v.field = 3) AS clicks,
      max(v.value) FILTER (WHERE v.field = 4) AS page_views,
      max(v.value) FILTER (WHERE v.field = 5) AS leads,
      max(v.value) FILTER (WHERE v.field = 6) AS booked_calls,
      max(v.value) FILTER (WHERE v.field = 7) AS sales,
      max(v.value) FILTER (WHERE v.field = 8) AS revenue
    FROM vals v
    GROUP BY v.client_id, v.day
  )
  SELECT o.client_id, o.day, o.report_id,
    p.spend, p.impressions, p.clicks, p.page_views, p.leads, p.booked_calls, p.sales, p.revenue
  FROM private.report_day_owners(p_from, p_to, p_client_ids) o
  LEFT JOIN pivot p ON p.client_id = o.client_id AND p.day = o.day
  ORDER BY o.client_id, o.day;
END;
$$;

COMMENT ON FUNCTION private.report_day_owners(date, date, uuid[]) IS
  'Which report owns each (client, day). share is 1 / report days (ownership only); the value of a day comes from private.report_day_values (0015).';

-- Same signature and output as 0009; reads report_day_values instead of
-- spreading each owner's whole total pro-rata.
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
  roas numeric,
  opt_in_rate numeric,
  booking_rate numeric,
  close_rate numeric
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH v AS (
    SELECT * FROM private.report_day_values(p_from, p_to, p_client_ids)
  ),
  sums AS (
    SELECT
      CASE WHEN p_by_client THEN v.client_id END AS client_key,
      count(DISTINCT v.report_id)::int AS report_count,
      count(DISTINCT v.client_id)::int AS clients_with_data,
      min(v.day) AS covered_from,
      max(v.day) AS covered_to,
      count(DISTINCT v.day)::int AS covered_days,
      count(*)::int AS covered_client_days,
      sum(v.spend) AS spend,
      sum(v.impressions) AS impressions,
      sum(v.clicks) AS clicks,
      sum(v.page_views) AS page_views,
      sum(v.leads) AS leads,
      sum(v.booked_calls) AS booked_calls,
      sum(v.sales) AS sales,
      sum(v.revenue) AS revenue,
      sum(v.clicks) FILTER (WHERE v.page_views IS NOT NULL) AS clicks_with_page_views,
      sum(v.spend) FILTER (WHERE v.sales IS NOT NULL) AS spend_with_sales,
      sum(v.spend) FILTER (WHERE v.revenue IS NOT NULL) AS spend_with_revenue,
      sum(v.leads) FILTER (WHERE v.page_views IS NOT NULL) AS leads_with_page_views,
      sum(v.booked_calls) FILTER (WHERE v.sales IS NOT NULL) AS booked_calls_with_sales
    FROM v
    GROUP BY 1
  )
  SELECT
    s.client_key,
    s.report_count,
    s.clients_with_data,
    s.covered_from,
    s.covered_to,
    s.covered_days,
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
$$;

-- Same signature and output as 0009; daily values from report_day_values.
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
  WITH v AS (
    SELECT * FROM private.report_day_values(p_from, p_to, scope)
  ),
  daily AS (
    SELECT v.day,
      CASE WHEN p_by_client THEN v.client_id END AS client_key,
      count(DISTINCT v.client_id)::int AS clients_with_data,
      sum(v.spend) AS spend,
      sum(v.impressions) AS impressions,
      sum(v.clicks) AS clicks,
      sum(v.page_views) AS page_views,
      sum(v.leads) AS leads,
      sum(v.booked_calls) AS booked_calls,
      sum(v.sales) AS sales,
      sum(v.revenue) AS revenue,
      sum(v.clicks) FILTER (WHERE v.page_views IS NOT NULL) AS clicks_with_page_views,
      sum(v.spend) FILTER (WHERE v.sales IS NOT NULL) AS spend_with_sales,
      sum(v.spend) FILTER (WHERE v.revenue IS NOT NULL) AS spend_with_revenue,
      sum(v.leads) FILTER (WHERE v.page_views IS NOT NULL) AS leads_with_page_views,
      sum(v.booked_calls) FILTER (WHERE v.sales IS NOT NULL) AS booked_calls_with_sales
    FROM v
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

REVOKE ALL ON FUNCTION private.report_remainder_per_day(numeric, numeric, numeric),
  private.report_day_values(date, date, uuid[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.report_remainder_per_day(numeric, numeric, numeric),
  private.report_day_values(date, date, uuid[])
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Management dashboard
-- ---------------------------------------------------------------------------

-- Client counts of the scope on one day (p_as_of):
--   active_clients   = not paused, not churned (client_overview.is_inactive) on that day;
--   new_clients_30d  = active and onboarding started (business date) in the 30 days
--                      ending on p_as_of (p_as_of - 29 .. p_as_of);
--   new_clients_120d = same with 120 days (p_as_of - 119 .. p_as_of).
-- On or after business today the state comes from client_overview; before it,
-- from client_daily_snapshots (latest row on or before the day). All NULL before
-- the first snapshot (no history).
CREATE OR REPLACE FUNCTION private.dashboard_client_counts(p_scope uuid[], p_as_of date)
RETURNS TABLE (active_clients integer, new_clients_30d integer, new_clients_120d integer)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  first_day date;
BEGIN
  IF p_as_of IS NULL THEN
    RETURN QUERY SELECT NULL::int, NULL::int, NULL::int;
    RETURN;
  END IF;

  IF p_as_of >= private.business_today() THEN
    RETURN QUERY
    SELECT count(*)::int,
      count(*) FILTER (WHERE private.business_date(o.onboarding_started_at)
        BETWEEN p_as_of - 29 AND p_as_of)::int,
      count(*) FILTER (WHERE private.business_date(o.onboarding_started_at)
        BETWEEN p_as_of - 119 AND p_as_of)::int
    FROM public.client_overview o
    WHERE o.client_id = ANY (p_scope) AND NOT o.is_inactive;
    RETURN;
  END IF;

  SELECT min(s.day) INTO first_day FROM public.client_daily_snapshots s;
  IF first_day IS NULL OR p_as_of < first_day THEN
    RETURN QUERY SELECT NULL::int, NULL::int, NULL::int;
    RETURN;
  END IF;

  RETURN QUERY
  WITH latest AS (
    SELECT DISTINCT ON (s.client_id) s.client_id, s.is_deleted, s.is_paused, s.is_churned
    FROM public.client_daily_snapshots s
    WHERE s.client_id = ANY (p_scope) AND s.day <= p_as_of
    ORDER BY s.client_id, s.day DESC
  )
  SELECT count(*)::int,
    count(*) FILTER (WHERE private.business_date(c.onboarding_started_at)
      BETWEEN p_as_of - 29 AND p_as_of)::int,
    count(*) FILTER (WHERE private.business_date(c.onboarding_started_at)
      BETWEEN p_as_of - 119 AND p_as_of)::int
  FROM latest l
  JOIN public.clients c ON c.id = l.client_id
  WHERE NOT l.is_deleted AND NOT l.is_paused AND NOT l.is_churned;
END;
$$;

-- Every headline indicator of the Overview / Reports block for one period and
-- an optional comparison period. Same arguments and scope rules as
-- performance_summary (SECURITY INVOKER: RLS decides the clients and reports).
-- Results come from private.performance_totals, so they are identical to
-- performance_summary for the same arguments.
CREATE OR REPLACE FUNCTION public.management_dashboard(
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
  as_of date,
  compare_from date,
  compare_to date,
  compare_days integer,
  compare_as_of date,
  clients_in_scope integer,
  -- clients (as of as_of)
  active_clients integer,
  new_clients_30d integer,
  new_clients_120d integer,
  -- data coverage
  report_count integer,
  clients_with_data integer,
  covered_days integer,
  covered_client_days integer,
  -- results
  spend numeric,
  revenue numeric,
  roas numeric,
  sales numeric,
  close_rate numeric,
  cost_per_sale numeric,
  -- sales funnel
  leads numeric,
  booked_calls numeric,
  booking_rate numeric,
  -- comparison period
  compare_active_clients integer,
  compare_new_clients_30d integer,
  compare_new_clients_120d integer,
  compare_report_count integer,
  compare_clients_with_data integer,
  compare_covered_days integer,
  compare_covered_client_days integer,
  compare_spend numeric,
  compare_revenue numeric,
  compare_roas numeric,
  compare_sales numeric,
  compare_close_rate numeric,
  compare_cost_per_sale numeric,
  compare_leads numeric,
  compare_booked_calls numeric,
  compare_booking_rate numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  scope uuid[];
  has_compare boolean := p_compare_from IS NOT NULL OR p_compare_to IS NOT NULL;
  today date := private.business_today();
  cur_as_of date;
  cmp_as_of date;
BEGIN
  PERFORM private.assert_date_range(p_from, p_to, 'The period');
  IF has_compare THEN
    PERFORM private.assert_date_range(p_compare_from, p_compare_to, 'The comparison period');
  END IF;
  scope := private.performance_scope(p_client_ids, p_client_partner_ids, p_niche_ids, p_active_only);
  cur_as_of := least(p_to, today);
  cmp_as_of := CASE WHEN has_compare THEN least(p_compare_to, today) END;

  RETURN QUERY
  SELECT
    p_from, p_to, (p_to - p_from + 1)::int, cur_as_of,
    CASE WHEN has_compare THEN p_compare_from END,
    CASE WHEN has_compare THEN p_compare_to END,
    CASE WHEN has_compare THEN (p_compare_to - p_compare_from + 1)::int END,
    cmp_as_of,
    cardinality(scope)::int,
    cc.active_clients, cc.new_clients_30d, cc.new_clients_120d,
    coalesce(cur.report_count, 0), coalesce(cur.clients_with_data, 0),
    coalesce(cur.covered_days, 0), coalesce(cur.covered_client_days, 0),
    cur.spend, cur.revenue, cur.roas, cur.sales, cur.close_rate, cur.cost_per_sale,
    cur.leads, cur.booked_calls, cur.booking_rate,
    pc.active_clients, pc.new_clients_30d, pc.new_clients_120d,
    CASE WHEN has_compare THEN coalesce(cmp.report_count, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.clients_with_data, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.covered_days, 0) END,
    CASE WHEN has_compare THEN coalesce(cmp.covered_client_days, 0) END,
    cmp.spend, cmp.revenue, cmp.roas, cmp.sales, cmp.close_rate, cmp.cost_per_sale,
    cmp.leads, cmp.booked_calls, cmp.booking_rate
  FROM private.dashboard_client_counts(scope, cur_as_of) cc
  LEFT JOIN private.dashboard_client_counts(scope, cmp_as_of) pc ON has_compare
  LEFT JOIN private.performance_totals(p_from, p_to, scope, false) cur ON true
  LEFT JOIN private.performance_totals(
    CASE WHEN has_compare THEN p_compare_from END,
    CASE WHEN has_compare THEN p_compare_to END,
    scope, false
  ) cmp ON has_compare;
END;
$$;

COMMENT ON FUNCTION public.management_dashboard(date, date, date, date, uuid[], uuid[], uuid[], boolean) IS
  'Overview / Reports headline block: clients (active, new < 30 / < 120 days since onboarding), results (spend, revenue, ROAS, sales, close rate, cost per sale) and sales funnel (leads, bookings, sales), with an optional comparison period. See docs/DATA_MODEL.md section 14.';

REVOKE ALL ON FUNCTION private.dashboard_client_counts(uuid[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.dashboard_client_counts(uuid[], date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION
  public.management_dashboard(date, date, date, date, uuid[], uuid[], uuid[], boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.management_dashboard(date, date, date, date, uuid[], uuid[], uuid[], boolean)
  TO authenticated, service_role;

COMMIT;

-- PostgREST reloads on DDL; if a call reports an unknown function right after
-- applying: NOTIFY pgrst, 'reload schema';
--
-- Verification (read-only):
-- SELECT name, phase, onboarding_started_at FROM public.clients ORDER BY name;
-- SELECT * FROM public.management_dashboard(date_trunc('month', now())::date, now()::date);
