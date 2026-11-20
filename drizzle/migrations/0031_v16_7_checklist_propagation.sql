-- Media Buying Hub V16.7 — reliable checklist propagation
--
-- Makes draft publication use the hardened reconciliation routine exactly
-- once, in the same transaction as the version change. Publication is rolled
-- back if even one client does not receive the complete active item set.
--
-- Apply after 0030_v16_6_client_stabilization.sql.

BEGIN;

-- Publishing is only supported through publish_checklist_draft. Removing the
-- status trigger avoids running the same reconciliation twice during a normal
-- publication while the explicit call below keeps the operation atomic.
DROP TRIGGER IF EXISTS trg_95_reconcile_newly_published_checklist
  ON public.checklist_template_versions;
DROP FUNCTION IF EXISTS public.reconcile_newly_published_checklist();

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
  reconciliation jsonb;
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

  -- Serialize every create/publish operation for this logical template.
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

  -- Archive first to satisfy the unique published-version constraint.
  UPDATE public.checklist_template_versions
  SET status = 'archived'
  WHERE id = published_version.id;

  UPDATE public.checklist_template_versions
  SET
    status = 'published',
    published_by = auth.uid(),
    published_at = now()
  WHERE id = draft_version.id;

  -- This routine moves every client on the logical template, preserves
  -- progress by item_key, retires removed work, restores reintroduced work,
  -- inserts new work, and verifies the exact active set for every client.
  reconciliation := public.reconcile_checklist_version(draft_version.id);

  RETURN jsonb_build_object(
    'version_number', draft_version.version_number,
    'clients_updated', affected_client_count,
    'items_restored', coalesce((reconciliation ->> 'items_restored')::int, 0),
    'items_added', coalesce((reconciliation ->> 'items_inserted')::int, 0),
    'items_retired', coalesce((reconciliation ->> 'items_retired')::int, 0),
    'clients_verified', affected_client_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_checklist_draft(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.publish_checklist_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.publish_checklist_draft(uuid) TO service_role;

COMMENT ON FUNCTION public.publish_checklist_draft(uuid) IS
  'Atomically publishes a checklist draft and verifies that every client on the logical template receives its exact active item set.';

-- Repair and verify the currently published process once when this migration
-- is applied. Any mismatch aborts the migration instead of leaving partial data.
SELECT public.reconcile_checklist_version(id)
FROM public.checklist_template_versions
WHERE status = 'published';

COMMIT;

-- Verification: every boolean should be true. The final numeric column is the
-- number of clients currently attached to the published checklist version.
SELECT
  to_regprocedure('public.publish_checklist_draft(uuid)') IS NOT NULL
    AS publish_function_ready,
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
    SELECT client.id
    FROM public.clients client
    JOIN public.checklist_template_versions version
      ON version.id = client.checklist_template_version_id
    WHERE version.status <> 'published'
  ) AS every_client_uses_a_published_version,
  NOT EXISTS (
    SELECT client.id
    FROM public.clients client
    JOIN public.checklist_template_versions version
      ON version.id = client.checklist_template_version_id
    WHERE version.status = 'published'
      AND (
        EXISTS (
          SELECT definition.item_key
          FROM public.checklist_template_items definition
          JOIN public.checklist_template_phases phase ON phase.id = definition.phase_id
          WHERE definition.template_version_id = version.id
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
          WHERE definition.template_version_id = version.id
            AND definition.is_active
            AND phase.is_active
        )
      )
  ) AS every_client_matches_published_items,
  NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.checklist_template_versions'::regclass
      AND tgname = 'trg_95_reconcile_newly_published_checklist'
      AND NOT tgisinternal
  ) AS duplicate_publish_trigger_removed,
  (
    SELECT count(*)
    FROM public.clients client
    JOIN public.checklist_template_versions version
      ON version.id = client.checklist_template_version_id
    WHERE version.status = 'published'
  ) AS clients_on_published_version;
