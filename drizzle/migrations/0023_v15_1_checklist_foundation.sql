-- Media Buying Hub V15.1 — versioned checklist foundation
--
-- Converts the current 47-item global checklist into the first published
-- process version without changing any client's progress, status, notes, or
-- completion timestamps. Draft editing and publication UI come in later
-- subversions; this migration establishes the safe data model first.
--
-- Apply after 0022_v14_4_test_slot_results.sql. Run the verification queries at
-- the end before deploying code that creates or publishes checklist drafts.

BEGIN;

CREATE TEMP TABLE v15_1_checklist_before ON COMMIT DROP AS
SELECT
  c.id AS client_id,
  count(cci.id)::int AS total_count,
  count(cci.id) FILTER (WHERE cci.status = 'Feito')::int AS done_count
FROM public.clients c
LEFT JOIN public.client_checklist_items cci ON cci.client_id = c.id
GROUP BY c.id;

DO $$
BEGIN
  CREATE TYPE public.checklist_version_status AS ENUM (
    'draft',
    'published',
    'archived'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

REVOKE ALL ON TYPE public.checklist_version_status FROM PUBLIC;
GRANT USAGE ON TYPE public.checklist_version_status TO authenticated;
GRANT USAGE ON TYPE public.checklist_version_status TO service_role;

CREATE TABLE public.checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checklist_templates_name_not_blank CHECK (btrim(name) <> '')
);

CREATE UNIQUE INDEX checklist_templates_name_unique
  ON public.checklist_templates (lower(name));

CREATE TABLE public.checklist_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.checklist_templates(id) ON DELETE RESTRICT,
  version_number int NOT NULL CHECK (version_number > 0),
  status public.checklist_version_status NOT NULL DEFAULT 'draft',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version_number),
  CONSTRAINT checklist_version_publish_metadata CHECK (
    (status = 'draft' AND published_at IS NULL)
    OR (status IN ('published', 'archived') AND published_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX checklist_one_draft_per_template
  ON public.checklist_template_versions (template_id)
  WHERE status = 'draft';

CREATE UNIQUE INDEX checklist_one_published_per_template
  ON public.checklist_template_versions (template_id)
  WHERE status = 'published';

CREATE TABLE public.checklist_template_phases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version_id uuid NOT NULL
    REFERENCES public.checklist_template_versions(id) ON DELETE CASCADE,
  phase_key text NOT NULL,
  phase_order int NOT NULL CHECK (phase_order > 0),
  phase_name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_version_id, phase_key),
  UNIQUE (template_version_id, phase_order),
  CONSTRAINT checklist_phase_key_not_blank CHECK (btrim(phase_key) <> ''),
  CONSTRAINT checklist_phase_name_not_blank CHECK (btrim(phase_name) <> '')
);

INSERT INTO public.checklist_templates (name, description)
VALUES (
  'Default onboarding process',
  'Versioned source of truth for the client onboarding and launch checklist.'
);

INSERT INTO public.checklist_template_versions (
  template_id,
  version_number,
  status,
  published_at
)
SELECT id, 1, 'published', now()
FROM public.checklist_templates
WHERE name = 'Default onboarding process';

INSERT INTO public.checklist_template_phases (
  template_version_id,
  phase_key,
  phase_order,
  phase_name
)
SELECT
  version.id,
  'phase-' || lpad(items.phase_number::text, 2, '0'),
  items.phase_number,
  min(items.phase_name)
FROM public.checklist_template_items items
CROSS JOIN public.checklist_template_versions version
WHERE version.status = 'published'
GROUP BY version.id, items.phase_number
ORDER BY items.phase_number;

ALTER TABLE public.checklist_template_items
  ADD COLUMN template_version_id uuid,
  ADD COLUMN phase_id uuid,
  ADD COLUMN item_key text,
  ADD COLUMN is_required boolean NOT NULL DEFAULT true,
  ADD COLUMN is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.checklist_template_items item
SET
  template_version_id = phase.template_version_id,
  phase_id = phase.id,
  item_key = 'item-' || lpad(item.item_order::text, 3, '0')
FROM public.checklist_template_phases phase
WHERE phase.phase_order = item.phase_number;

ALTER TABLE public.checklist_template_items
  ALTER COLUMN template_version_id SET NOT NULL,
  ALTER COLUMN phase_id SET NOT NULL,
  ALTER COLUMN item_key SET NOT NULL,
  ADD CONSTRAINT checklist_template_items_version_fkey
    FOREIGN KEY (template_version_id)
    REFERENCES public.checklist_template_versions(id) ON DELETE CASCADE,
  ADD CONSTRAINT checklist_template_items_phase_fkey
    FOREIGN KEY (phase_id)
    REFERENCES public.checklist_template_phases(id) ON DELETE CASCADE,
  ADD CONSTRAINT checklist_template_items_key_not_blank
    CHECK (btrim(item_key) <> ''),
  ADD CONSTRAINT checklist_template_items_text_not_blank
    CHECK (btrim(item_text) <> '');

ALTER TABLE public.checklist_template_items
  DROP CONSTRAINT checklist_template_items_item_order_key;

ALTER TABLE public.checklist_template_items
  ADD CONSTRAINT checklist_template_items_version_key_unique
    UNIQUE (template_version_id, item_key),
  ADD CONSTRAINT checklist_template_items_version_order_unique
    UNIQUE (template_version_id, item_order);

CREATE INDEX idx_checklist_template_items_phase
  ON public.checklist_template_items (phase_id, item_order);

ALTER TABLE public.clients
  ADD COLUMN checklist_template_version_id uuid;

UPDATE public.clients
SET checklist_template_version_id = (
  SELECT id
  FROM public.checklist_template_versions
  WHERE status = 'published'
  ORDER BY published_at DESC, id
  LIMIT 1
)
WHERE checklist_template_version_id IS NULL;

ALTER TABLE public.clients
  ALTER COLUMN checklist_template_version_id SET NOT NULL,
  ADD CONSTRAINT clients_checklist_template_version_fkey
    FOREIGN KEY (checklist_template_version_id)
    REFERENCES public.checklist_template_versions(id) ON DELETE RESTRICT;

CREATE INDEX idx_clients_checklist_template_version
  ON public.clients (checklist_template_version_id);

ALTER TABLE public.client_checklist_items
  ADD COLUMN template_version_id uuid,
  ADD COLUMN item_key text,
  ADD COLUMN retired_at timestamptz;

UPDATE public.client_checklist_items client_item
SET
  template_version_id = template_item.template_version_id,
  item_key = template_item.item_key
FROM public.checklist_template_items template_item
WHERE template_item.id = client_item.template_item_id;

ALTER TABLE public.client_checklist_items
  ALTER COLUMN template_version_id SET NOT NULL,
  ALTER COLUMN item_key SET NOT NULL,
  ADD CONSTRAINT client_checklist_items_version_fkey
    FOREIGN KEY (template_version_id)
    REFERENCES public.checklist_template_versions(id) ON DELETE RESTRICT,
  ADD CONSTRAINT client_checklist_items_key_not_blank
    CHECK (btrim(item_key) <> '');

CREATE UNIQUE INDEX client_checklist_items_active_key_unique
  ON public.client_checklist_items (client_id, item_key)
  WHERE retired_at IS NULL;

CREATE INDEX idx_client_checklist_items_version
  ON public.client_checklist_items (client_id, template_version_id)
  WHERE retired_at IS NULL;

CREATE OR REPLACE FUNCTION public.sync_checklist_item_phase_metadata()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  selected_phase public.checklist_template_phases%ROWTYPE;
BEGIN
  SELECT *
  INTO selected_phase
  FROM public.checklist_template_phases
  WHERE id = NEW.phase_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checklist phase not found.' USING ERRCODE = '23503';
  END IF;

  IF selected_phase.template_version_id <> NEW.template_version_id THEN
    RAISE EXCEPTION 'Checklist item and phase must belong to the same version.'
      USING ERRCODE = '23514';
  END IF;

  NEW.phase_number := selected_phase.phase_order;
  NEW.phase_name := selected_phase.phase_name;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_sync_checklist_item_phase_metadata
BEFORE INSERT OR UPDATE OF phase_id, template_version_id
ON public.checklist_template_items
FOR EACH ROW EXECUTE FUNCTION public.sync_checklist_item_phase_metadata();

CREATE OR REPLACE FUNCTION public.propagate_checklist_phase_metadata()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE public.checklist_template_items
  SET
    phase_number = NEW.phase_order,
    phase_name = NEW.phase_name
  WHERE phase_id = NEW.id;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_20_propagate_checklist_phase_metadata
AFTER UPDATE OF phase_order, phase_name
ON public.checklist_template_phases
FOR EACH ROW EXECUTE FUNCTION public.propagate_checklist_phase_metadata();

CREATE OR REPLACE FUNCTION public.assign_published_checklist_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.checklist_template_version_id IS NULL THEN
    SELECT version.id
    INTO NEW.checklist_template_version_id
    FROM public.checklist_template_versions version
    JOIN public.checklist_templates template ON template.id = version.template_id
    WHERE version.status = 'published'
    ORDER BY version.published_at DESC, template.created_at, version.id
    LIMIT 1;
  END IF;

  IF NEW.checklist_template_version_id IS NULL THEN
    RAISE EXCEPTION 'No published checklist version is available.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_assign_published_checklist_version
BEFORE INSERT ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.assign_published_checklist_version();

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
  WHERE item.template_version_id = NEW.checklist_template_version_id
    AND item.is_active
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

-- Checklist structure is reconciled only by a controlled publication function.
-- Normal users may still update status, notes, and completion timestamps.
CREATE OR REPLACE FUNCTION public.protect_client_checklist_structure()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND current_setting('app.checklist_reconcile', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Checklist structure can only change during process publication.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_protect_client_checklist_structure
BEFORE UPDATE OF template_item_id, template_version_id, item_key, retired_at
ON public.client_checklist_items
FOR EACH ROW EXECUTE FUNCTION public.protect_client_checklist_structure();

CREATE TRIGGER trg_20_protect_client_checklist_version
BEFORE UPDATE OF checklist_template_version_id
ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.protect_client_checklist_structure();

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
  max(client_item.updated_at) AS last_checklist_update
FROM public.clients client
LEFT JOIN public.client_checklist_items client_item
  ON client_item.client_id = client.id
 AND client_item.retired_at IS NULL
LEFT JOIN public.checklist_template_items template_item
  ON template_item.id = client_item.template_item_id
 AND template_item.is_active
GROUP BY client.id;

CREATE OR REPLACE FUNCTION public.can_read_checklist_version(target_version_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.is_active_user()
    AND (
      public.is_manager()
      OR EXISTS (
        SELECT 1
        FROM public.checklist_template_versions version
        WHERE version.id = target_version_id
          AND version.status IN ('published', 'archived')
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_checklist_version(target_version_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.is_manager()
    AND EXISTS (
      SELECT 1
      FROM public.checklist_template_versions version
      WHERE version.id = target_version_id
        AND version.status = 'draft'
    );
$$;

REVOKE ALL ON FUNCTION public.can_read_checklist_version(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_manage_checklist_version(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_checklist_version(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_checklist_version(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_checklist_version(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_checklist_version(uuid) TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.checklist_templates TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.checklist_template_versions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.checklist_template_phases TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.checklist_template_items TO authenticated;
GRANT ALL ON public.checklist_templates TO service_role;
GRANT ALL ON public.checklist_template_versions TO service_role;
GRANT ALL ON public.checklist_template_phases TO service_role;

DROP POLICY IF EXISTS "portfolio members can insert checklist"
  ON public.client_checklist_items;
DROP POLICY IF EXISTS "portfolio members can delete checklist"
  ON public.client_checklist_items;
REVOKE INSERT, DELETE ON public.client_checklist_items FROM authenticated;

ALTER TABLE public.checklist_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checklist_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checklist_template_phases ENABLE ROW LEVEL SECURITY;

CREATE POLICY "active users can read checklist templates"
ON public.checklist_templates
FOR SELECT TO authenticated
USING (public.is_active_user());

CREATE POLICY "managers can manage checklist templates"
ON public.checklist_templates
FOR ALL TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

CREATE POLICY "authorized users can read checklist versions"
ON public.checklist_template_versions
FOR SELECT TO authenticated
USING (public.can_read_checklist_version(id));

CREATE POLICY "managers can create checklist drafts"
ON public.checklist_template_versions
FOR INSERT TO authenticated
WITH CHECK (public.is_manager() AND status = 'draft');

CREATE POLICY "managers can update checklist drafts"
ON public.checklist_template_versions
FOR UPDATE TO authenticated
USING (public.can_manage_checklist_version(id))
WITH CHECK (public.is_manager() AND status = 'draft');

CREATE POLICY "managers can delete checklist drafts"
ON public.checklist_template_versions
FOR DELETE TO authenticated
USING (public.can_manage_checklist_version(id));

CREATE POLICY "authorized users can read checklist phases"
ON public.checklist_template_phases
FOR SELECT TO authenticated
USING (public.can_read_checklist_version(template_version_id));

CREATE POLICY "managers can insert checklist draft phases"
ON public.checklist_template_phases
FOR INSERT TO authenticated
WITH CHECK (public.can_manage_checklist_version(template_version_id));

CREATE POLICY "managers can update checklist draft phases"
ON public.checklist_template_phases
FOR UPDATE TO authenticated
USING (public.can_manage_checklist_version(template_version_id))
WITH CHECK (public.can_manage_checklist_version(template_version_id));

CREATE POLICY "managers can delete checklist draft phases"
ON public.checklist_template_phases
FOR DELETE TO authenticated
USING (public.can_manage_checklist_version(template_version_id));

DROP POLICY IF EXISTS "active users can read template"
  ON public.checklist_template_items;

CREATE POLICY "authorized users can read checklist template items"
ON public.checklist_template_items
FOR SELECT TO authenticated
USING (public.can_read_checklist_version(template_version_id));

CREATE POLICY "managers can insert checklist draft items"
ON public.checklist_template_items
FOR INSERT TO authenticated
WITH CHECK (public.can_manage_checklist_version(template_version_id));

CREATE POLICY "managers can update checklist draft items"
ON public.checklist_template_items
FOR UPDATE TO authenticated
USING (public.can_manage_checklist_version(template_version_id))
WITH CHECK (public.can_manage_checklist_version(template_version_id));

CREATE POLICY "managers can delete checklist draft items"
ON public.checklist_template_items
FOR DELETE TO authenticated
USING (public.can_manage_checklist_version(template_version_id));

CREATE TRIGGER trg_checklist_templates_updated
BEFORE UPDATE ON public.checklist_templates
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_checklist_template_versions_updated
BEFORE UPDATE ON public.checklist_template_versions
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_checklist_template_phases_updated
BEFORE UPDATE ON public.checklist_template_phases
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_checklist_template_items_updated
BEFORE UPDATE ON public.checklist_template_items
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM v15_1_checklist_before before_state
    JOIN public.client_progress after_state
      ON after_state.client_id = before_state.client_id
    WHERE after_state.total_count <> before_state.total_count
       OR after_state.done_count <> before_state.done_count
  ) THEN
    RAISE EXCEPTION 'V15.1 aborted: checklist progress changed during backfill.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.clients client
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.client_checklist_items client_item
      WHERE client_item.client_id = client.id
        AND client_item.retired_at IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'V15.1 aborted: at least one client has no active checklist items.'
      USING ERRCODE = '23514';
  END IF;
END;
$$;

COMMENT ON TABLE public.checklist_templates IS
  'Logical checklist processes. Content lives in immutable published versions and editable drafts.';
COMMENT ON TABLE public.checklist_template_versions IS
  'Version lifecycle for a checklist template: draft, published, or archived.';
COMMENT ON TABLE public.checklist_template_phases IS
  'Ordered phases belonging to one checklist template version.';
COMMENT ON COLUMN public.clients.checklist_template_version_id IS
  'Checklist version currently applied to this client.';
COMMENT ON COLUMN public.client_checklist_items.retired_at IS
  'When set, preserves historical completion and notes while excluding the item from current progress.';

COMMIT;

-- Verification: every boolean should be true.
SELECT
  to_regclass('public.checklist_templates') IS NOT NULL AS templates_ready,
  to_regclass('public.checklist_template_versions') IS NOT NULL AS versions_ready,
  to_regclass('public.checklist_template_phases') IS NOT NULL AS phases_ready,
  (
    SELECT count(*) = 1
    FROM public.checklist_template_versions
    WHERE status = 'published'
  ) AS one_published_version,
  NOT EXISTS (
    SELECT 1
    FROM public.clients
    WHERE checklist_template_version_id IS NULL
  ) AS every_client_has_version,
  NOT EXISTS (
    SELECT 1
    FROM public.client_checklist_items
    WHERE template_version_id IS NULL OR item_key IS NULL
  ) AS every_client_item_is_versioned,
  NOT EXISTS (
    SELECT 1
    FROM public.client_checklist_items client_item
    JOIN public.clients client ON client.id = client_item.client_id
    WHERE client_item.retired_at IS NULL
      AND client_item.template_version_id <> client.checklist_template_version_id
  ) AS active_items_match_client_version,
  (
    SELECT count(*) = 47
    FROM public.checklist_template_items item
    JOIN public.checklist_template_versions version
      ON version.id = item.template_version_id
    WHERE version.status = 'published'
      AND item.is_active
  ) AS published_version_has_47_items,
  (
    SELECT count(*) = 10
    FROM public.checklist_template_phases phase
    JOIN public.checklist_template_versions version
      ON version.id = phase.template_version_id
    WHERE version.status = 'published'
      AND phase.is_active
  ) AS published_version_has_10_phases;

SELECT
  (SELECT count(*) FROM public.checklist_templates) AS templates,
  (SELECT count(*) FROM public.checklist_template_versions) AS versions,
  (SELECT count(*) FROM public.checklist_template_phases) AS phases,
  (SELECT count(*) FROM public.checklist_template_items) AS template_items,
  (SELECT count(*) FROM public.clients) AS clients,
  (SELECT count(*) FROM public.client_checklist_items) AS client_items;
