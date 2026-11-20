-- Media Buying Hub V16.3 — client product assignments
--
-- Connects the manager-owned product catalog to clients without adding product
-- deliverables to the global onboarding checklist. Each assignment receives an
-- independent deliverable snapshot, so catalog changes can reach active
-- clients while completed work and historical records remain intact.
--
-- This migration is additive. It does not change client_checklist_items,
-- checklist template versions, or client_progress.
--
-- Apply after 0027_v16_1_product_catalog_foundation.sql.

BEGIN;

CREATE TYPE public.client_product_status AS ENUM ('active', 'completed', 'removed');
CREATE TYPE public.client_deliverable_status AS ENUM ('pending', 'done');

REVOKE ALL ON TYPE public.client_product_status FROM PUBLIC;
REVOKE ALL ON TYPE public.client_deliverable_status FROM PUBLIC;
GRANT USAGE ON TYPE public.client_product_status TO authenticated, service_role;
GRANT USAGE ON TYPE public.client_deliverable_status TO authenticated, service_role;

CREATE TABLE public.client_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_code text NOT NULL,
  product_name text NOT NULL,
  status public.client_product_status NOT NULL DEFAULT 'active',
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  removed_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_products_product_code_not_blank CHECK (btrim(product_code) <> ''),
  CONSTRAINT client_products_product_name_not_blank CHECK (btrim(product_name) <> ''),
  CONSTRAINT client_products_completion_consistent CHECK (
    (status = 'completed' AND completed_at IS NOT NULL AND removed_at IS NULL)
    OR (status = 'removed' AND removed_at IS NOT NULL AND completed_at IS NULL)
    OR (status = 'active' AND completed_at IS NULL AND removed_at IS NULL)
  ),
  UNIQUE (client_id, product_id)
);

CREATE INDEX idx_client_products_client_status
  ON public.client_products (client_id, status, assigned_at);
CREATE INDEX idx_client_products_product_status
  ON public.client_products (product_id, status);

CREATE TABLE public.client_product_deliverables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_product_id uuid NOT NULL
    REFERENCES public.client_products(id) ON DELETE CASCADE,
  source_deliverable_id uuid NOT NULL
    REFERENCES public.product_deliverables(id) ON DELETE RESTRICT,
  deliverable_key text NOT NULL,
  title text NOT NULL,
  description text,
  group_name text,
  display_order int NOT NULL CHECK (display_order > 0),
  is_required boolean NOT NULL DEFAULT true,
  status public.client_deliverable_status NOT NULL DEFAULT 'pending',
  notes text,
  completed_at timestamptz,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_product_deliverables_key_not_blank CHECK (btrim(deliverable_key) <> ''),
  CONSTRAINT client_product_deliverables_title_not_blank CHECK (btrim(title) <> ''),
  CONSTRAINT client_product_deliverables_completion_consistent CHECK (
    (status = 'done' AND completed_at IS NOT NULL)
    OR (status = 'pending' AND completed_at IS NULL)
  ),
  UNIQUE (client_product_id, source_deliverable_id)
);

CREATE INDEX idx_client_product_deliverables_active_order
  ON public.client_product_deliverables (
    client_product_id,
    retired_at,
    display_order
  );

CREATE OR REPLACE FUNCTION public.normalize_client_product_deliverable_progress()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.notes := nullif(btrim(NEW.notes), '');

  IF NEW.status = 'done' THEN
    NEW.completed_at := coalesce(NEW.completed_at, now());
  ELSE
    NEW.completed_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_normalize_client_product_deliverable_progress
BEFORE INSERT OR UPDATE OF status, notes, completed_at
ON public.client_product_deliverables
FOR EACH ROW EXECUTE FUNCTION public.normalize_client_product_deliverable_progress();

CREATE TRIGGER trg_client_products_updated
BEFORE UPDATE ON public.client_products
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_client_product_deliverables_updated
BEFORE UPDATE ON public.client_product_deliverables
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.can_access_client_product(target_client_product_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.client_products assignment
    WHERE assignment.id = target_client_product_id
      AND public.can_access_client(assignment.client_id)
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_client_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_client_product(uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.assign_product_to_client(
  target_client_id uuid,
  target_product_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  catalog_product public.products%ROWTYPE;
  assignment_id uuid;
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'Only active managers or administrators can assign products.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.clients
  WHERE id = target_client_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected client no longer exists.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO catalog_product
  FROM public.products
  WHERE id = target_product_id
    AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected product is not active or no longer exists.'
      USING ERRCODE = 'P0002';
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
    target_client_id,
    catalog_product.id,
    catalog_product.code,
    catalog_product.name,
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
    assigned_by = auth.uid(),
    assigned_at = now(),
    completed_at = NULL,
    removed_at = NULL
  RETURNING id INTO assignment_id;

  -- Retire definitions that no longer belong to the active catalog. Rows are
  -- kept so a future reactivation can restore the previous progress.
  UPDATE public.client_product_deliverables instance
  SET retired_at = now()
  WHERE instance.client_product_id = assignment_id
    AND instance.retired_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.product_deliverables definition
      WHERE definition.id = instance.source_deliverable_id
        AND definition.product_id = target_product_id
        AND definition.is_active
    );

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
  WHERE definition.product_id = target_product_id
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

  RETURN assignment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_product_to_client(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_product_to_client(uuid, uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_client_product_status(
  target_client_product_id uuid,
  requested_status public.client_product_status
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_manager() THEN
    RAISE EXCEPTION 'Only active managers or administrators can change assignment status.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM public.client_products
  WHERE id = target_client_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected product assignment no longer exists.'
      USING ERRCODE = 'P0002';
  END IF;

  IF requested_status = 'completed' AND EXISTS (
    SELECT 1
    FROM public.client_product_deliverables deliverable
    WHERE deliverable.client_product_id = target_client_product_id
      AND deliverable.retired_at IS NULL
      AND deliverable.is_required
      AND deliverable.status <> 'done'
  ) THEN
    RAISE EXCEPTION 'Complete every required deliverable before completing the product.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.client_products
  SET
    status = requested_status,
    completed_at = CASE WHEN requested_status = 'completed' THEN now() ELSE NULL END,
    removed_at = CASE WHEN requested_status = 'removed' THEN now() ELSE NULL END
  WHERE id = target_client_product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_client_product_status(
  uuid,
  public.client_product_status
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_client_product_status(
  uuid,
  public.client_product_status
) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.protect_instantiated_product_deliverable_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (
    NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.deliverable_key IS DISTINCT FROM OLD.deliverable_key
  ) AND EXISTS (
    SELECT 1
    FROM public.client_product_deliverables instance
    WHERE instance.source_deliverable_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Product and deliverable key cannot change after client assignment.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_20_protect_instantiated_product_deliverable_identity
BEFORE UPDATE OF product_id, deliverable_key
ON public.product_deliverables
FOR EACH ROW EXECUTE FUNCTION public.protect_instantiated_product_deliverable_identity();

CREATE OR REPLACE FUNCTION public.sync_product_deliverable_instances()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_active THEN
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
      assignment.id,
      NEW.id,
      NEW.deliverable_key,
      NEW.title,
      NEW.description,
      NEW.group_name,
      NEW.display_order,
      NEW.is_required,
      NULL
    FROM public.client_products assignment
    WHERE assignment.product_id = NEW.product_id
      AND assignment.status = 'active'
    ON CONFLICT (client_product_id, source_deliverable_id) DO UPDATE
    SET
      deliverable_key = EXCLUDED.deliverable_key,
      title = EXCLUDED.title,
      description = EXCLUDED.description,
      group_name = EXCLUDED.group_name,
      display_order = EXCLUDED.display_order,
      is_required = EXCLUDED.is_required,
      retired_at = NULL;
  ELSE
    UPDATE public.client_product_deliverables instance
    SET retired_at = coalesce(instance.retired_at, now())
    FROM public.client_products assignment
    WHERE instance.client_product_id = assignment.id
      AND instance.source_deliverable_id = NEW.id
      AND assignment.status = 'active';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_sync_product_deliverable_instances
AFTER INSERT OR UPDATE OF
  product_id,
  deliverable_key,
  title,
  description,
  group_name,
  display_order,
  is_required,
  is_active
ON public.product_deliverables
FOR EACH ROW EXECUTE FUNCTION public.sync_product_deliverable_instances();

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

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_sync_client_product_snapshot
AFTER UPDATE OF code, name
ON public.products
FOR EACH ROW EXECUTE FUNCTION public.sync_client_product_snapshot();

REVOKE ALL ON public.client_products FROM PUBLIC, authenticated;
REVOKE ALL ON public.client_product_deliverables FROM PUBLIC, authenticated;
GRANT SELECT ON public.client_products TO authenticated;
GRANT SELECT ON public.client_product_deliverables TO authenticated;
GRANT UPDATE (status, notes) ON public.client_product_deliverables TO authenticated;
GRANT ALL ON public.client_products TO service_role;
GRANT ALL ON public.client_product_deliverables TO service_role;

ALTER TABLE public.client_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_product_deliverables ENABLE ROW LEVEL SECURITY;

CREATE POLICY "portfolio members can read client products"
ON public.client_products
FOR SELECT TO authenticated
USING (public.can_access_client(client_id));

CREATE POLICY "portfolio members can read client product deliverables"
ON public.client_product_deliverables
FOR SELECT TO authenticated
USING (public.can_access_client_product(client_product_id));

CREATE POLICY "portfolio members can update client product progress"
ON public.client_product_deliverables
FOR UPDATE TO authenticated
USING (public.can_access_client_product(client_product_id))
WITH CHECK (public.can_access_client_product(client_product_id));

COMMENT ON TABLE public.client_products IS
  'Products assigned to clients, with catalog identity snapshots and lifecycle state.';
COMMENT ON TABLE public.client_product_deliverables IS
  'Independent per-client product deliverable progress; excluded from the global onboarding percentage.';
COMMENT ON FUNCTION public.assign_product_to_client(uuid, uuid) IS
  'Manager-only assignment that snapshots and synchronizes active product deliverables.';

COMMIT;

-- Verification: every boolean should be true. Counts must be zero immediately
-- after applying because existing clients are not assigned automatically.
SELECT
  to_regclass('public.client_products') IS NOT NULL AS client_products_ready,
  to_regclass('public.client_product_deliverables') IS NOT NULL
    AS client_product_deliverables_ready,
  (
    SELECT relrowsecurity
    FROM pg_class
    WHERE oid = 'public.client_products'::regclass
  ) AS client_products_rls_enabled,
  (
    SELECT relrowsecurity
    FROM pg_class
    WHERE oid = 'public.client_product_deliverables'::regclass
  ) AS client_deliverables_rls_enabled,
  to_regprocedure('public.assign_product_to_client(uuid,uuid)') IS NOT NULL
    AS assignment_function_ready,
  to_regprocedure('public.set_client_product_status(uuid,public.client_product_status)')
    IS NOT NULL AS status_function_ready,
  has_table_privilege('authenticated', 'public.client_products', 'SELECT')
    AS authenticated_can_read_assignments,
  NOT has_table_privilege('authenticated', 'public.client_products', 'INSERT')
    AS authenticated_cannot_insert_assignments,
  has_column_privilege(
    'authenticated',
    'public.client_product_deliverables',
    'status',
    'UPDATE'
  ) AS authenticated_can_update_progress,
  NOT has_column_privilege(
    'authenticated',
    'public.client_product_deliverables',
    'title',
    'UPDATE'
  ) AS authenticated_cannot_edit_snapshot,
  NOT EXISTS (SELECT 1 FROM public.client_products)
    AS no_assignments_seeded,
  NOT EXISTS (SELECT 1 FROM public.client_product_deliverables)
    AS no_client_deliverables_seeded;
