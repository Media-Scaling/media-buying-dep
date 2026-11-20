-- Media Buying Hub V16.6 — client workflow stabilization
--
-- 1. Makes the registered product catalog the source of truth for the primary
--    product shown on clients (legacy program/package columns remain only for
--    backward compatibility with older imports).
-- 2. Adds a controlled GEO catalog for test results and preserves every GEO
--    already stored in production.
-- 3. Adds an idempotent checklist reconciler and runs it once so every client
--    receives the exact active item set from the published process version.

BEGIN;

ALTER TABLE public.clients
  ADD COLUMN primary_product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  ADD COLUMN primary_product_code text,
  ADD COLUMN primary_product_name text,
  ADD CONSTRAINT clients_primary_product_snapshot_consistent CHECK (
    (primary_product_id IS NULL AND primary_product_code IS NULL AND primary_product_name IS NULL)
    OR (
      primary_product_id IS NOT NULL
      AND nullif(btrim(primary_product_code), '') IS NOT NULL
      AND nullif(btrim(primary_product_name), '') IS NOT NULL
    )
  );

CREATE INDEX idx_clients_primary_product
  ON public.clients (primary_product_id);

-- Existing explicit assignments are authoritative. If a client has more than
-- one active product, the most recently assigned one becomes the primary one.
WITH latest_assignment AS (
  SELECT DISTINCT ON (product_assignment.client_id)
    product_assignment.client_id,
    product_assignment.product_id,
    product_assignment.product_code,
    product_assignment.product_name
  FROM public.client_products product_assignment
  WHERE product_assignment.status = 'active'
  ORDER BY
    product_assignment.client_id,
    product_assignment.assigned_at DESC,
    product_assignment.id DESC
)
UPDATE public.clients client
SET
  primary_product_id = assignment.product_id,
  primary_product_code = assignment.product_code,
  primary_product_name = assignment.product_name
FROM latest_assignment assignment
WHERE assignment.client_id = client.id;

CREATE OR REPLACE FUNCTION public.normalize_client_primary_product()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  catalog_product public.products%ROWTYPE;
BEGIN
  IF NEW.primary_product_id IS NULL THEN
    NEW.primary_product_code := NULL;
    NEW.primary_product_name := NULL;
    RETURN NEW;
  END IF;

  SELECT *
  INTO catalog_product
  FROM public.products
  WHERE id = NEW.primary_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected product no longer exists.'
      USING ERRCODE = '23514';
  END IF;

  IF catalog_product.status <> 'active' THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'The selected product is not active.' USING ERRCODE = '23514';
    ELSIF NEW.primary_product_id IS DISTINCT FROM OLD.primary_product_id THEN
      RAISE EXCEPTION 'The selected product is not active.' USING ERRCODE = '23514';
    END IF;
  END IF;

  NEW.primary_product_code := catalog_product.code;
  NEW.primary_product_name := catalog_product.name;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_15_normalize_client_primary_product
BEFORE INSERT OR UPDATE OF primary_product_id, primary_product_code, primary_product_name
ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.normalize_client_primary_product();

CREATE OR REPLACE FUNCTION public.ensure_primary_product_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assignment_id uuid;
BEGIN
  IF NEW.primary_product_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.client_products (
    client_id,
    product_id,
    product_code,
    product_name,
    status,
    assigned_by,
    assigned_at,
    completed_at,
    removed_at
  )
  VALUES (
    NEW.id,
    NEW.primary_product_id,
    NEW.primary_product_code,
    NEW.primary_product_name,
    'active',
    auth.uid(),
    now(),
    NULL,
    NULL
  )
  ON CONFLICT (client_id, product_id) DO UPDATE
  SET
    product_code = EXCLUDED.product_code,
    product_name = EXCLUDED.product_name,
    status = 'active',
    assigned_by = coalesce(auth.uid(), public.client_products.assigned_by),
    assigned_at = now(),
    completed_at = NULL,
    removed_at = NULL
  RETURNING id INTO assignment_id;

  INSERT INTO public.client_product_deliverables (
    client_product_id,
    source_deliverable_id,
    deliverable_key,
    title,
    description,
    group_name,
    display_order,
    is_required,
    retired_at
  )
  SELECT
    assignment_id,
    definition.id,
    definition.deliverable_key,
    definition.title,
    definition.description,
    definition.group_name,
    definition.display_order,
    definition.is_required,
    NULL
  FROM public.product_deliverables definition
  WHERE definition.product_id = NEW.primary_product_id
    AND definition.is_active
  ON CONFLICT (client_product_id, source_deliverable_id) DO UPDATE
  SET
    deliverable_key = EXCLUDED.deliverable_key,
    title = EXCLUDED.title,
    description = EXCLUDED.description,
    group_name = EXCLUDED.group_name,
    display_order = EXCLUDED.display_order,
    is_required = EXCLUDED.is_required,
    retired_at = NULL;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_ensure_primary_product_assignment
AFTER INSERT OR UPDATE OF primary_product_id
ON public.clients
FOR EACH ROW
WHEN (NEW.primary_product_id IS NOT NULL)
EXECUTE FUNCTION public.ensure_primary_product_assignment();

CREATE OR REPLACE FUNCTION public.sync_client_product_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.client_products
  SET
    product_code = NEW.code,
    product_name = NEW.name
  WHERE product_id = NEW.id
    AND status = 'active';

  UPDATE public.clients
  SET
    primary_product_code = NEW.code,
    primary_product_name = NEW.name
  WHERE primary_product_id = NEW.id;

  RETURN NEW;
END;
$$;

CREATE TABLE public.reporting_geos (
  code text PRIMARY KEY,
  name text NOT NULL,
  sort_order int NOT NULL DEFAULT 1000,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reporting_geos_code_not_blank CHECK (btrim(code) <> ''),
  CONSTRAINT reporting_geos_code_normalized CHECK (code = upper(btrim(code))),
  CONSTRAINT reporting_geos_name_not_blank CHECK (btrim(name) <> '')
);

INSERT INTO public.reporting_geos (code, name, sort_order) VALUES
  ('US', 'United States', 10),
  ('CA', 'Canada', 20),
  ('UK', 'United Kingdom', 30),
  ('AU', 'Australia', 40),
  ('NZ', 'New Zealand', 50),
  ('IE', 'Ireland', 60),
  ('DE', 'Germany', 70),
  ('FR', 'France', 80),
  ('ES', 'Spain', 90),
  ('IT', 'Italy', 100),
  ('PT', 'Portugal', 110),
  ('NL', 'Netherlands', 120),
  ('BE', 'Belgium', 130),
  ('CH', 'Switzerland', 140),
  ('AT', 'Austria', 150),
  ('SE', 'Sweden', 160),
  ('NO', 'Norway', 170),
  ('DK', 'Denmark', 180),
  ('FI', 'Finland', 190),
  ('PL', 'Poland', 200),
  ('BR', 'Brazil', 210),
  ('MX', 'Mexico', 220),
  ('EU', 'European Union', 900),
  ('LATAM', 'Latin America', 910),
  ('WW', 'Worldwide', 920);

-- Preserve production values before enforcing the catalog relationship.
INSERT INTO public.reporting_geos (code, name, sort_order)
SELECT DISTINCT upper(btrim(geo)), upper(btrim(geo)), 950
FROM public.client_test_slots
WHERE nullif(btrim(geo), '') IS NOT NULL
ON CONFLICT (code) DO NOTHING;

UPDATE public.client_test_slots
SET geo = upper(btrim(geo))
WHERE nullif(btrim(geo), '') IS NOT NULL;

ALTER TABLE public.client_test_slots
  ADD CONSTRAINT client_test_slots_geo_fkey
  FOREIGN KEY (geo) REFERENCES public.reporting_geos(code) ON DELETE RESTRICT;

CREATE TRIGGER trg_reporting_geos_updated
BEFORE UPDATE ON public.reporting_geos
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.reporting_geos ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reporting_geos TO authenticated;
GRANT ALL ON public.reporting_geos TO service_role;

CREATE POLICY "active users can read reporting geos"
ON public.reporting_geos
FOR SELECT TO authenticated
USING (public.is_active_user());

CREATE POLICY "managers can manage reporting geos"
ON public.reporting_geos
FOR ALL TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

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
    item_key
  )
  SELECT
    client.id,
    definition.id,
    target_version.id,
    definition.item_key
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

CREATE OR REPLACE FUNCTION public.repair_published_client_checklists()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  published_version_id uuid;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'Only active managers or administrators can repair client checklists.'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO published_version_id
  FROM public.checklist_template_versions
  WHERE status = 'published'
  ORDER BY published_at DESC, id
  LIMIT 1;

  IF published_version_id IS NULL THEN
    RAISE EXCEPTION 'No published checklist version is available.' USING ERRCODE = '23514';
  END IF;

  RETURN public.reconcile_checklist_version(published_version_id);
END;
$$;

REVOKE ALL ON FUNCTION public.repair_published_client_checklists() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.repair_published_client_checklists()
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reconcile_newly_published_checklist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published' THEN
    PERFORM public.reconcile_checklist_version(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_95_reconcile_newly_published_checklist
AFTER UPDATE OF status ON public.checklist_template_versions
FOR EACH ROW EXECUTE FUNCTION public.reconcile_newly_published_checklist();

-- Repair the currently published version once as part of this migration.
SELECT public.reconcile_checklist_version(id)
FROM public.checklist_template_versions
WHERE status = 'published';

COMMIT;

-- Verification: every boolean should be true.
SELECT
  to_regclass('public.reporting_geos') IS NOT NULL AS reporting_geos_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots slot
    LEFT JOIN public.reporting_geos geo ON geo.code = slot.geo
    WHERE slot.geo IS NOT NULL AND geo.code IS NULL
  ) AS every_test_geo_is_registered,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    LEFT JOIN public.products product ON product.id = client.primary_product_id
    WHERE client.primary_product_id IS NOT NULL
      AND (
        product.id IS NULL
        OR client.primary_product_code IS DISTINCT FROM product.code
        OR client.primary_product_name IS DISTINCT FROM product.name
      )
  ) AS client_products_are_synced,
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
  ) AS client_checklists_match_published_version,
  to_regprocedure('public.repair_published_client_checklists()') IS NOT NULL
    AS checklist_repair_ready,
  (SELECT count(*) FROM public.clients WHERE primary_product_id IS NULL)
    AS clients_needing_product_assignment;
