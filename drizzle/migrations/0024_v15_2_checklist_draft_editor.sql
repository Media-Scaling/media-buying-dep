-- Media Buying Hub V15.2 — checklist draft editor operations
--
-- Adds manager-only transactional operations for creating a draft from the
-- published checklist and reordering draft phases/items. Nothing in this
-- release publishes a draft or changes a client's applied version.
--
-- Apply after 0023_v15_1_checklist_foundation.sql.

BEGIN;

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

CREATE OR REPLACE FUNCTION public.move_checklist_draft_phase(
  target_phase_id uuid,
  move_direction int
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_phase public.checklist_template_phases%ROWTYPE;
  adjacent_phase public.checklist_template_phases%ROWTYPE;
  temporary_order int;
BEGIN
  IF move_direction NOT IN (-1, 1) THEN
    RAISE EXCEPTION 'Move direction must be -1 or 1.' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO target_phase
  FROM public.checklist_template_phases
  WHERE id = target_phase_id
  FOR UPDATE;

  IF NOT FOUND OR NOT public.can_manage_checklist_version(target_phase.template_version_id) THEN
    RAISE EXCEPTION 'This checklist phase is not part of an editable draft.'
      USING ERRCODE = '42501';
  END IF;

  IF move_direction = -1 THEN
    SELECT *
    INTO adjacent_phase
    FROM public.checklist_template_phases
    WHERE template_version_id = target_phase.template_version_id
      AND phase_order < target_phase.phase_order
    ORDER BY phase_order DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT *
    INTO adjacent_phase
    FROM public.checklist_template_phases
    WHERE template_version_id = target_phase.template_version_id
      AND phase_order > target_phase.phase_order
    ORDER BY phase_order
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT max(phase_order) + 1000
  INTO temporary_order
  FROM public.checklist_template_phases
  WHERE template_version_id = target_phase.template_version_id;

  UPDATE public.checklist_template_phases
  SET phase_order = temporary_order
  WHERE id = target_phase.id;

  UPDATE public.checklist_template_phases
  SET phase_order = target_phase.phase_order
  WHERE id = adjacent_phase.id;

  UPDATE public.checklist_template_phases
  SET phase_order = adjacent_phase.phase_order
  WHERE id = target_phase.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.move_checklist_draft_item(
  target_item_id uuid,
  move_direction int
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_item public.checklist_template_items%ROWTYPE;
  adjacent_item public.checklist_template_items%ROWTYPE;
  temporary_order int;
BEGIN
  IF move_direction NOT IN (-1, 1) THEN
    RAISE EXCEPTION 'Move direction must be -1 or 1.' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO target_item
  FROM public.checklist_template_items
  WHERE id = target_item_id
  FOR UPDATE;

  IF NOT FOUND OR NOT public.can_manage_checklist_version(target_item.template_version_id) THEN
    RAISE EXCEPTION 'This checklist item is not part of an editable draft.'
      USING ERRCODE = '42501';
  END IF;

  IF move_direction = -1 THEN
    SELECT *
    INTO adjacent_item
    FROM public.checklist_template_items
    WHERE template_version_id = target_item.template_version_id
      AND phase_id = target_item.phase_id
      AND item_order < target_item.item_order
    ORDER BY item_order DESC
    LIMIT 1
    FOR UPDATE;
  ELSE
    SELECT *
    INTO adjacent_item
    FROM public.checklist_template_items
    WHERE template_version_id = target_item.template_version_id
      AND phase_id = target_item.phase_id
      AND item_order > target_item.item_order
    ORDER BY item_order
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT max(item_order) + 1000
  INTO temporary_order
  FROM public.checklist_template_items
  WHERE template_version_id = target_item.template_version_id;

  UPDATE public.checklist_template_items
  SET item_order = temporary_order
  WHERE id = target_item.id;

  UPDATE public.checklist_template_items
  SET item_order = target_item.item_order
  WHERE id = adjacent_item.id;

  UPDATE public.checklist_template_items
  SET item_order = adjacent_item.item_order
  WHERE id = target_item.id;
END;
$$;

-- New clients must receive items only from active phases in the published
-- version. This has no effect on existing clients.
CREATE OR REPLACE FUNCTION public.seed_client_checklist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.client_checklist_items (
    client_id,
    template_item_id,
    template_version_id,
    item_key
  )
  SELECT
    NEW.id,
    item.id,
    item.template_version_id,
    item.item_key
  FROM public.checklist_template_items item
  JOIN public.checklist_template_phases phase ON phase.id = item.phase_id
  WHERE item.template_version_id = NEW.checklist_template_version_id
    AND item.is_active
    AND phase.is_active
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_checklist_draft(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.move_checklist_draft_phase(uuid, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.move_checklist_draft_item(uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_checklist_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_checklist_draft(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.move_checklist_draft_phase(uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.move_checklist_draft_phase(uuid, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.move_checklist_draft_item(uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.move_checklist_draft_item(uuid, int) TO service_role;

COMMIT;

-- Verification: every boolean should be true. No draft is created by the
-- migration itself, so the draft count remains zero until a manager starts one.
SELECT
  to_regprocedure('public.create_checklist_draft(uuid)') IS NOT NULL
    AS create_draft_ready,
  to_regprocedure('public.move_checklist_draft_phase(uuid,integer)') IS NOT NULL
    AS move_phase_ready,
  to_regprocedure('public.move_checklist_draft_item(uuid,integer)') IS NOT NULL
    AS move_item_ready,
  has_function_privilege(
    'authenticated',
    'public.create_checklist_draft(uuid)',
    'EXECUTE'
  ) AS authenticated_can_create_draft,
  has_function_privilege(
    'authenticated',
    'public.move_checklist_draft_phase(uuid,integer)',
    'EXECUTE'
  ) AS authenticated_can_move_phase,
  has_function_privilege(
    'authenticated',
    'public.move_checklist_draft_item(uuid,integer)',
    'EXECUTE'
  ) AS authenticated_can_move_item,
  NOT EXISTS (
    SELECT 1
    FROM public.checklist_template_versions
    WHERE status = 'draft'
  ) AS no_unrequested_draft_created;

SELECT
  count(*) FILTER (WHERE status = 'published') AS published_versions,
  count(*) FILTER (WHERE status = 'draft') AS drafts,
  count(*) FILTER (WHERE status = 'archived') AS archived_versions
FROM public.checklist_template_versions;
