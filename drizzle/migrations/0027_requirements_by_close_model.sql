-- 0027 - Requirements by close model
--
-- Release "Requirements by close model" (v1.5.0, decided by Jesiel 2026-12-28). E-commerce and
-- lead generation clients need different checklists. Each stage requirement now applies to
-- every close model (no tags, the default) or only to the close models tagged on it.
--
-- 1. public.stage_requirement_close_models (requirement_id, close_model_id, created_at): the
--    tags. No rows for a requirement = it applies to every close model. Every active user
--    reads; nobody writes through the API: only the two RPCs below (admins). In
--    supabase_realtime. Archiving a close model keeps its tags.
--
-- 2. private.requirement_applies(requirement_id, close_model_id): true when the requirement
--    has no tags, else true only when the close model is one of its tags. A client without a
--    close model (4 legacy clients) sees only untagged requirements.
--
-- 3. client_requirements rows are still created for every requirement x client exactly as
--    before (no row churn). Applicability is computed on read, so changing a client's close
--    model or a requirement's tags hides or shows rows and keeps their statuses in history.
--    - public.client_requirements_scoped: client_requirements + applies (read only,
--      security_invoker, so the client_requirements RLS applies).
--    - public.close_model_checklists: per non-archived close model, the active requirements
--      that apply to it and the clients (visible to the caller) that have it.
--    - public.client_overview: stage_requirements_total/done, every assets_* column,
--      vsl_recorded and last_asset_update count only requirements that apply to the client.
--      Same columns, types and order (CREATE OR REPLACE), so am_operation_overview,
--      portfolio_performance_month_to_date, my_overdue_launches, capture_client_snapshots and
--      pipeline_series follow without changes.
--
-- 4. Auto-advance (trg_92_advance_client_stage): the approved requirement must also apply to
--    the client, and only applicable active requirements of the phase must be Approved.
--    A phase with no applicable requirements never auto-advances. Changing tags or a
--    client's close model never moves a client: only a status change can (as before).
--
-- 5. RPCs (admins only, 42501, like every Settings list since 0021; SECURITY DEFINER because
--    the tag table has no API write grants; the caller's role is checked first):
--    - set_requirement_close_models(p_requirement_id uuid, p_close_model_ids uuid[]) -> void
--      Replaces the tags of one active requirement. Empty array or NULL = applies to all.
--    - copy_close_model_requirements(p_target uuid, p_source uuid) -> integer
--      Tags p_target on every active requirement tagged with p_source; returns how many
--      requirements got the tag (idempotent).
--
-- 6. Close model required (trigger trg_01_require_close_model on clients):
--    - INSERT without close_model_id by a signed-in caller (auth.uid() set: web app, Claude
--      connector, import_clients) -> 23502 "Choose a close model. It decides the client's
--      checklist.". Writes with no signed-in user (migrations, maintenance, DB test fixtures)
--      are exempt.
--    - UPDATE from a close model to NULL, by anyone -> 23502 "The close model can't be
--      cleared.". The 4 legacy clients with NULL keep working until a close model is set.
--    - import_clients: a row without close_model_id -> 23502 "Row N: choose a close model. It
--      decides the client's checklist." (checked with the other row fields, before any row is
--      inserted).
--
-- Non-destructive: one new table, one helper, two views, two RPCs, one trigger; replaces
-- client_overview (same columns), advance_client_stage and import_clients. No data is
-- written: every requirement starts with no tags, so every client keeps its current checklist.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tags: public.stage_requirement_close_models
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.stage_requirement_close_models (
  requirement_id uuid NOT NULL REFERENCES public.stage_requirements(id) ON DELETE CASCADE,
  close_model_id uuid NOT NULL REFERENCES public.close_models(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (requirement_id, close_model_id)
);

COMMENT ON TABLE public.stage_requirement_close_models IS
  'Close models a stage requirement applies to. No rows = applies to every close model. Written only by set_requirement_close_models / copy_close_model_requirements. See docs/DATA_MODEL.md section 19.';

CREATE INDEX IF NOT EXISTS idx_stage_requirement_close_models_close_model
  ON public.stage_requirement_close_models (close_model_id);

ALTER TABLE public.stage_requirement_close_models ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.stage_requirement_close_models FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stage_requirement_close_models TO authenticated;
GRANT ALL ON public.stage_requirement_close_models TO service_role;

DROP POLICY IF EXISTS stage_requirement_close_models_select ON public.stage_requirement_close_models;
CREATE POLICY stage_requirement_close_models_select ON public.stage_requirement_close_models
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));

-- ---------------------------------------------------------------------------
-- 2. private.requirement_applies
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.requirement_applies(p_requirement_id uuid, p_close_model_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT NOT EXISTS (
           SELECT 1 FROM public.stage_requirement_close_models t
           WHERE t.requirement_id = p_requirement_id
         )
      OR EXISTS (
           SELECT 1 FROM public.stage_requirement_close_models t
           WHERE t.requirement_id = p_requirement_id AND t.close_model_id = p_close_model_id
         );
$$;

COMMENT ON FUNCTION private.requirement_applies(uuid, uuid) IS
  'True when the requirement has no close model tags, or the given close model is one of them (NULL close model: untagged requirements only). Since 0027.';

-- Used by the security_invoker views below, so signed-in users need EXECUTE.
REVOKE ALL ON FUNCTION private.requirement_applies(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.requirement_applies(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Views: client_requirements_scoped and close_model_checklists
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_requirements_scoped WITH (security_invoker = true) AS
SELECT cr.id,
       cr.client_id,
       cr.requirement_id,
       cr.status,
       cr.link,
       cr.notes,
       cr.status_changed_at,
       cr.created_at,
       cr.updated_at,
       private.requirement_applies(cr.requirement_id, c.close_model_id) AS applies
FROM public.client_requirements cr
JOIN public.clients c ON c.id = cr.client_id;

COMMENT ON VIEW public.client_requirements_scoped IS
  'client_requirements plus applies (the requirement applies to the client''s close model). Read only; write to client_requirements. Since 0027.';

REVOKE ALL ON public.client_requirements_scoped FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_requirements_scoped TO authenticated;
GRANT ALL ON public.client_requirements_scoped TO service_role;

CREATE OR REPLACE VIEW public.close_model_checklists WITH (security_invoker = true) AS
SELECT m.id AS close_model_id,
       (SELECT count(*)::integer
          FROM public.stage_requirements r
         WHERE r.archived_at IS NULL
           AND private.requirement_applies(r.id, m.id)) AS requirement_count,
       (SELECT count(*)::integer
          FROM public.clients c
         WHERE c.close_model_id = m.id) AS client_count
FROM public.close_models m
WHERE m.archived_at IS NULL;

COMMENT ON VIEW public.close_model_checklists IS
  'Per non-archived close model: active requirements that apply to it (tagged or untagged) and clients the caller can see with it (any status). Since 0027.';

REVOKE ALL ON public.close_model_checklists FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.close_model_checklists TO authenticated;
GRANT ALL ON public.close_model_checklists TO service_role;

-- ---------------------------------------------------------------------------
-- 4. client_overview: only applicable requirements count
-- ---------------------------------------------------------------------------
-- Live definition (read from the database) with one change: active_requirements keeps only
-- the requirements that apply to the client's close model. Every column keeps its name, type
-- and position.

CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
WITH active_requirements AS (
         SELECT cr.client_id,
            r.stage,
            r.legacy_asset,
            cr.status,
            cr.status_changed_at
           FROM public.client_requirements cr
             JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
             JOIN public.clients rc ON rc.id = cr.client_id
          WHERE private.requirement_applies(r.id, rc.close_model_id)
        ), asset_counts AS (
         SELECT a.client_id,
            count(*)::integer AS assets_total,
            count(*) FILTER (WHERE a.status = 'Approved'::public.asset_status)::integer AS assets_done,
            count(*) FILTER (WHERE a.status = 'In progress'::public.asset_status)::integer AS assets_in_progress,
            count(*) FILTER (WHERE a.status = 'Sent'::public.asset_status)::integer AS assets_sent,
            count(*) FILTER (WHERE a.status = 'Not approved'::public.asset_status)::integer AS assets_not_approved,
            count(*) FILTER (WHERE a.status = 'Not started'::public.asset_status)::integer AS assets_not_started,
            COALESCE(bool_or(a.legacy_asset = 'vsl_recorded'::public.client_asset AND a.status = 'Approved'::public.asset_status), false) AS vsl_recorded,
            max(a.status_changed_at) AS last_asset_update
           FROM active_requirements a
          GROUP BY a.client_id
        ), stage_counts AS (
         SELECT a.client_id,
            count(*)::integer AS stage_requirements_total,
            count(*) FILTER (WHERE a.status = 'Approved'::public.asset_status)::integer AS stage_requirements_done
           FROM active_requirements a
             JOIN public.clients c ON c.id = a.client_id AND c.phase = a.stage
          GROUP BY a.client_id
        ), tests AS (
         SELECT t.client_id,
            count(*)::integer AS ad_tests_total,
            count(*) FILTER (WHERE t.status = 'Live'::public.ad_test_status)::integer AS ad_tests_live,
            count(*) FILTER (WHERE t.status = 'Winner'::public.ad_test_status)::integer AS ad_tests_winners
           FROM public.ad_test_runs t
          GROUP BY t.client_id
        ), base AS (
         SELECT c.id AS client_id,
            c.name,
            c.business,
            COALESCE(cpu.full_name, cp.name) AS client_partner,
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
                CASE
                    WHEN c.phase = 'Paused'::public.client_phase THEN NULL::integer
                    ELSE array_position(enum_range(NULL::public.client_phase), c.phase)
                END AS stage_number,
            COALESCE(ac.assets_total, 0) AS assets_total,
            COALESCE(ac.assets_done, 0) AS assets_done,
            COALESCE(ac.assets_in_progress, 0) AS assets_in_progress,
            COALESCE(ac.assets_sent, 0) AS assets_sent,
            COALESCE(ac.assets_not_approved, 0) AS assets_not_approved,
            COALESCE(ac.assets_not_started, 0) AS assets_not_started,
            COALESCE(ac.vsl_recorded, false) AS vsl_recorded,
            ac.last_asset_update,
            COALESCE(t.ad_tests_total, 0) AS ad_tests_total,
            COALESCE(t.ad_tests_live, 0) AS ad_tests_live,
            COALESCE(t.ad_tests_winners, 0) AS ad_tests_winners,
            c.phase = 'Paused'::public.client_phase OR s.behavior = 'Paused'::public.client_status AS is_paused,
            s.behavior = 'Churn'::public.client_status AS is_churned,
            private.business_today() - private.business_date(c.last_update) AS days_since_update,
            COALESCE(m.report_count, 0) AS mtd_report_count,
            m.covered_from AS mtd_covered_from,
            m.covered_to AS mtd_covered_to,
            COALESCE(m.covered_days, 0) AS mtd_covered_days,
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
            COALESCE(sc.stage_requirements_total, 0) AS stage_requirements_total,
            COALESCE(sc.stage_requirements_done, 0) AS stage_requirements_done,
            c.onboarding_started_at,
            c.stage_entered_at,
            private.business_today() - private.business_date(c.stage_entered_at) AS days_in_stage,
            c.client_partner_user_id,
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
        ), flags AS (
         SELECT base.client_id,
            base.name,
            base.business,
            base.client_partner,
            base.assigned_am_id,
            base.status_id,
            base.status_key,
            base.status_name,
            base.status_color,
            base.status_behavior,
            base.offer,
            base.onboarding_form,
            base.ticket,
            base.close_model,
            base.monthly_ad_budget,
            base.crm,
            base.website_platform,
            base.ad_account_id,
            base.phase,
            base.missing_from_client,
            base.next_step,
            base.links,
            base.notes,
            base.last_update,
            base.created_at,
            base.updated_at,
            base.stage_number,
            base.assets_total,
            base.assets_done,
            base.assets_in_progress,
            base.assets_sent,
            base.assets_not_approved,
            base.assets_not_started,
            base.vsl_recorded,
            base.last_asset_update,
            base.ad_tests_total,
            base.ad_tests_live,
            base.ad_tests_winners,
            base.is_paused,
            base.is_churned,
            base.days_since_update,
            base.mtd_report_count,
            base.mtd_covered_from,
            base.mtd_covered_to,
            base.mtd_covered_days,
            base.mtd_spend,
            base.mtd_impressions,
            base.mtd_clicks,
            base.mtd_leads,
            base.mtd_booked_calls,
            base.mtd_ctr,
            base.mtd_cpc,
            base.mtd_cpl,
            base.mtd_cost_per_booked_call,
            base.client_partner_id,
            base.niche_id,
            base.niche_name,
            base.mtd_page_views,
            base.mtd_sales,
            base.mtd_revenue,
            base.mtd_connect_rate,
            base.mtd_cost_per_sale,
            base.mtd_roas,
            base.mtd_opt_in_rate,
            base.mtd_booking_rate,
            base.mtd_close_rate,
            base.close_model_id,
            base.close_model_name,
            base.crm_id,
            base.crm_name,
            base.stage_requirements_total,
            base.stage_requirements_done,
            base.onboarding_started_at,
            base.stage_entered_at,
            base.days_in_stage,
            base.client_partner_user_id,
            base.expected_launch_date,
            base.launched_on,
            base.is_paused OR base.is_churned AS is_inactive,
            NOT base.is_churned AS in_pipeline,
            NOT (base.is_paused OR base.is_churned) AND COALESCE(base.stage_number, 0) >= 5 AS ads_live,
            NOT (base.is_paused OR base.is_churned) AND base.days_since_update >= private.stall_days() AS is_stalled
           FROM base
        ), reasons AS (
         SELECT flags.client_id,
            flags.name,
            flags.business,
            flags.client_partner,
            flags.assigned_am_id,
            flags.status_id,
            flags.status_key,
            flags.status_name,
            flags.status_color,
            flags.status_behavior,
            flags.offer,
            flags.onboarding_form,
            flags.ticket,
            flags.close_model,
            flags.monthly_ad_budget,
            flags.crm,
            flags.website_platform,
            flags.ad_account_id,
            flags.phase,
            flags.missing_from_client,
            flags.next_step,
            flags.links,
            flags.notes,
            flags.last_update,
            flags.created_at,
            flags.updated_at,
            flags.stage_number,
            flags.assets_total,
            flags.assets_done,
            flags.assets_in_progress,
            flags.assets_sent,
            flags.assets_not_approved,
            flags.assets_not_started,
            flags.vsl_recorded,
            flags.last_asset_update,
            flags.ad_tests_total,
            flags.ad_tests_live,
            flags.ad_tests_winners,
            flags.is_paused,
            flags.is_churned,
            flags.days_since_update,
            flags.mtd_report_count,
            flags.mtd_covered_from,
            flags.mtd_covered_to,
            flags.mtd_covered_days,
            flags.mtd_spend,
            flags.mtd_impressions,
            flags.mtd_clicks,
            flags.mtd_leads,
            flags.mtd_booked_calls,
            flags.mtd_ctr,
            flags.mtd_cpc,
            flags.mtd_cpl,
            flags.mtd_cost_per_booked_call,
            flags.client_partner_id,
            flags.niche_id,
            flags.niche_name,
            flags.mtd_page_views,
            flags.mtd_sales,
            flags.mtd_revenue,
            flags.mtd_connect_rate,
            flags.mtd_cost_per_sale,
            flags.mtd_roas,
            flags.mtd_opt_in_rate,
            flags.mtd_booking_rate,
            flags.mtd_close_rate,
            flags.close_model_id,
            flags.close_model_name,
            flags.crm_id,
            flags.crm_name,
            flags.stage_requirements_total,
            flags.stage_requirements_done,
            flags.onboarding_started_at,
            flags.stage_entered_at,
            flags.days_in_stage,
            flags.client_partner_user_id,
            flags.expected_launch_date,
            flags.launched_on,
            flags.is_inactive,
            flags.in_pipeline,
            flags.ads_live,
            flags.is_stalled,
            ARRAY[]::text[] AS attention_reasons
           FROM flags
        )
 SELECT client_id,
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
        CASE
            WHEN stage_number IS NULL THEN NULL::integer
            ELSE round(stage_number::numeric * 100.0 / 7::numeric)::integer
        END AS stage_pct,
    assets_total,
    assets_done,
    assets_in_progress,
    assets_sent,
    assets_not_approved,
    assets_not_started,
        CASE
            WHEN assets_total > 0 THEN round(assets_done::numeric * 100.0 / assets_total::numeric)::integer
            ELSE 0
        END AS assets_pct,
    vsl_recorded,
    last_asset_update,
    ad_tests_total,
    ad_tests_live,
    ad_tests_winners,
    is_paused,
    is_churned,
    is_inactive,
    in_pipeline,
        CASE
            WHEN is_churned THEN NULL::public.client_phase
            WHEN is_paused THEN 'Paused'::public.client_phase
            ELSE phase
        END AS pipeline_column,
    ads_live,
    in_pipeline AND NOT is_paused AND NOT ads_live AS is_building,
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
    expected_launch_date,
    launched_on,
        CASE
            WHEN launched_on IS NOT NULL THEN 'launched'::text
            WHEN expected_launch_date IS NULL THEN 'no_date'::text
            WHEN private.business_today() > expected_launch_date THEN 'overdue'::text
            ELSE 'on_track'::text
        END AS launch_status,
        CASE
            WHEN launched_on IS NULL AND private.business_today() > expected_launch_date THEN private.business_today() - expected_launch_date
            ELSE 0
        END AS days_overdue
   FROM reasons;

-- ---------------------------------------------------------------------------
-- 5. Auto-advance: only applicable requirements
-- ---------------------------------------------------------------------------
-- Live definition (0014b) with two changes: the approved requirement must apply to the
-- client (condition 1) and only applicable active requirements of the phase must be
-- Approved (condition 2). Condition 1 needs at least one applicable requirement in the
-- phase, so a phase with none never auto-advances.

CREATE OR REPLACE FUNCTION private.advance_client_stage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target uuid;
  req public.stage_requirements%ROWTYPE;
  current_phase public.client_phase;
  client_close_model uuid;
  phases public.client_phase[] := enum_range(NULL::public.client_phase);
  next_phase public.client_phase;
BEGIN
  FOR target IN
    SELECT DISTINCT n.client_id
    FROM new_rows n
    JOIN old_rows o ON o.id = n.id
    WHERE n.status = 'Approved' AND o.status IS DISTINCT FROM 'Approved'
  LOOP
    SELECT c.phase, c.close_model_id INTO current_phase, client_close_model
    FROM public.clients c WHERE c.id = target FOR UPDATE;
    IF current_phase IS NULL OR current_phase IN ('Scale', 'Paused') THEN
      CONTINUE;
    END IF;
    SELECT r.* INTO req
    FROM new_rows n
    JOIN old_rows o ON o.id = n.id
    JOIN public.stage_requirements r ON r.id = n.requirement_id
    WHERE n.client_id = target
      AND n.status = 'Approved' AND o.status IS DISTINCT FROM 'Approved'
      AND r.archived_at IS NULL
      AND r.stage = current_phase
      AND private.requirement_applies(r.id, client_close_model)
    ORDER BY r.sort_order, r.name
    LIMIT 1;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.client_requirements cr
      JOIN public.stage_requirements r ON r.id = cr.requirement_id
      WHERE cr.client_id = target
        AND r.stage = current_phase
        AND r.archived_at IS NULL
        AND cr.status <> 'Approved'
        AND private.requirement_applies(r.id, client_close_model)
    ) THEN
      CONTINUE;
    END IF;
    next_phase := phases[array_position(phases, current_phase) + 1];
    IF next_phase IS NULL OR next_phase = 'Paused' THEN
      CONTINUE;
    END IF;
    PERFORM set_config('app.auto_phase_change', jsonb_build_object(
      'requirement_id', req.id, 'requirement', req.name, 'stage', req.stage
    )::text, true);
    UPDATE public.clients SET phase = next_phase WHERE id = target;
    PERFORM set_config('app.auto_phase_change', '', true);
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.advance_client_stage() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. RPCs: set_requirement_close_models and copy_close_model_requirements
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER because the tag table has no API write grants; each RPC checks the
-- caller's role first (admins only, like every Settings list since 0021). Neither touches
-- clients or client_requirements, so neither moves a client.

-- Replaces the tags of one active requirement. Empty array or NULL = applies to every close
-- model (every tag removed). Otherwise the requirement applies only to the given close
-- models, which must exist and not be archived (repeats count once). Tags of close models
-- archived since they were set are kept when a non-empty list is saved (the Settings screen
-- lists only non-archived close models), so clients that still have an archived close model
-- keep their checklist.
CREATE OR REPLACE FUNCTION public.set_requirement_close_models(p_requirement_id uuid, p_close_model_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  wanted uuid[];
  req_archived timestamptz;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage stage requirements.' USING ERRCODE = '42501';
  END IF;
  SELECT r.archived_at INTO req_archived
  FROM public.stage_requirements r WHERE r.id = p_requirement_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Requirement not found.' USING ERRCODE = '22023';
  END IF;
  IF req_archived IS NOT NULL THEN
    RAISE EXCEPTION 'This requirement is archived. Restore it before choosing close models.' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT u.id), '{}') INTO wanted
  FROM unnest(coalesce(p_close_model_ids, '{}'::uuid[])) AS u(id);

  IF cardinality(wanted) = 0 THEN
    DELETE FROM public.stage_requirement_close_models t WHERE t.requirement_id = p_requirement_id;
    RETURN;
  END IF;

  IF array_position(wanted, NULL) IS NOT NULL OR EXISTS (
    SELECT 1 FROM unnest(wanted) AS u(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.close_models m WHERE m.id = u.id AND m.archived_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'Close model is not in the list or is archived.' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.stage_requirement_close_models t
  USING public.close_models m
  WHERE t.requirement_id = p_requirement_id
    AND m.id = t.close_model_id
    AND m.archived_at IS NULL
    AND NOT (t.close_model_id = ANY (wanted));

  INSERT INTO public.stage_requirement_close_models (requirement_id, close_model_id)
  SELECT p_requirement_id, u.id FROM unnest(wanted) AS u(id)
  ON CONFLICT (requirement_id, close_model_id) DO NOTHING;
END;
$$;

-- Adds p_target to every active requirement tagged with p_source (untagged requirements
-- already apply to every close model). Idempotent; returns how many requirements got the tag.
-- Both close models must exist and not be archived.
CREATE OR REPLACE FUNCTION public.copy_close_model_requirements(p_target uuid, p_source uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  added integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage stage requirements.' USING ERRCODE = '42501';
  END IF;
  IF p_target IS NULL OR p_source IS NULL OR EXISTS (
    SELECT 1 FROM unnest(ARRAY[p_target, p_source]) AS u(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.close_models m WHERE m.id = u.id AND m.archived_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'Close model is not in the list or is archived.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.stage_requirement_close_models (requirement_id, close_model_id)
  SELECT t.requirement_id, p_target
  FROM public.stage_requirement_close_models t
  JOIN public.stage_requirements r ON r.id = t.requirement_id AND r.archived_at IS NULL
  WHERE t.close_model_id = p_source
  ON CONFLICT (requirement_id, close_model_id) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END;
$$;

REVOKE ALL ON FUNCTION public.set_requirement_close_models(uuid, uuid[]),
  public.copy_close_model_requirements(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_requirement_close_models(uuid, uuid[]),
  public.copy_close_model_requirements(uuid, uuid)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Close model required on new clients, never cleared
-- ---------------------------------------------------------------------------
-- 23502 (not_null_violation) for both. The insert rule applies to signed-in callers
-- (auth.uid() set), which covers the web app, the Claude connector and import_clients
-- (SECURITY DEFINER, so current_user is not 'authenticated' there). Writes without a user
-- (migrations, maintenance, DB test fixtures) are exempt. Clearing is refused for everyone.

CREATE OR REPLACE FUNCTION private.require_client_close_model()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.close_model_id IS NULL AND (SELECT auth.uid()) IS NOT NULL THEN
      RAISE EXCEPTION 'Choose a close model. It decides the client''s checklist.' USING ERRCODE = '23502';
    END IF;
  ELSIF OLD.close_model_id IS NOT NULL AND NEW.close_model_id IS NULL THEN
    RAISE EXCEPTION 'The close model can''t be cleared.' USING ERRCODE = '23502';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.require_client_close_model() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_require_close_model ON public.clients;
CREATE TRIGGER trg_01_require_close_model
BEFORE INSERT OR UPDATE OF close_model_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.require_client_close_model();

-- ---------------------------------------------------------------------------
-- 8. import_clients: close model required per row
-- ---------------------------------------------------------------------------
-- Live definition with one change: a row without close_model_id fails with
-- 23502 "Row N: choose a close model. It decides the client's checklist." before any row
-- is inserted. Same signature, so the grants stay.

CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
 RETURNS TABLE(source_row integer, client_id uuid, client_name text, business text, outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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
  IF actor.role NOT IN ('admin', 'manager', 'media_buyer') THEN
    RAISE EXCEPTION 'Only admins, managers and Media Buyers can import clients.' USING ERRCODE = '42501';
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
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role IN ('admin', 'manager', 'media_buyer')) THEN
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
    IF nullif(btrim(item->>'close_model_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: choose a close model. It decides the client''s checklist.', row_value
        USING ERRCODE = '23502';
    ELSE
      IF btrim(item->>'close_model_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.close_models m
           WHERE m.id = btrim(item->>'close_model_id')::uuid AND m.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: close model is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'crm_id'), '') IS NOT NULL THEN
      IF btrim(item->>'crm_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.crms r
           WHERE r.id = btrim(item->>'crm_id')::uuid AND r.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: CRM is not in the list or is archived.', row_value USING ERRCODE = '23503';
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
      name, business, assigned_am_id, client_partner_id, niche_id, close_model_id, crm_id, offer,
      status_id, onboarding_form, ticket, close_model, monthly_ad_budget, crm, website_platform,
      ad_account_id, phase, missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner_id'), '')::uuid,
      nullif(btrim(item->>'niche_id'), '')::uuid,
      nullif(btrim(item->>'close_model_id'), '')::uuid,
      nullif(btrim(item->>'crm_id'), '')::uuid,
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

-- ---------------------------------------------------------------------------
-- 9. Realtime
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
      AND tablename = 'stage_requirement_close_models'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.stage_requirement_close_models;
  END IF;
END;
$$;

COMMIT;

-- PostgREST reloads its schema cache on DDL; if not: NOTIFY pgrst, 'reload schema';
--
-- Verification (read-only):
-- SELECT count(*) FROM public.stage_requirement_close_models;  -- 0 right after the migration
-- SELECT * FROM public.close_model_checklists;                  -- requirement_count = active requirements
-- SELECT count(*) FILTER (WHERE NOT applies) FROM public.client_requirements_scoped;  -- 0
-- SELECT client_id, stage_requirements_done, stage_requirements_total, assets_done, assets_total
--   FROM public.client_overview;  -- same numbers as before the migration
