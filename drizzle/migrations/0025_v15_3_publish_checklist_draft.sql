-- Media Buying Hub V15.3 — publish checklist drafts
--
-- Publishes a manager-approved draft and reconciles every existing client in
-- one transaction. Progress is preserved by stable item_key: matching items
-- keep status, notes, and completion dates; new items start pending; removed
-- or inactive items are retired from the active checklist without being
-- deleted from history.
--
-- Apply after 0024_v15_2_checklist_draft_editor.sql.

BEGIN;

-- A publication changes structural references, not the client's operational
-- progress. Keep updated_at unchanged for those controlled structural writes
-- so dashboards do not report a false checklist movement on publication day.
CREATE OR REPLACE FUNCTION public.set_client_checklist_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.checklist_reconcile', true) = 'on'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.notes IS NOT DISTINCT FROM OLD.notes
     AND NEW.completed_at IS NOT DISTINCT FROM OLD.completed_at THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cci_updated ON public.client_checklist_items;
CREATE TRIGGER trg_cci_updated
BEFORE UPDATE ON public.client_checklist_items
FOR EACH ROW EXECUTE FUNCTION public.set_client_checklist_updated_at();

CREATE OR REPLACE FUNCTION public.publish_checklist_draft(target_version_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  draft_version public.checklist_template_versions%ROWTYPE;
  published_version public.checklist_template_versions%ROWTYPE;
  active_phase_count int;
  active_item_count int;
  affected_client_count int := 0;
  preserved_item_count int := 0;
  retired_item_count int := 0;
  added_item_count int := 0;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'Only active managers or administrators can publish checklist drafts.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO draft_version
  FROM public.checklist_template_versions
  WHERE id = target_version_id
    AND status = 'draft'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected checklist draft no longer exists.'
      USING ERRCODE = 'P0002';
  END IF;

  -- Serializes create/publish operations for this logical template.
  PERFORM 1
  FROM public.checklist_templates
  WHERE id = draft_version.template_id
  FOR UPDATE;

  SELECT *
  INTO published_version
  FROM public.checklist_template_versions
  WHERE template_id = draft_version.template_id
    AND status = 'published'
  ORDER BY published_at DESC, version_number DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This checklist template has no published version to replace.'
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)::int
  INTO active_phase_count
  FROM public.checklist_template_phases
  WHERE template_version_id = draft_version.id
    AND is_active;

  SELECT count(*)::int
  INTO active_item_count
  FROM public.checklist_template_items item
  JOIN public.checklist_template_phases phase ON phase.id = item.phase_id
  WHERE item.template_version_id = draft_version.id
    AND item.is_active
    AND phase.is_active;

  IF active_phase_count = 0 OR active_item_count = 0 THEN
    RAISE EXCEPTION 'A published checklist must contain at least one active phase and item.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.checklist_template_phases phase
    WHERE phase.template_version_id = draft_version.id
      AND phase.is_active
      AND NOT EXISTS (
        SELECT 1
        FROM public.checklist_template_items item
        WHERE item.phase_id = phase.id
          AND item.is_active
      )
  ) THEN
    RAISE EXCEPTION 'Every active checklist phase must contain at least one active item.'
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*)::int
  INTO affected_client_count
  FROM public.clients client
  JOIN public.checklist_template_versions client_version
    ON client_version.id = client.checklist_template_version_id
  WHERE client_version.template_id = draft_version.template_id;

  -- Structural columns are protected outside this controlled transaction.
  PERFORM set_config('app.checklist_reconcile', 'on', true);

  -- Keep the existing client row so status, notes, and completion metadata
  -- survive when the same stable item key exists in the new version.
  UPDATE public.client_checklist_items client_item
  SET
    template_item_id = draft_item.id,
    template_version_id = draft_version.id
  FROM public.clients client
  JOIN public.checklist_template_versions client_version
    ON client_version.id = client.checklist_template_version_id
  JOIN public.checklist_template_items draft_item
    ON draft_item.template_version_id = draft_version.id
   AND draft_item.is_active
  JOIN public.checklist_template_phases draft_phase
    ON draft_phase.id = draft_item.phase_id
   AND draft_phase.is_active
  WHERE client_item.client_id = client.id
    AND client_version.template_id = draft_version.template_id
    AND draft_item.item_key = client_item.item_key
    AND client_item.retired_at IS NULL;
  GET DIAGNOSTICS preserved_item_count = ROW_COUNT;

  -- Items omitted or disabled by the new process leave the active checklist,
  -- but their historical row remains available for audit and recovery.
  UPDATE public.client_checklist_items client_item
  SET retired_at = now()
  FROM public.clients client
  JOIN public.checklist_template_versions client_version
    ON client_version.id = client.checklist_template_version_id
  WHERE client_item.client_id = client.id
    AND client_version.template_id = draft_version.template_id
    AND client_item.retired_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.checklist_template_items draft_item
      JOIN public.checklist_template_phases draft_phase
        ON draft_phase.id = draft_item.phase_id
      WHERE draft_item.template_version_id = draft_version.id
        AND draft_item.item_key = client_item.item_key
        AND draft_item.is_active
        AND draft_phase.is_active
    );
  GET DIAGNOSTICS retired_item_count = ROW_COUNT;

  -- New stable keys are new work and therefore use the table's Pending
  -- default. Existing active keys were already updated above.
  INSERT INTO public.client_checklist_items (
    client_id,
    template_item_id,
    template_version_id,
    item_key,
    updated_at
  )
  SELECT
    client.id,
    draft_item.id,
    draft_version.id,
    draft_item.item_key,
    coalesce(
      (
        SELECT max(existing_history.updated_at)
        FROM public.client_checklist_items existing_history
        WHERE existing_history.client_id = client.id
      ),
      client.updated_at
    )
  FROM public.clients client
  JOIN public.checklist_template_versions client_version
    ON client_version.id = client.checklist_template_version_id
  CROSS JOIN public.checklist_template_items draft_item
  JOIN public.checklist_template_phases draft_phase
    ON draft_phase.id = draft_item.phase_id
  WHERE client_version.template_id = draft_version.template_id
    AND draft_item.template_version_id = draft_version.id
    AND draft_item.is_active
    AND draft_phase.is_active
    AND NOT EXISTS (
      SELECT 1
      FROM public.client_checklist_items existing_item
      WHERE existing_item.client_id = client.id
        AND existing_item.item_key = draft_item.item_key
        AND existing_item.retired_at IS NULL
    )
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS added_item_count = ROW_COUNT;

  UPDATE public.clients client
  SET checklist_template_version_id = draft_version.id
  FROM public.checklist_template_versions client_version
  WHERE client_version.id = client.checklist_template_version_id
    AND client_version.template_id = draft_version.template_id;

  -- Archive first to satisfy the one-published-version partial index.
  UPDATE public.checklist_template_versions
  SET status = 'archived'
  WHERE id = published_version.id;

  UPDATE public.checklist_template_versions
  SET
    status = 'published',
    published_by = auth.uid(),
    published_at = now()
  WHERE id = draft_version.id;

  RETURN jsonb_build_object(
    'version_number', draft_version.version_number,
    'clients_updated', affected_client_count,
    'items_preserved', preserved_item_count,
    'items_retired', retired_item_count,
    'items_added', added_item_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_checklist_draft(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.publish_checklist_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_checklist_draft(uuid) TO service_role;

COMMENT ON FUNCTION public.publish_checklist_draft(uuid) IS
  'Publishes a checklist draft and reconciles all client checklists atomically while preserving progress by item_key.';

COMMIT;

-- Verification before the first publication: every boolean should be true.
SELECT
  to_regprocedure('public.publish_checklist_draft(uuid)') IS NOT NULL
    AS publish_draft_ready,
  has_function_privilege(
    'authenticated',
    'public.publish_checklist_draft(uuid)',
    'EXECUTE'
  ) AS authenticated_can_publish,
  (
    SELECT count(*) = 1
    FROM public.checklist_template_versions
    WHERE status = 'published'
  ) AS exactly_one_published_version,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    JOIN public.client_checklist_items client_item ON client_item.client_id = client.id
    WHERE client_item.retired_at IS NULL
      AND client_item.template_version_id <> client.checklist_template_version_id
  ) AS active_client_versions_match,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    WHERE EXISTS (
      (
        SELECT template_item.item_key
        FROM public.checklist_template_items template_item
        JOIN public.checklist_template_phases phase ON phase.id = template_item.phase_id
        WHERE template_item.template_version_id = client.checklist_template_version_id
          AND template_item.is_active
          AND phase.is_active
        EXCEPT
        SELECT client_item.item_key
        FROM public.client_checklist_items client_item
        WHERE client_item.client_id = client.id
          AND client_item.retired_at IS NULL
      )
      UNION ALL
      (
        SELECT client_item.item_key
        FROM public.client_checklist_items client_item
        WHERE client_item.client_id = client.id
          AND client_item.retired_at IS NULL
        EXCEPT
        SELECT template_item.item_key
        FROM public.checklist_template_items template_item
        JOIN public.checklist_template_phases phase ON phase.id = template_item.phase_id
        WHERE template_item.template_version_id = client.checklist_template_version_id
          AND template_item.is_active
          AND phase.is_active
      )
    )
  ) AS client_item_sets_match_version;
