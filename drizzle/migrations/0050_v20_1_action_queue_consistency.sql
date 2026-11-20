-- V20.1: keep the Action Queue, client profile and dashboard on one operational truth.
-- Live accounts can still have launch-verification work; inactive accounts never create work.

CREATE OR REPLACE VIEW public.client_risk_overview
WITH (security_invoker = true)
AS
WITH open_commitments AS (
  SELECT
    commitment.client_id,
    count(*)::int AS open_count,
    count(*) FILTER (WHERE commitment.due_date < current_date)::int AS overdue_count
  FROM public.client_commitments commitment
  WHERE commitment.status IN ('New Handoff', 'In Progress')
  GROUP BY commitment.client_id
),
test_slot_activity AS (
  SELECT
    slot.client_id,
    max(slot.updated_at) AS last_test_slot_update
  FROM public.client_test_slots slot
  GROUP BY slot.client_id
)
SELECT
  client.id AS client_id,
  client.name,
  client.status,
  client.priority,
  client.assigned_am_id,
  coalesce(pending_item.phase_order, progress.current_phase, 1) AS current_phase,
  coalesce(progress.done_count, 0) AS checklist_done,
  coalesce(progress.total_count, 0) AS checklist_total,
  greatest(0, now()::date - movement.last_meaningful_movement::date) AS days_since_movement,
  coalesce(test_slots.products_filled, 0) AS products_filled,
  coalesce(test_slots.funnels_shipped, 0) AS funnels_shipped,
  coalesce(test_slots.fully_launched, 0) AS fully_launched,
  coalesce(test_slots.stuck_in_qa, 0) AS stuck_in_qa,
  coalesce(test_slots.overdue_slots, 0) AS overdue_slots,
  coalesce(test_slots.slots_due_soon, 0) AS due_soon_slots,
  coalesce(open_commitments.open_count, 0) AS open_commitments,
  coalesce(open_commitments.overdue_count, 0) AS overdue_commitments,
  performance.roas AS latest_roas,
  performance.spend AS latest_spend,
  performance.covered_from AS latest_period,
  (
    CASE WHEN client.status = 'Sleeping' THEN 0 ELSE 1 END
    * (
      coalesce(test_slots.overdue_slots, 0) * 3
      + coalesce(open_commitments.overdue_count, 0) * 3
      + CASE
          WHEN client.action_due_date < current_date
           AND (
             coalesce(btrim(client.next_action), '') <> ''
             OR coalesce(btrim(pending_item.item_text), '') <> ''
           )
          THEN 3
          ELSE 0
        END
      + CASE
          WHEN client.action_due_date = current_date
           AND (
             coalesce(btrim(client.next_action), '') <> ''
             OR coalesce(btrim(pending_item.item_text), '') <> ''
           )
          THEN 1
          ELSE 0
        END
      + coalesce(test_slots.stuck_in_qa, 0) * 2
      + CASE
          WHEN performance.roas IS NOT NULL AND performance.roas < 3 THEN 2
          ELSE 0
        END
      + CASE client.priority
          WHEN 'Critical' THEN 2
          WHEN 'High' THEN 1
          ELSE 0
        END
      + CASE
          WHEN coalesce(btrim(pending_item.item_text), '') <> ''
           AND movement.last_meaningful_movement < now() - interval '14 days'
          THEN 2
          ELSE 0
        END
      + CASE WHEN coalesce(test_slots.products_filled, 0) = 0 THEN 1 ELSE 0 END
    )
  )::int AS risk_score,
  CASE
    WHEN client.status = 'Sleeping' THEN 'Sleeping'
    WHEN coalesce(progress.total_count, 0) > 0
     AND coalesce(progress.done_count, 0) >= coalesce(progress.total_count, 0)
      THEN CASE WHEN client.status = 'Live' THEN 'Live' ELSE 'Ready to launch' END
    WHEN coalesce(btrim(pending_item.item_text), '') <> '' THEN
      CASE pending_item.operational_stage_key::text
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
    WHEN client.status = 'Live' THEN 'Live'
    ELSE 'Needs review'
  END AS operational_stage,
  pending_item.item_text AS current_checklist_item,
  client.next_action,
  client.waiting_on,
  client.action_due_date,
  client.blocker_notes,
  client.operational_updated_at,
  (
    client.status <> 'Sleeping'
    AND client.action_due_date < current_date
    AND (
      coalesce(btrim(client.next_action), '') <> ''
      OR coalesce(btrim(pending_item.item_text), '') <> ''
    )
  ) AS action_overdue,
  pending_item.operational_stage_key AS current_operational_stage_key,
  client.status_id,
  (client.status = 'Sleeping') AS is_inactive,
  pending_item.phase_key AS current_phase_key,
  pending_item.phase_name AS current_phase_name,
  pending_item.phase_order AS current_phase_order,
  client.checklist_template_version_id,
  test_slots.next_launch_deadline,
  test_slots.last_launch_date,
  performance.revenue AS latest_revenue,
  performance.covered_to AS latest_period_end
FROM public.clients client
LEFT JOIN public.client_progress progress ON progress.client_id = client.id
LEFT JOIN public.client_test_slot_summary test_slots ON test_slots.client_id = client.id
LEFT JOIN test_slot_activity ON test_slot_activity.client_id = client.id
LEFT JOIN open_commitments ON open_commitments.client_id = client.id
LEFT JOIN public.client_performance_month_to_date performance
  ON performance.client_id = client.id
CROSS JOIN LATERAL (
  SELECT greatest(
    client.updated_at,
    coalesce(progress.last_checklist_update, client.updated_at),
    coalesce(client.operational_updated_at, client.updated_at),
    coalesce(test_slot_activity.last_test_slot_update, client.updated_at)
  ) AS last_meaningful_movement
) movement
LEFT JOIN LATERAL (
  SELECT
    phase.phase_key,
    phase.phase_name,
    phase.phase_order,
    template_item.item_order,
    template_item.item_text,
    template_item.operational_stage_key
  FROM public.client_checklist_items client_item
  JOIN public.checklist_template_items template_item
    ON template_item.id = client_item.template_item_id
   AND template_item.is_active
  JOIN public.checklist_template_phases phase
    ON phase.id = template_item.phase_id
   AND phase.is_active
  WHERE client_item.client_id = client.id
    AND client_item.retired_at IS NULL
    AND client_item.excluded_at IS NULL
    AND client_item.status = 'Pendente'
  ORDER BY phase.phase_order, template_item.item_order
  LIMIT 1
) pending_item ON true;

GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

-- Verification: this migration should return one row with every column = true.
SELECT
  pg_get_viewdef('public.client_risk_overview'::regclass, true)
    ILIKE '%COALESCE(client.operational_updated_at, client.updated_at)%'
      AS operational_changes_count_as_movement,
  pg_get_viewdef('public.client_risk_overview'::regclass, true)
    ILIKE '%COALESCE(test_slot_activity.last_test_slot_update, client.updated_at)%'
      AS test_slots_count_as_movement,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview risk
    WHERE risk.status = 'Live'
      AND risk.current_checklist_item IS NOT NULL
      AND risk.operational_stage = 'Live'
  ) AS live_pending_work_is_visible,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview risk
    WHERE risk.status = 'Sleeping'
      AND (risk.action_overdue OR risk.risk_score <> 0)
  ) AS inactive_work_is_suppressed;
