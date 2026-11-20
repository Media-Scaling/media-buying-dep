-- Media Buying Hub V17.2 — durable checklist operational stages
--
-- Stores the operational meaning of every checklist item explicitly. The
-- Operation queue no longer depends on phase numbers or task wording, so
-- managers can safely rename and reorder checklist content.
--
-- Apply after 0035_v17_1_account_operations.sql.

BEGIN;

DO $$
BEGIN
  CREATE TYPE public.operational_stage_key AS ENUM (
    'pending_access',
    'product_definition',
    'page_building',
    'technical_qa',
    'creative_production',
    'campaign_setup',
    'ready_to_launch',
    'launch_verification',
    'needs_review'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

ALTER TABLE public.checklist_template_items
  ADD COLUMN IF NOT EXISTS operational_stage_key public.operational_stage_key;

-- One-time conversion of the process that existed before operational stages
-- became explicit. Unknown legacy phases remain visible as Needs review and
-- cannot be published again until a manager classifies them in the editor.
UPDATE public.checklist_template_items
SET operational_stage_key = CASE
  WHEN phase_number = 1 THEN 'pending_access'::public.operational_stage_key
  WHEN phase_number = 2 THEN 'product_definition'::public.operational_stage_key
  WHEN phase_number = 3 THEN 'page_building'::public.operational_stage_key
  WHEN phase_number = 4 THEN 'technical_qa'::public.operational_stage_key
  WHEN phase_number = 5
   AND (
     item_text ILIKE 'Build the campaign%'
     OR item_text ILIKE 'Add the approved creatives%'
     OR item_text ILIKE 'Review every campaign%'
     OR item_text ILIKE 'Approve the campaign%'
   )
    THEN 'campaign_setup'::public.operational_stage_key
  WHEN phase_number = 5 THEN 'creative_production'::public.operational_stage_key
  WHEN phase_number = 6
   AND item_text ILIKE 'Schedule or publish%'
    THEN 'ready_to_launch'::public.operational_stage_key
  WHEN phase_number = 6 THEN 'launch_verification'::public.operational_stage_key
  ELSE 'needs_review'::public.operational_stage_key
END
WHERE operational_stage_key IS NULL;

ALTER TABLE public.checklist_template_items
  ALTER COLUMN operational_stage_key SET DEFAULT 'needs_review',
  ALTER COLUMN operational_stage_key SET NOT NULL;

COMMENT ON COLUMN public.checklist_template_items.operational_stage_key IS
  'Stable operational stage used by account management views; independent of phase order and item wording.';

-- Draft cloning must preserve the explicit operational stage of every item.
CREATE OR REPLACE FUNCTION public.create_checklist_draft(target_template_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  selected_template_id uuid;
  published_version public.checklist_template_versions%ROWTYPE;
  existing_draft_id uuid;
  new_draft_id uuid;
  next_version_number int;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'Only active managers or administrators can create checklist drafts.'
      USING ERRCODE = '42501';
  END IF;

  IF target_template_id IS NULL THEN
    SELECT template.id
    INTO selected_template_id
    FROM public.checklist_templates template
    JOIN public.checklist_template_versions version ON version.template_id = template.id
    WHERE version.status = 'published'
    ORDER BY version.published_at DESC, template.created_at, template.id
    LIMIT 1;
  ELSE
    selected_template_id := target_template_id;
  END IF;

  IF selected_template_id IS NULL THEN
    RAISE EXCEPTION 'No published checklist template is available.'
      USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1
  FROM public.checklist_templates
  WHERE id = selected_template_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checklist template not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT id
  INTO existing_draft_id
  FROM public.checklist_template_versions
  WHERE template_id = selected_template_id
    AND status = 'draft'
  LIMIT 1;

  IF existing_draft_id IS NOT NULL THEN
    RETURN existing_draft_id;
  END IF;

  SELECT *
  INTO published_version
  FROM public.checklist_template_versions
  WHERE template_id = selected_template_id
    AND status = 'published'
  ORDER BY published_at DESC, version_number DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This checklist template has no published version.'
      USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(max(version_number), 0) + 1
  INTO next_version_number
  FROM public.checklist_template_versions
  WHERE template_id = selected_template_id;

  INSERT INTO public.checklist_template_versions (
    template_id,
    version_number,
    status,
    created_by
  )
  VALUES (
    selected_template_id,
    next_version_number,
    'draft',
    auth.uid()
  )
  RETURNING id INTO new_draft_id;

  INSERT INTO public.checklist_template_phases (
    template_version_id,
    phase_key,
    phase_order,
    phase_name,
    is_active
  )
  SELECT
    new_draft_id,
    phase_key,
    phase_order,
    phase_name,
    is_active
  FROM public.checklist_template_phases
  WHERE template_version_id = published_version.id
  ORDER BY phase_order;

  INSERT INTO public.checklist_template_items (
    template_version_id,
    phase_id,
    item_key,
    phase_number,
    phase_name,
    item_order,
    item_text,
    operational_stage_key,
    is_required,
    is_active
  )
  SELECT
    new_draft_id,
    draft_phase.id,
    published_item.item_key,
    draft_phase.phase_order,
    draft_phase.phase_name,
    published_item.item_order,
    published_item.item_text,
    published_item.operational_stage_key,
    published_item.is_required,
    published_item.is_active
  FROM public.checklist_template_items published_item
  JOIN public.checklist_template_phases published_phase
    ON published_phase.id = published_item.phase_id
  JOIN public.checklist_template_phases draft_phase
    ON draft_phase.template_version_id = new_draft_id
   AND draft_phase.phase_key = published_phase.phase_key
  WHERE published_item.template_version_id = published_version.id
  ORDER BY published_item.item_order;

  RETURN new_draft_id;
END;
$$;

-- Database-side guard: even a direct RPC call cannot publish an active item
-- whose operational meaning has not been selected.
CREATE OR REPLACE FUNCTION public.validate_published_checklist_operational_stages()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'published'
   AND OLD.status IS DISTINCT FROM NEW.status
   AND EXISTS (
     SELECT 1
     FROM public.checklist_template_items item
     JOIN public.checklist_template_phases phase ON phase.id = item.phase_id
     WHERE item.template_version_id = NEW.id
       AND item.is_active
       AND phase.is_active
       AND item.operational_stage_key = 'needs_review'
   )
  THEN
    RAISE EXCEPTION 'Every active checklist item must have an operational stage before publishing.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_published_checklist_operational_stages
ON public.checklist_template_versions;

CREATE TRIGGER validate_published_checklist_operational_stages
BEFORE UPDATE OF status ON public.checklist_template_versions
FOR EACH ROW
EXECUTE FUNCTION public.validate_published_checklist_operational_stages();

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
    coalesce(test_slots.overdue_slots, 0) * 3
    + coalesce(open_commitments.overdue_count, 0) * 3
    + CASE
        WHEN client.action_due_date < current_date
         AND coalesce(btrim(client.next_action), '') <> ''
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
    AND coalesce(btrim(client.next_action), '') <> ''
  ) AS action_overdue,
  pending_item.operational_stage_key AS current_operational_stage_key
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

COMMIT;

-- Verification: every boolean should be true. The final count should be zero
-- for the currently published checklist.
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'checklist_template_items'
      AND column_name = 'operational_stage_key'
  ) AS operational_stage_column_ready,
  pg_get_functiondef('public.create_checklist_draft(uuid)'::regprocedure)
    ILIKE '%published_item.operational_stage_key%'
    AS draft_preserves_operational_stage,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_risk_overview'
      AND column_name = 'current_operational_stage_key'
  ) AS risk_view_uses_operational_stage,
  NOT EXISTS (
    SELECT 1
    FROM public.client_risk_overview
    WHERE operational_stage IS NULL
  ) AS every_client_has_a_stage,
  (
    SELECT count(*)
    FROM public.checklist_template_items item
    JOIN public.checklist_template_versions version
      ON version.id = item.template_version_id
    JOIN public.checklist_template_phases phase
      ON phase.id = item.phase_id
    WHERE version.status = 'published'
      AND phase.is_active
      AND item.is_active
      AND item.operational_stage_key = 'needs_review'
  ) AS published_items_needing_review;
