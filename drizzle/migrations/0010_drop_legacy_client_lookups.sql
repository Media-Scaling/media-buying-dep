-- 0010 — Drop the deprecated Client Partner / niche mirrors (DESTRUCTIVE)
--
-- Requires 0009. Apply only after every deployed app version reads and writes
-- clients.client_partner_id / clients.niche_id (0007) and no longer reads
-- client_overview.niche, clients.client_partner or clients.niche.
--
-- Drops:
--   * clients.client_partner (text mirror of client_partners.name) and its
--     index idx_clients_client_partner (dropped with the column);
--   * clients.niche (client_niche enum mirror);
--   * niches.legacy_value and its unique constraint niches_legacy_value_key;
--   * the enum type public.client_niche;
--   * trg_01_sync_client_lookups / private.sync_client_lookups() and
--     trg_20_propagate_client_partner_name / private.propagate_client_partner_name();
--   * 'client_partner' and 'niche' from private.client_bookkeeping_fields().
--
-- Kept: the old sync trigger also refused to newly assign an archived CP or
-- niche. That rule moves to trg_01_check_client_lookups /
-- private.check_client_lookups() (ids only, same messages and error code).
--
-- Rewritten so nothing breaks (dependencies found with pg_depend and a search
-- of every function body in public / private):
--   * client_overview: recreated without the `niche` column (every other
--     column keeps its name and type; client_partner, the CP name from
--     client_partners, stays). Its dependents am_operation_overview and
--     portfolio_performance_month_to_date are dropped first and recreated
--     unchanged; grants and comments restored. client_performance_month_to_date
--     does not read the dropped columns and is left alone.
--   * import_clients(jsonb): no longer writes client_partner / niche. A row
--     that sends the legacy client_partner or niche text without the matching
--     id is rejected (instead of silently losing the value); the
--     client_partner text sent next to client_partner_id (display name) is
--     ignored.
-- Not affected: operational_group_portfolio (reads client_partners.name),
-- client_daily_snapshots and pipeline_series (ids only),
-- private.performance_scope and private.capture_client_snapshots (read
-- client_overview columns that stay), RLS policies (none reference these
-- columns). History rows in activity_events keep their old payloads.
--
-- Data: the mirrors only duplicate client_partner_id / niche_id (kept in sync
-- by the trigger since 0007). The guard below aborts if any client has a
-- mirror value without its id, so no information is lost.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.clients
    WHERE (client_partner_id IS NULL AND private.normalize_lookup_name(client_partner) IS NOT NULL)
       OR (niche_id IS NULL AND niche IS NOT NULL)
  ) THEN
    RAISE EXCEPTION '0010: some clients have a legacy client_partner / niche value without client_partner_id / niche_id.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Sync triggers and bookkeeping list
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_01_sync_client_lookups ON public.clients;
DROP FUNCTION IF EXISTS private.sync_client_lookups();
DROP TRIGGER IF EXISTS trg_20_propagate_client_partner_name ON public.client_partners;
DROP FUNCTION IF EXISTS private.propagate_client_partner_name();

-- The one rule of the old sync trigger that is not about the mirrors: an
-- archived Client Partner or niche stays on the clients that already have it
-- but cannot be newly assigned. (Existence is the foreign key's job.)
CREATE OR REPLACE FUNCTION private.check_client_lookups()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  archived_name text;
BEGIN
  IF NEW.client_partner_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.client_partner_id IS DISTINCT FROM OLD.client_partner_id) THEN
    SELECT p.name INTO archived_name FROM public.client_partners p
    WHERE p.id = NEW.client_partner_id AND p.archived_at IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'Client Partner "%" is archived and cannot be newly assigned.', archived_name
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.niche_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.niche_id IS DISTINCT FROM OLD.niche_id) THEN
    SELECT n.name INTO archived_name FROM public.niches n
    WHERE n.id = NEW.niche_id AND n.archived_at IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'Niche "%" is archived and cannot be newly assigned.', archived_name
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.check_client_lookups() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_check_client_lookups ON public.clients;
CREATE TRIGGER trg_01_check_client_lookups
BEFORE INSERT OR UPDATE OF client_partner_id, niche_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.check_client_lookups();

-- Fields that never count as a change by themselves (the 0004 list again).
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update']::text[] $$;

-- ---------------------------------------------------------------------------
-- 2. client_overview without `niche` (dependents first; 0009 definitions)
-- ---------------------------------------------------------------------------

DROP VIEW public.portfolio_performance_month_to_date;
DROP VIEW public.am_operation_overview;
DROP VIEW public.client_overview;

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

REVOKE ALL ON public.client_overview,
  public.am_operation_overview, public.portfolio_performance_month_to_date
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_overview,
  public.am_operation_overview, public.portfolio_performance_month_to_date
  TO authenticated;
GRANT ALL ON public.client_overview,
  public.am_operation_overview, public.portfolio_performance_month_to_date
  TO service_role;


-- ---------------------------------------------------------------------------
-- 3. CSV import: ids only
-- ---------------------------------------------------------------------------
-- Row keys (all optional except row_number and name): client_partner_id and
-- niche_id (uuid, must exist and not be archived). client_partner (text) may
-- accompany client_partner_id as a display name and is ignored; client_partner
-- or niche text without the id is rejected.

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
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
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
  IF actor.role = 'viewer' THEN
    RAISE EXCEPTION 'Viewers have read-only access and cannot import clients.' USING ERRCODE = '42501';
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
      IF btrim(item->>'assigned_am_id') !~* uuid_pattern THEN
        RAISE EXCEPTION 'Row %: owner is invalid.', row_value USING ERRCODE = '22023';
      END IF;
      assigned_value := btrim(item->>'assigned_am_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role NOT IN ('tech', 'viewer')) THEN
        RAISE EXCEPTION 'Row %: owner is not active.', row_value USING ERRCODE = '23514';
      END IF;
      IF NOT actor.is_manager AND assigned_value <> actor.id THEN
        RAISE EXCEPTION 'You can import clients only into your own portfolio.' USING ERRCODE = '42501';
      END IF;
    END IF;
    IF nullif(btrim(item->>'client_partner'), '') IS NOT NULL
       AND nullif(btrim(item->>'client_partner_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: send client_partner_id (an id from the Client Partner list), not a name.', row_value
        USING ERRCODE = '22023';
    END IF;
    IF nullif(btrim(item->>'niche'), '') IS NOT NULL
       AND nullif(btrim(item->>'niche_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: send niche_id (an id from the niche list), not a name.', row_value
        USING ERRCODE = '22023';
    END IF;
    IF nullif(btrim(item->>'client_partner_id'), '') IS NOT NULL THEN
      IF btrim(item->>'client_partner_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.client_partners p
           WHERE p.id = btrim(item->>'client_partner_id')::uuid AND p.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: Client Partner is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'niche_id'), '') IS NOT NULL THEN
      IF btrim(item->>'niche_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.niches n
           WHERE n.id = btrim(item->>'niche_id')::uuid AND n.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: niche is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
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
      name, business, assigned_am_id, client_partner_id, niche_id, offer,
      status_id, onboarding_form, ticket, close_model, monthly_ad_budget, crm, website_platform,
      ad_account_id, phase, missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner_id'), '')::uuid,
      nullif(btrim(item->>'niche_id'), '')::uuid,
      nullif(btrim(item->>'offer'), '')::public.client_offer,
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

-- ---------------------------------------------------------------------------
-- 4. Drop the columns and the enum
-- ---------------------------------------------------------------------------

ALTER TABLE public.clients DROP COLUMN client_partner;
ALTER TABLE public.clients DROP COLUMN niche;
ALTER TABLE public.niches DROP COLUMN legacy_value;
DROP TYPE public.client_niche;

COMMIT;

-- PostgREST reloads its schema cache on DDL; if not: NOTIFY pgrst, 'reload schema';
--
-- Verification (read-only):
-- SELECT table_name, column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name IN ('clients', 'niches', 'client_overview')
--     AND column_name IN ('client_partner', 'niche', 'legacy_value');  -- only client_overview.client_partner
-- SELECT 1 FROM pg_type WHERE typname = 'client_niche';               -- no row
-- SELECT tgname FROM pg_trigger
--   WHERE tgname IN ('trg_01_sync_client_lookups', 'trg_20_propagate_client_partner_name');  -- no row
-- SELECT client_partner, client_partner_id, niche_id, niche_name FROM public.client_overview LIMIT 5;
