-- Media Buying Hub V18.2 — inactive accounts leave every indicator
--
-- A client whose status behavior is "Inactive" (enum value 'Sleeping', e.g. the
-- custom status "Offload") is not being worked actively. From this version on:
--   * client_risk_overview.risk_score is 0 for inactive accounts, and the view
--     exposes is_inactive so the app can filter without re-deriving the rule;
--   * am_operation_overview only aggregates active accounts (clients_sleeping
--     stays as an informational count).
--
-- Idempotent: safe to run more than once.

BEGIN;

CREATE OR REPLACE VIEW public.client_risk_overview
WITH (security_invoker = true)
AS
WITH latest_report AS (
  SELECT DISTINCT ON (report.client_id)
    report.client_id,
    report.period,
    report.period_end,
    report.spend,
    report.roas
  FROM public.performance_reports report
  ORDER BY
    report.client_id,
    report.period_end DESC,
    report.period DESC,
    report.updated_at DESC
),
open_commitments AS (
  SELECT
    commitment.client_id,
    count(*)::int AS open_count,
    count(*) FILTER (WHERE commitment.due_date < current_date)::int AS overdue_count
  FROM public.client_commitments commitment
  WHERE commitment.status IN ('New Handoff', 'In Progress')
  GROUP BY commitment.client_id
)
SELECT
  client.id AS client_id,
  client.name,
  client.status,
  client.priority,
  client.assigned_am_id,
  coalesce(progress.current_phase, 1) AS current_phase,
  coalesce(progress.done_count, 0) AS checklist_done,
  coalesce(progress.total_count, 0) AS checklist_total,
  (
    now()::date
    - coalesce(progress.last_checklist_update, client.updated_at)::date
  ) AS days_since_movement,
  coalesce(test_slots.products_filled, 0) AS products_filled,
  coalesce(test_slots.funnels_shipped, 0) AS funnels_shipped,
  coalesce(test_slots.fully_launched, 0) AS fully_launched,
  coalesce(test_slots.stuck_in_qa, 0) AS stuck_in_qa,
  coalesce(test_slots.overdue_slots, 0) AS overdue_slots,
  coalesce(test_slots.slots_due_soon, 0) AS due_soon_slots,
  coalesce(open_commitments.open_count, 0) AS open_commitments,
  coalesce(open_commitments.overdue_count, 0) AS overdue_commitments,
  latest_report.roas AS latest_roas,
  latest_report.spend AS latest_spend,
  latest_report.period AS latest_period,
  (
    -- Inactive accounts (status behavior 'Sleeping') are not worked actively,
    -- so they never carry risk into dashboards, rankings or team totals.
    CASE WHEN client.status = 'Sleeping' THEN 0 ELSE 1 END
    * (
    coalesce(test_slots.overdue_slots, 0) * 3
    + coalesce(open_commitments.overdue_count, 0) * 3
    + CASE
        WHEN client.action_due_date < current_date
         AND (
           coalesce(btrim(client.next_action), '') <> ''
           OR (
             client.status NOT IN ('Live', 'Sleeping')
             AND coalesce(btrim(pending_item.item_text), '') <> ''
           )
         )
        THEN 3
        ELSE 0
      END
    + coalesce(test_slots.stuck_in_qa, 0) * 2
    + CASE
        WHEN latest_report.roas IS NOT NULL AND latest_report.roas < 3 THEN 2
        ELSE 0
      END
    + CASE client.priority
        WHEN 'Critical' THEN 2
        WHEN 'High' THEN 1
        ELSE 0
      END
    + CASE
        WHEN client.status IN ('Start', 'Onboarding')
         AND coalesce(progress.done_count, 0) < coalesce(progress.total_count, 0)
         AND coalesce(progress.last_checklist_update, client.updated_at)
           < now() - interval '14 days'
        THEN 2
        ELSE 0
      END
    + CASE
        WHEN coalesce(test_slots.products_filled, 0) = 0 THEN 1
        ELSE 0
      END
    )
  )::int AS risk_score,
  CASE
    WHEN client.status = 'Live' THEN 'Live'
    WHEN client.status = 'Sleeping' THEN 'Sleeping'
    WHEN coalesce(progress.total_count, 0) > 0
     AND coalesce(progress.done_count, 0) >= coalesce(progress.total_count, 0)
      THEN 'Ready to launch'
    ELSE CASE pending_item.operational_stage_key::text
      WHEN 'pending_access' THEN 'Pending access'
      WHEN 'product_definition' THEN 'Product and test definition'
      WHEN 'page_building' THEN 'Page building'
      WHEN 'technical_qa' THEN 'Technical QA'
      WHEN 'creative_production' THEN 'Creative production'
      WHEN 'campaign_setup' THEN 'Campaign setup'
      WHEN 'ready_to_launch' THEN 'Ready to launch'
      WHEN 'launch_verification' THEN 'Launch verification'
      ELSE 'Needs review'
    END
  END AS operational_stage,
  pending_item.item_text AS current_checklist_item,
  client.next_action,
  client.waiting_on,
  client.action_due_date,
  client.blocker_notes,
  client.operational_updated_at,
  (
    client.action_due_date < current_date
    AND (
      coalesce(btrim(client.next_action), '') <> ''
      OR (
        client.status NOT IN ('Live', 'Sleeping')
        AND coalesce(btrim(pending_item.item_text), '') <> ''
      )
    )
  ) AS action_overdue,
  pending_item.operational_stage_key AS current_operational_stage_key,
  client.status_id,
  (client.status = 'Sleeping') AS is_inactive
FROM public.clients client
LEFT JOIN public.client_progress progress ON progress.client_id = client.id
LEFT JOIN public.client_test_slot_summary test_slots ON test_slots.client_id = client.id
LEFT JOIN open_commitments ON open_commitments.client_id = client.id
LEFT JOIN latest_report ON latest_report.client_id = client.id
LEFT JOIN LATERAL (
  SELECT
    template_item.phase_number,
    template_item.item_order,
    template_item.item_text,
    template_item.operational_stage_key
  FROM public.client_checklist_items client_item
  JOIN public.checklist_template_items template_item
    ON template_item.id = client_item.template_item_id
   AND template_item.is_active
  WHERE client_item.client_id = client.id
    AND client_item.retired_at IS NULL
    AND client_item.status = 'Pendente'
  ORDER BY template_item.phase_number, template_item.item_order
  LIMIT 1
) pending_item ON true;

GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

CREATE OR REPLACE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT
  r.assigned_am_id AS am_id,
  -- Every indicator below counts active accounts only. clients_sleeping is kept
  -- as an informational count of inactive accounts in the portfolio.
  count(*) FILTER (WHERE r.status <> 'Sleeping')::int AS clients,
  count(*) FILTER (WHERE r.status = 'Start')::int AS clients_start,
  count(*) FILTER (WHERE r.status = 'Onboarding')::int AS clients_onboarding,
  count(*) FILTER (WHERE r.status = 'Live')::int AS clients_live,
  count(*) FILTER (WHERE r.status = 'Sleeping')::int AS clients_sleeping,
  count(*) FILTER (WHERE r.status <> 'Sleeping' AND r.priority = 'Critical')::int AS clients_critical,
  count(*) FILTER (WHERE r.status <> 'Sleeping' AND r.priority = 'High')::int AS clients_high,
  coalesce(sum(r.checklist_done) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS checklist_done,
  coalesce(sum(r.checklist_total) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS checklist_total,
  coalesce(sum(r.products_filled) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS tests_running,
  coalesce(sum(r.funnels_shipped) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS funnels_shipped,
  coalesce(sum(r.fully_launched) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS fully_launched,
  coalesce(sum(r.stuck_in_qa) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS stuck_in_qa,
  coalesce(sum(r.overdue_slots) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS overdue_slots,
  coalesce(sum(r.due_soon_slots) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS due_soon_slots,
  coalesce(sum(r.open_commitments) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS open_commitments,
  coalesce(sum(r.overdue_commitments) FILTER (WHERE r.status <> 'Sleeping'), 0)::int AS overdue_commitments,
  count(*) FILTER (WHERE r.status <> 'Sleeping' AND r.products_filled = 0)::int AS clients_zero_tests,
  count(*) FILTER (
    WHERE r.status <> 'Sleeping' AND r.latest_roas IS NOT NULL AND r.latest_roas < 3
  )::int AS clients_below_roas,
  count(*) FILTER (WHERE r.status <> 'Sleeping' AND r.latest_period IS NULL)::int AS clients_no_report,
  count(*) FILTER (
    WHERE r.status IN ('Start', 'Onboarding') AND r.current_phase < 10 AND r.days_since_movement >= 14
  )::int AS clients_stale,
  coalesce(sum(r.latest_spend) FILTER (WHERE r.status <> 'Sleeping'), 0)::numeric AS spend,
  coalesce(sum(r.latest_spend * r.latest_roas) FILTER (WHERE r.status <> 'Sleeping'), 0)::numeric AS revenue_est
FROM public.client_risk_overview r
WHERE public.is_manager() OR auth.role() = 'service_role'
GROUP BY r.assigned_am_id;

GRANT SELECT ON public.am_operation_overview TO authenticated;
GRANT ALL ON public.am_operation_overview TO service_role;

COMMIT;

-- Verification: every value should be true.
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_risk_overview'
      AND column_name = 'is_inactive'
  ) AS risk_view_exposes_is_inactive,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview
    WHERE status = 'Sleeping' AND risk_score <> 0
  ) AS inactive_accounts_carry_no_risk,
  pg_get_viewdef('public.am_operation_overview'::regclass)
    ILIKE '%Sleeping%' AS team_overview_excludes_inactive;
