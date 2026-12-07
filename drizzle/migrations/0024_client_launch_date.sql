-- 0024 - Client launch date
--
-- Release "Client launch date" (backlog, was F13). Plan and decisions:
-- docs/PLAN_LAUNCH_DATE_AND_CLAUDE_CONNECTOR.md (F13 and the 2026-12-07 updates).
--
-- 1. Columns on public.clients, both calendar dates (no time of day), both nullable:
--    - expected_launch_date: the day the ads are expected to go live. Set by the Client
--      Partner when creating the client (web form or Claude connector).
--    - launched_on: the day the client launched. "Launched" = the client leaves Go live for a
--      later delivery stage (Optimize or Scale). Set automatically to the business day
--      (private.business_today(), America/New_York) the first time that happens, and never
--      cleared by a later demotion. Media Buyers and above can also set or correct it by hand.
--    No backfill: existing clients start with neither date.
--
-- 2. Write rules (trigger trg_07_client_launch_dates, API users only; RLS still decides which
--    clients each role can write):
--    - expected_launch_date: anyone who can create the client may set it on insert (a Client
--      Partner on their own new client). After insert only media_buyer, manager and admin may
--      change it (42501 "Only Media Buyers and above can change the expected launch date.").
--    - launched_on: only media_buyer, manager and admin may set or change it, on insert or
--      update (42501 "Only Media Buyers and above can set the launch date.").
--    - Both, for every writer: a date between 2020-01-01 and 2099-12-31 (23514), and
--      launched_on not after the business today (23514 "The launch date cannot be in the
--      future.").
--
-- 3. History: changes of either date are part of the existing client.updated event
--    ({changes: {expected_launch_date|launched_on: {from, to, from_label, to_label}}}), labels
--    in US format ("Jan 5, 2027"). client.created carries expected_launch_date when it is set.
--    Connector source tagging (0023) is unchanged.
--
-- 4. public.client_overview appends, at the end: expected_launch_date, launched_on,
--    launch_status (launched | overdue | on_track | no_date) and days_overdue. Computed on
--    read, so no scheduler.
--
-- 5. public.my_overdue_launches: the Overdue bell items of the signed-in user, one row per
--    active (not paused, not churned) overdue client whose Media Buyer (assigned_am_id) is the
--    caller.
--
-- Non-destructive: adds two nullable columns, two functions (set_client_launch_dates,
-- format_us_date), one trigger and one view; replaces capture_client_change_event and
-- appends four columns to client_overview.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.clients
  ADD COLUMN expected_launch_date date,
  ADD COLUMN launched_on date;

COMMENT ON COLUMN public.clients.expected_launch_date IS
  'Day the ads are expected to go live. Set by the Client Partner on create; after that only media_buyer and above change it (trg_07_client_launch_dates). Since 0024.';
COMMENT ON COLUMN public.clients.launched_on IS
  'Business day the client first left Go live for Optimize or Scale. Set by trg_07_client_launch_dates, never cleared by a demotion; media_buyer and above can set or correct it. Since 0024.';

-- ---------------------------------------------------------------------------
-- 2. Write rules and the automatic launch date
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.set_client_launch_dates()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  api_user boolean := current_user = 'authenticated';
  can_edit boolean := private.current_user_role()
    IN ('admin'::public.user_role, 'manager'::public.user_role, 'media_buyer'::public.user_role);
  expected_changed boolean;
  launched_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    expected_changed := false;  -- whoever may create the client may give the expected date
    launched_changed := NEW.launched_on IS NOT NULL;
  ELSE
    expected_changed := NEW.expected_launch_date IS DISTINCT FROM OLD.expected_launch_date;
    launched_changed := NEW.launched_on IS DISTINCT FROM OLD.launched_on;
  END IF;

  IF api_user AND NOT can_edit THEN
    IF expected_changed THEN
      RAISE EXCEPTION 'Only Media Buyers and above can change the expected launch date.'
        USING ERRCODE = '42501';
    END IF;
    IF launched_changed THEN
      RAISE EXCEPTION 'Only Media Buyers and above can set the launch date.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Automatic launch date: the first move from Go live to a later delivery stage. A value
  -- written by hand in the same statement wins; a demotion never clears it.
  IF TG_OP = 'UPDATE'
     AND NOT launched_changed
     AND OLD.launched_on IS NULL
     AND OLD.phase = 'Go live'::public.client_phase
     AND NEW.phase IN ('Optimize'::public.client_phase, 'Scale'::public.client_phase) THEN
    NEW.launched_on := private.business_today();
  END IF;

  IF (expected_changed OR TG_OP = 'INSERT') AND NEW.expected_launch_date IS NOT NULL
     AND NEW.expected_launch_date NOT BETWEEN DATE '2020-01-01' AND DATE '2099-12-31' THEN
    RAISE EXCEPTION 'The expected launch date must be between 2020-01-01 and 2099-12-31.'
      USING ERRCODE = '23514';
  END IF;
  IF launched_changed AND NEW.launched_on IS NOT NULL THEN
    IF NEW.launched_on < DATE '2020-01-01' THEN
      RAISE EXCEPTION 'The launch date must be 2020-01-01 or later.' USING ERRCODE = '23514';
    END IF;
    IF NEW.launched_on > private.business_today() THEN
      RAISE EXCEPTION 'The launch date cannot be in the future.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.set_client_launch_dates() FROM PUBLIC, anon, authenticated;

-- After trg_05 / trg_06 (role rules) and before trg_90_touch_client_update, so an automatic
-- launch date moves last_update and is logged with the stage move.
CREATE TRIGGER trg_07_client_launch_dates
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION private.set_client_launch_dates();

-- ---------------------------------------------------------------------------
-- 3. History: date labels on client.updated, expected date on client.created
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.format_us_date(d date)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$ SELECT to_char(d, 'Mon FMDD, YYYY') $$;
REVOKE ALL ON FUNCTION private.format_us_date(date) FROM PUBLIC, anon;

-- 0014 definition + launch date labels (and expected_launch_date in client.created).
CREATE OR REPLACE FUNCTION private.capture_client_change_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changes jsonb;
  payload jsonb;
  auto_change text := nullif(current_setting('app.auto_phase_change', true), '');
  actor uuid := (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid());
BEGIN
  IF TG_OP = 'INSERT' THEN
    payload := jsonb_build_object(
      'name', NEW.name, 'business', NEW.business, 'phase', NEW.phase,
      'status_id', NEW.status_id,
      'status_name', (SELECT s.name FROM public.client_statuses s WHERE s.id = NEW.status_id)
    );
    IF NEW.expected_launch_date IS NOT NULL THEN
      payload := payload || jsonb_build_object(
        'expected_launch_date', NEW.expected_launch_date,
        'expected_launch_date_label', private.format_us_date(NEW.expected_launch_date));
    END IF;
    IF NEW.launched_on IS NOT NULL THEN
      payload := payload || jsonb_build_object(
        'launched_on', NEW.launched_on,
        'launched_on_label', private.format_us_date(NEW.launched_on));
    END IF;
    INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
    VALUES ('client.created', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id, payload);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
    VALUES ('client.deleted', actor, OLD.assigned_am_id, OLD.id, 'client', OLD.id,
      jsonb_build_object('name', OLD.name, 'business', OLD.business));
    RETURN OLD;
  END IF;

  changes := private.jsonb_changes(
    to_jsonb(OLD), to_jsonb(NEW),
    private.client_bookkeeping_fields() || ARRAY['assigned_am_id']
  );
  IF changes = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  IF changes ? 'status_id' THEN
    changes := jsonb_set(changes, '{status_id}', changes->'status_id' || jsonb_build_object(
      'from_label', (SELECT s.name FROM public.client_statuses s WHERE s.id = OLD.status_id),
      'to_label', (SELECT s.name FROM public.client_statuses s WHERE s.id = NEW.status_id)
    ));
  END IF;
  IF changes ? 'client_partner_id' THEN
    changes := jsonb_set(changes, '{client_partner_id}', changes->'client_partner_id' || jsonb_build_object(
      'from_label', (SELECT p.name FROM public.client_partners p WHERE p.id = OLD.client_partner_id),
      'to_label', (SELECT p.name FROM public.client_partners p WHERE p.id = NEW.client_partner_id)
    ));
  END IF;
  IF changes ? 'niche_id' THEN
    changes := jsonb_set(changes, '{niche_id}', changes->'niche_id' || jsonb_build_object(
      'from_label', (SELECT n.name FROM public.niches n WHERE n.id = OLD.niche_id),
      'to_label', (SELECT n.name FROM public.niches n WHERE n.id = NEW.niche_id)
    ));
  END IF;
  IF changes ? 'close_model_id' THEN
    changes := jsonb_set(changes, '{close_model_id}', changes->'close_model_id' || jsonb_build_object(
      'from_label', (SELECT m.name FROM public.close_models m WHERE m.id = OLD.close_model_id),
      'to_label', (SELECT m.name FROM public.close_models m WHERE m.id = NEW.close_model_id)
    ));
  END IF;
  IF changes ? 'crm_id' THEN
    changes := jsonb_set(changes, '{crm_id}', changes->'crm_id' || jsonb_build_object(
      'from_label', (SELECT r.name FROM public.crms r WHERE r.id = OLD.crm_id),
      'to_label', (SELECT r.name FROM public.crms r WHERE r.id = NEW.crm_id)
    ));
  END IF;
  -- Since 0024: launch dates in US format. A cleared date has a NULL label.
  IF changes ? 'expected_launch_date' THEN
    changes := jsonb_set(changes, '{expected_launch_date}', changes->'expected_launch_date' || jsonb_build_object(
      'from_label', private.format_us_date(OLD.expected_launch_date),
      'to_label', private.format_us_date(NEW.expected_launch_date)
    ));
  END IF;
  IF changes ? 'launched_on' THEN
    changes := jsonb_set(changes, '{launched_on}', changes->'launched_on' || jsonb_build_object(
      'from_label', private.format_us_date(OLD.launched_on),
      'to_label', private.format_us_date(NEW.launched_on)
    ));
  END IF;

  payload := jsonb_build_object('changes', changes);
  IF auto_change IS NOT NULL AND changes ? 'phase' THEN
    payload := payload || jsonb_build_object('automatic', true, 'trigger', auto_change::jsonb);
  END IF;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES ('client.updated', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id, payload);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.capture_client_change_event() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. client_overview: 0021 definition + launch columns appended at the end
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
  -- Since 0017: runs of ad tests for this client (a test run for two clients counts once on each).
  SELECT t.client_id,
    count(*)::int AS ad_tests_total,
    count(*) FILTER (WHERE t.status = 'Live')::int AS ad_tests_live,
    count(*) FILTER (WHERE t.status = 'Winner')::int AS ad_tests_winners
  FROM public.ad_test_runs t
  GROUP BY t.client_id
),
base AS (
  SELECT
    c.id AS client_id,
    c.name,
    c.business,
    -- Since 0021: the linked Client Partner user's name, else the list name.
    coalesce(cpu.full_name, cp.name) AS client_partner,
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
    (private.business_today() - private.business_date(c.stage_entered_at))::int AS days_in_stage,
    c.client_partner_user_id,
    -- Since 0024.
    c.expected_launch_date,
    c.launched_on
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.profiles cpu ON cpu.id = c.client_partner_user_id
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
  days_in_stage,
  client_partner_user_id,
  -- Since 0024: launch date and status, computed on read (business calendar).
  expected_launch_date,
  launched_on,
  CASE
    WHEN launched_on IS NOT NULL THEN 'launched'
    WHEN expected_launch_date IS NULL THEN 'no_date'
    WHEN private.business_today() > expected_launch_date THEN 'overdue'
    ELSE 'on_track'
  END AS launch_status,
  CASE
    WHEN launched_on IS NULL AND private.business_today() > expected_launch_date
      THEN private.business_today() - expected_launch_date
    ELSE 0
  END AS days_overdue
FROM reasons;

COMMENT ON COLUMN public.client_overview.expected_launch_date IS
  'clients.expected_launch_date. Since 0024.';
COMMENT ON COLUMN public.client_overview.launched_on IS
  'clients.launched_on: business day the client first left Go live for Optimize or Scale (or set by hand). Since 0024.';
COMMENT ON COLUMN public.client_overview.launch_status IS
  'launched (launched_on set) | overdue (not launched, business today > expected_launch_date) | on_track (not launched, expected date today or later) | no_date (not launched, no expected date). Since 0024.';
COMMENT ON COLUMN public.client_overview.days_overdue IS
  'Business-calendar days between expected_launch_date and today when launch_status = overdue, else 0. Since 0024.';

-- ---------------------------------------------------------------------------
-- 5. Overdue bell items of the signed-in user
-- ---------------------------------------------------------------------------

-- security_invoker: RLS on clients applies first; the filter then keeps only the clients the
-- caller runs as Media Buyer. Paused and churned clients never ring the bell.
CREATE VIEW public.my_overdue_launches WITH (security_invoker = true) AS
SELECT
  o.client_id,
  o.name,
  o.business,
  o.phase,
  o.expected_launch_date,
  o.days_overdue
FROM public.client_overview o
WHERE o.launch_status = 'overdue'
  AND NOT o.is_inactive
  AND o.assigned_am_id = (SELECT auth.uid());

COMMENT ON VIEW public.my_overdue_launches IS
  'Overdue launch bell items for the signed-in user: active clients with launch_status = overdue whose Media Buyer (assigned_am_id) is the caller. Since 0024.';

REVOKE ALL ON public.my_overdue_launches FROM PUBLIC, anon;
GRANT SELECT ON public.my_overdue_launches TO authenticated, service_role;

COMMIT;

-- Check after applying:
-- SELECT name, phase, expected_launch_date, launched_on, launch_status, days_overdue
-- FROM public.client_overview ORDER BY name;
