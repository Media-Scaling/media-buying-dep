-- Media Buying Hub V18.0 — editable client status catalog
--
-- Display statuses become data while the existing client_status enum remains the
-- stable operational behavior consumed by dashboards, automation and reports.

BEGIN;

CREATE TABLE public.client_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  legacy_status public.client_status NOT NULL,
  color text NOT NULL DEFAULT 'neutral'
    CHECK (color IN ('neutral', 'blue', 'amber', 'green', 'red', 'purple')),
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX client_statuses_name_unique
  ON public.client_statuses (lower(name));

CREATE UNIQUE INDEX client_statuses_default_behavior_unique
  ON public.client_statuses (legacy_status)
  WHERE is_default;

INSERT INTO public.client_statuses (
  key,
  name,
  description,
  legacy_status,
  color,
  display_order,
  is_default
) VALUES
  ('start', 'Start', 'New account that has not entered active onboarding.', 'Start', 'neutral', 10, true),
  ('onboarding', 'Onboarding', 'Account currently moving through delivery.', 'Onboarding', 'amber', 20, true),
  ('live', 'Live', 'Account with active campaigns or completed launch.', 'Live', 'green', 30, true),
  ('sleeping', 'Sleeping', 'Inactive account with no current delivery work.', 'Sleeping', 'neutral', 40, true);

ALTER TABLE public.clients
  ADD COLUMN status_id uuid;

UPDATE public.clients client
SET status_id = status_definition.id
FROM public.client_statuses status_definition
WHERE status_definition.is_default
  AND status_definition.legacy_status = client.status;

ALTER TABLE public.clients
  ALTER COLUMN status_id SET NOT NULL,
  ADD CONSTRAINT clients_status_id_fkey
    FOREIGN KEY (status_id)
    REFERENCES public.client_statuses(id)
    ON DELETE RESTRICT;

CREATE INDEX clients_status_id_idx ON public.clients(status_id);

CREATE OR REPLACE FUNCTION public.sync_client_status_catalog()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  selected_status public.client_statuses%ROWTYPE;
BEGIN
  IF NEW.status_id IS NOT NULL
     AND (
       TG_OP = 'INSERT'
       OR NEW.status_id IS DISTINCT FROM OLD.status_id
     ) THEN
    SELECT *
    INTO selected_status
    FROM public.client_statuses
    WHERE id = NEW.status_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Client status not found.' USING ERRCODE = '23503';
    END IF;

    IF NOT selected_status.is_active
       AND (
         TG_OP = 'INSERT'
         OR NEW.status_id IS DISTINCT FROM OLD.status_id
       ) THEN
      RAISE EXCEPTION 'Archived client statuses cannot be newly assigned.'
        USING ERRCODE = '23514';
    END IF;

    NEW.status := selected_status.legacy_status;
  ELSIF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT *
    INTO selected_status
    FROM public.client_statuses
    WHERE legacy_status = NEW.status
      AND is_default;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'No default catalog status exists for %.', NEW.status
        USING ERRCODE = '23514';
    END IF;

    NEW.status_id := selected_status.id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_00_sync_client_status_catalog
BEFORE INSERT OR UPDATE OF status, status_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.sync_client_status_catalog();

CREATE OR REPLACE FUNCTION public.protect_client_status_behavior()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.legacy_status IS DISTINCT FROM OLD.legacy_status
     AND EXISTS (
       SELECT 1
       FROM public.clients client
       WHERE client.status_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'Move clients out of this status before changing its operational behavior.'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.is_default AND NOT NEW.is_default THEN
    RAISE EXCEPTION 'Default compatibility statuses cannot lose their default mapping.'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.is_default AND NOT NEW.is_active THEN
    RAISE EXCEPTION 'Default compatibility statuses cannot be archived.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_protect_client_status_behavior
BEFORE UPDATE ON public.client_statuses
FOR EACH ROW EXECUTE FUNCTION public.protect_client_status_behavior();

CREATE TRIGGER trg_90_client_statuses_updated_at
BEFORE UPDATE ON public.client_statuses
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.client_statuses ENABLE ROW LEVEL SECURITY;

CREATE POLICY client_statuses_select
ON public.client_statuses
FOR SELECT TO authenticated
USING (public.is_active_user());

CREATE POLICY client_statuses_insert
ON public.client_statuses
FOR INSERT TO authenticated
WITH CHECK (public.is_manager());

CREATE POLICY client_statuses_update
ON public.client_statuses
FOR UPDATE TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

GRANT SELECT, INSERT, UPDATE ON public.client_statuses TO authenticated;
GRANT ALL ON public.client_statuses TO service_role;

COMMENT ON TABLE public.client_statuses IS
  'Editable client-facing statuses mapped to stable operational behavior categories.';
COMMENT ON COLUMN public.client_statuses.legacy_status IS
  'Stable behavior used by automation: Start, Onboarding, Live or Sleeping.';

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
  client.status_id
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

-- Verification: every value should be true and client_count should match mapped_clients.
SELECT
  to_regclass('public.client_statuses') IS NOT NULL AS status_catalog_ready,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'status_id'
  ) AS client_status_link_ready,
  (SELECT count(*) FROM public.clients) AS client_count,
  (SELECT count(*) FROM public.clients WHERE status_id IS NOT NULL) AS mapped_clients,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    JOIN public.client_statuses status_definition ON status_definition.id = client.status_id
    WHERE client.status <> status_definition.legacy_status
  ) AS operational_behavior_synced,
  pg_get_viewdef('public.client_risk_overview'::regclass)
    ILIKE '%client.status_id%' AS risk_view_exposes_status_id;
