-- 0016 — Days in current stage (backlog C21, Today screen)
--
-- 1. clients.stage_entered_at (timestamptz, NOT NULL, default now()): when the
--    client entered its current phase. Set by trg_03_stage_entered_at:
--      - INSERT: now();
--      - UPDATE that changes phase (manual move or the 0014 auto-advance, which
--        runs the same UPDATE): now();
--      - any other UPDATE keeps the previous value;
--      - API users (role authenticated) cannot write it; only privileged roles
--        (migrations, service role, SQL editor) can set or correct it by hand.
--    It is a bookkeeping field like onboarding_started_at: it never moves
--    last_update or writes history on its own (the phase change that sets it is
--    already logged).
--
-- 2. Backfill, one rule in private.derive_stage_entered_at() (also used by
--    supabase/tests/stage_entered_at.sql):
--      a. the last logged phase change (client.updated with changes.phase, or the
--         legacy client.phase_changed) when it moved the client to its current
--         phase;
--      b. else the first day of the latest unbroken run of daily snapshots in the
--         current phase (start of that day in the business time zone, never
--         before created_at);
--      c. else created_at.
--
-- 3. client_overview appends stage_entered_at and days_in_stage (business-calendar
--    days between today and stage_entered_at, the same calendar as
--    days_since_update) as its last columns. Everything else is unchanged from 0015.
--
-- Non-destructive: one new column (filled before NOT NULL), one trigger, one
-- private function, two view columns appended.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. stage_entered_at
-- ---------------------------------------------------------------------------

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS stage_entered_at timestamptz;

COMMENT ON COLUMN public.clients.stage_entered_at IS
  'When the client entered its current phase. Set by trigger on insert and on every phase change (manual or automatic); API users cannot write it. Drives days_in_stage.';

-- Bookkeeping fields never count as a change by themselves (last_update, history).
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update', 'onboarding_started_at', 'stage_entered_at']::text[] $$;

CREATE OR REPLACE FUNCTION private.set_stage_entered_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  privileged boolean := current_user NOT IN ('authenticated', 'anon');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT (privileged AND NEW.stage_entered_at IS NOT NULL) THEN
      NEW.stage_entered_at := now();
    END IF;
    RETURN NEW;
  END IF;

  -- A privileged hand correction of the column is kept as written.
  IF privileged AND NEW.stage_entered_at IS DISTINCT FROM OLD.stage_entered_at THEN
    RETURN NEW;
  END IF;

  NEW.stage_entered_at := CASE
    WHEN NEW.phase IS DISTINCT FROM OLD.phase THEN now()
    ELSE OLD.stage_entered_at
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.set_stage_entered_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_03_stage_entered_at ON public.clients;
CREATE TRIGGER trg_03_stage_entered_at
BEFORE INSERT OR UPDATE ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.set_stage_entered_at();

-- ---------------------------------------------------------------------------
-- 2. Backfill rule
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.derive_stage_entered_at(client_ids uuid[] DEFAULT NULL)
RETURNS TABLE (client_id uuid, entered_at timestamptz, source text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH target AS (
    SELECT c.id, c.phase, c.created_at
    FROM public.clients c
    WHERE client_ids IS NULL OR c.id = ANY (client_ids)
  ),
  last_change AS (
    -- Last logged phase change of each client, whatever its destination.
    SELECT DISTINCT ON (e.client_id)
      e.client_id,
      e.created_at,
      coalesce(e.payload #>> '{changes,phase,to}', e.payload->>'to') AS to_phase
    FROM public.activity_events e
    JOIN target t ON t.id = e.client_id
    WHERE (e.event_type = 'client.updated' AND e.payload->'changes' ? 'phase')
       OR e.event_type = 'client.phase_changed'
    ORDER BY e.client_id, e.created_at DESC
  ),
  last_other_day AS (
    -- Last snapshot day in a different phase: the current run starts after it.
    SELECT s.client_id, max(s.day) AS day
    FROM public.client_daily_snapshots s
    JOIN target t ON t.id = s.client_id
    WHERE NOT s.is_deleted AND s.phase IS DISTINCT FROM t.phase
    GROUP BY s.client_id
  ),
  run_start AS (
    SELECT s.client_id, min(s.day) AS day
    FROM public.client_daily_snapshots s
    JOIN target t ON t.id = s.client_id
    LEFT JOIN last_other_day o ON o.client_id = s.client_id
    WHERE NOT s.is_deleted
      AND s.phase = t.phase
      AND (o.day IS NULL OR s.day > o.day)
    GROUP BY s.client_id
  )
  SELECT t.id,
    CASE
      WHEN lc.to_phase = t.phase::text THEN lc.created_at
      WHEN rs.day IS NOT NULL THEN
        greatest(rs.day::timestamp AT TIME ZONE private.app_time_zone(), t.created_at)
      ELSE t.created_at
    END,
    CASE
      WHEN lc.to_phase = t.phase::text THEN 'history'
      WHEN rs.day IS NOT NULL THEN 'snapshot'
      ELSE 'created_at'
    END
  FROM target t
  LEFT JOIN last_change lc ON lc.client_id = t.id
  LEFT JOIN run_start rs ON rs.client_id = t.id;
$$;

COMMENT ON FUNCTION private.derive_stage_entered_at(uuid[]) IS
  'Best known entry into the current phase: the last logged phase change to it, else the start of the current run of daily snapshots, else created_at. Used to backfill clients.stage_entered_at.';

REVOKE ALL ON FUNCTION private.derive_stage_entered_at(uuid[]) FROM PUBLIC, anon, authenticated;

-- Bookkeeping field: no last_update move, no history event.
UPDATE public.clients c
SET stage_entered_at = d.entered_at
FROM private.derive_stage_entered_at() d
WHERE d.client_id = c.id AND c.stage_entered_at IS NULL;

ALTER TABLE public.clients ALTER COLUMN stage_entered_at SET DEFAULT now();
ALTER TABLE public.clients ALTER COLUMN stage_entered_at SET NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. client_overview: 0015 definition + stage_entered_at, days_in_stage appended.
-- ---------------------------------------------------------------------------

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
    c.onboarding_started_at,
    c.stage_entered_at,
    (private.business_today() - private.business_date(c.stage_entered_at))::int AS days_in_stage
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
  onboarding_started_at,
  stage_entered_at,
  days_in_stage
FROM reasons;

COMMENT ON COLUMN public.client_overview.stage_entered_at IS
  'When the client entered its current phase (clients.stage_entered_at).';
COMMENT ON COLUMN public.client_overview.days_in_stage IS
  'Business-calendar days between today and stage_entered_at (same calendar as days_since_update).';

COMMIT;

-- Verification (read-only):
-- SELECT name, phase, stage_entered_at, days_in_stage FROM public.client_overview ORDER BY name;
