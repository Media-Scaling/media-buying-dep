-- 0028 - Faster "applies to this close model" reads
--
-- Fix release (app speed). Since 0027 three views called private.requirement_applies() once per
-- row. Each call reads the tag table again under RLS, so the Requirements grid took about 85 ms
-- of database time instead of 2 ms, on every read of Today, Requirements and search.
--
-- The views now read the tags once and join them. Same rule, same rows, same columns, types and
-- order: a requirement without tags applies to every close model; a tagged one only to its close
-- models (a client without a close model gets untagged requirements only).
--
-- private.requirement_applies() stays: the auto-advance trigger uses it for one client at a time.
-- Non-destructive: replaces three views, writes no data. Grants are kept by CREATE OR REPLACE.

BEGIN;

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
       (tg.requirement_id IS NULL
         OR coalesce(c.close_model_id = ANY (tg.close_model_ids), false)) AS applies
FROM public.client_requirements cr
JOIN public.clients c ON c.id = cr.client_id
LEFT JOIN (
  SELECT t.requirement_id, array_agg(t.close_model_id) AS close_model_ids
  FROM public.stage_requirement_close_models t
  GROUP BY t.requirement_id
) tg ON tg.requirement_id = cr.requirement_id;

CREATE OR REPLACE VIEW public.close_model_checklists WITH (security_invoker = true) AS
WITH requirement_tags AS (
  SELECT r.id, array_agg(t.close_model_id) FILTER (WHERE t.close_model_id IS NOT NULL) AS close_model_ids
  FROM public.stage_requirements r
  LEFT JOIN public.stage_requirement_close_models t ON t.requirement_id = r.id
  WHERE r.archived_at IS NULL
  GROUP BY r.id
)
SELECT m.id AS close_model_id,
       (SELECT count(*)::integer
          FROM requirement_tags tg
         WHERE tg.close_model_ids IS NULL OR m.id = ANY (tg.close_model_ids)) AS requirement_count,
       (SELECT count(*)::integer
          FROM public.clients c
         WHERE c.close_model_id = m.id) AS client_count
FROM public.close_models m
WHERE m.archived_at IS NULL;

-- Definition of 0027 with one change: active_requirements joins the tags instead of calling
-- private.requirement_applies() per row.
CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
WITH requirement_tags AS (
         SELECT t.requirement_id,
            array_agg(t.close_model_id) AS close_model_ids
           FROM public.stage_requirement_close_models t
          GROUP BY t.requirement_id
        ), active_requirements AS (
         SELECT cr.client_id,
            r.stage,
            r.legacy_asset,
            cr.status,
            cr.status_changed_at
           FROM public.client_requirements cr
             JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
             JOIN public.clients rc ON rc.id = cr.client_id
             LEFT JOIN requirement_tags tg ON tg.requirement_id = r.id
          WHERE tg.requirement_id IS NULL OR rc.close_model_id = ANY (tg.close_model_ids)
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

COMMIT;
