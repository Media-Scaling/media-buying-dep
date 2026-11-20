-- Media Buying Hub V17.3 — preserve checklist activity on publication
-- Apply after 0036_v17_2_checklist_operational_stages.sql.
-- New tasks remain pending, but publication must not count as AM activity.
-- No attempt is made to infer/reset timestamps from earlier publications.

BEGIN;

CREATE OR REPLACE FUNCTION public.reconcile_checklist_version(target_version_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_version public.checklist_template_versions%ROWTYPE;
  affected_clients int := 0;
  restored_items int := 0;
  inserted_items int := 0;
  retired_items int := 0;
BEGIN
  SELECT * INTO target_version
  FROM public.checklist_template_versions
  WHERE id = target_version_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checklist version not found.' USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('app.checklist_reconcile', 'on', true);

  UPDATE public.clients client
  SET checklist_template_version_id = target_version.id
  FROM public.checklist_template_versions current_version
  WHERE current_version.id = client.checklist_template_version_id
    AND current_version.template_id = target_version.template_id
    AND client.checklist_template_version_id <> target_version.id;
  GET DIAGNOSTICS affected_clients = ROW_COUNT;

  -- Keep active rows and their progress when the stable key still exists.
  UPDATE public.client_checklist_items client_item
  SET
    template_item_id = definition.id,
    template_version_id = target_version.id
  FROM public.clients client
  JOIN public.checklist_template_items definition
    ON definition.template_version_id = target_version.id
   AND definition.is_active
  JOIN public.checklist_template_phases phase
    ON phase.id = definition.phase_id
   AND phase.is_active
  WHERE client.id = client_item.client_id
    AND client.checklist_template_version_id = target_version.id
    AND definition.item_key = client_item.item_key
    AND client_item.retired_at IS NULL;

  -- Retire anything no longer present in the selected process version.
  UPDATE public.client_checklist_items client_item
  SET retired_at = now()
  FROM public.clients client
  WHERE client.id = client_item.client_id
    AND client.checklist_template_version_id = target_version.id
    AND client_item.retired_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.checklist_template_items definition
      JOIN public.checklist_template_phases phase ON phase.id = definition.phase_id
      WHERE definition.template_version_id = target_version.id
        AND definition.item_key = client_item.item_key
        AND definition.is_active
        AND phase.is_active
    );
  GET DIAGNOSTICS retired_items = ROW_COUNT;

  -- When a stable item is reintroduced, restore its latest historical row and
  -- progress before creating a brand-new Pending row.
  WITH restoration_candidates AS (
    SELECT DISTINCT ON (history.client_id, history.item_key)
      history.id,
      definition.id AS template_item_id
    FROM public.client_checklist_items history
    JOIN public.clients client ON client.id = history.client_id
    JOIN public.checklist_template_items definition
      ON definition.template_version_id = target_version.id
     AND definition.item_key = history.item_key
     AND definition.is_active
    JOIN public.checklist_template_phases phase
      ON phase.id = definition.phase_id
     AND phase.is_active
    WHERE client.checklist_template_version_id = target_version.id
      AND history.retired_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.client_checklist_items active_item
        WHERE active_item.client_id = history.client_id
          AND active_item.item_key = history.item_key
          AND active_item.retired_at IS NULL
      )
    ORDER BY history.client_id, history.item_key, history.updated_at DESC, history.id DESC
  )
  UPDATE public.client_checklist_items history
  SET
    template_item_id = candidate.template_item_id,
    template_version_id = target_version.id,
    retired_at = NULL
  FROM restoration_candidates candidate
  WHERE history.id = candidate.id;
  GET DIAGNOSTICS restored_items = ROW_COUNT;

  INSERT INTO public.client_checklist_items (
    client_id,
    template_item_id,
    template_version_id,
    item_key,
    updated_at
  )
  SELECT
    client.id,
    definition.id,
    target_version.id,
    definition.item_key,
    coalesce(
      (SELECT max(history.updated_at)
       FROM public.client_checklist_items history
       WHERE history.client_id = client.id),
      client.created_at
    )
  FROM public.clients client
  CROSS JOIN public.checklist_template_items definition
  JOIN public.checklist_template_phases phase ON phase.id = definition.phase_id
  WHERE client.checklist_template_version_id = target_version.id
    AND definition.template_version_id = target_version.id
    AND definition.is_active
    AND phase.is_active
    AND NOT EXISTS (
      SELECT 1
      FROM public.client_checklist_items client_item
      WHERE client_item.client_id = client.id
        AND client_item.item_key = definition.item_key
        AND client_item.retired_at IS NULL
    );
  GET DIAGNOSTICS inserted_items = ROW_COUNT;

  IF EXISTS (
    SELECT client.id
    FROM public.clients client
    WHERE client.checklist_template_version_id = target_version.id
      AND (
        EXISTS (
          SELECT definition.item_key
          FROM public.checklist_template_items definition
          JOIN public.checklist_template_phases phase ON phase.id = definition.phase_id
          WHERE definition.template_version_id = target_version.id
            AND definition.is_active
            AND phase.is_active
          EXCEPT
          SELECT client_item.item_key
          FROM public.client_checklist_items client_item
          WHERE client_item.client_id = client.id
            AND client_item.retired_at IS NULL
        )
        OR EXISTS (
          SELECT client_item.item_key
          FROM public.client_checklist_items client_item
          WHERE client_item.client_id = client.id
            AND client_item.retired_at IS NULL
          EXCEPT
          SELECT definition.item_key
          FROM public.checklist_template_items definition
          JOIN public.checklist_template_phases phase ON phase.id = definition.phase_id
          WHERE definition.template_version_id = target_version.id
            AND definition.is_active
            AND phase.is_active
        )
      )
  ) THEN
    RAISE EXCEPTION 'Checklist reconciliation failed: at least one client has a mismatched item set.'
      USING ERRCODE = '23514';
  END IF;

  RETURN jsonb_build_object(
    'clients_moved', affected_clients,
    'items_restored', restored_items,
    'items_inserted', inserted_items,
    'items_retired', retired_items
  );
END;
$$;


REVOKE ALL ON FUNCTION public.reconcile_checklist_version(uuid) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_checklist_version(uuid) TO service_role;

-- Progress uses active items; activity includes retired history so deleting
-- the most recently updated task does not move the activity date backwards.
CREATE OR REPLACE VIEW public.client_progress
WITH (security_invoker = true)
AS
SELECT
  client.id AS client_id,
  count(template_item.id)::int AS total_count,
  count(template_item.id) FILTER (WHERE client_item.status = 'Feito')::int AS done_count,
  coalesce(
    min(template_item.phase_number) FILTER (WHERE client_item.status = 'Pendente'),
    max(template_item.phase_number),
    1
  )::int AS current_phase,
  coalesce(activity.last_checklist_update, client.created_at) AS last_checklist_update
FROM public.clients client
LEFT JOIN public.client_checklist_items client_item
  ON client_item.client_id = client.id
 AND client_item.retired_at IS NULL
LEFT JOIN public.checklist_template_items template_item
  ON template_item.id = client_item.template_item_id
 AND template_item.is_active
LEFT JOIN LATERAL (
  SELECT max(history.updated_at) AS last_checklist_update
  FROM public.client_checklist_items history
  WHERE history.client_id = client.id
) activity ON true
GROUP BY client.id, activity.last_checklist_update;

COMMIT;

-- Verification: all three booleans should be true.
SELECT
  pg_get_functiondef('public.reconcile_checklist_version(uuid)'::regprocedure)
    LIKE '%SELECT max(history.updated_at)%' AS publication_preserves_activity,
  pg_get_viewdef('public.client_progress'::regclass)
    LIKE '%history.updated_at%' AS activity_includes_retired_history,
  NOT EXISTS (
    SELECT 1 FROM public.client_progress
    WHERE done_count > total_count OR last_checklist_update IS NULL
  ) AS client_progress_is_valid;

