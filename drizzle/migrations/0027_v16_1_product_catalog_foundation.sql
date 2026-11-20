-- Media Buying Hub V16.1 — commercial product catalog foundation
--
-- Creates the configurable catalog for services/programs contracted from
-- Media Scaling and their deliverables. This is intentionally separate from the
-- ecommerce product text used by test slots and pricing checks.
--
-- This migration is additive: clients.program, clients.package,
-- client_test_slots.product, and product_pricing_checks.product remain
-- unchanged. No catalog products are seeded without manager validation.
--
-- Apply after 0026_v15_4_dynamic_checklist_consumers.sql.

BEGIN;

CREATE TYPE public.catalog_product_status AS ENUM ('active', 'archived');

REVOKE ALL ON TYPE public.catalog_product_status FROM PUBLIC;
GRANT USAGE ON TYPE public.catalog_product_status TO authenticated;
GRANT USAGE ON TYPE public.catalog_product_status TO service_role;

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  name text NOT NULL,
  description text,
  operational_notes text,
  commercial_notes text,
  status public.catalog_product_status NOT NULL DEFAULT 'active',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT products_code_not_blank CHECK (btrim(code) <> ''),
  CONSTRAINT products_code_format CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]*$'),
  CONSTRAINT products_name_not_blank CHECK (btrim(name) <> '')
);

CREATE UNIQUE INDEX products_code_unique ON public.products (code);
CREATE INDEX idx_products_status_name ON public.products (status, name);

CREATE TABLE public.product_deliverables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  deliverable_key text NOT NULL,
  title text NOT NULL,
  description text,
  group_name text,
  display_order int NOT NULL CHECK (display_order > 0),
  is_required boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_deliverables_key_not_blank CHECK (btrim(deliverable_key) <> ''),
  CONSTRAINT product_deliverables_key_format
    CHECK (deliverable_key ~ '^[a-z0-9][a-z0-9_-]*$'),
  CONSTRAINT product_deliverables_title_not_blank CHECK (btrim(title) <> ''),
  UNIQUE (product_id, deliverable_key),
  UNIQUE (product_id, display_order)
);

CREATE INDEX idx_product_deliverables_active_order
  ON public.product_deliverables (product_id, is_active, display_order);

CREATE OR REPLACE FUNCTION public.normalize_catalog_product()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      NEW.created_by := auth.uid();
    ELSE
      NEW.created_by := OLD.created_by;
    END IF;
  END IF;

  NEW.code := upper(regexp_replace(btrim(NEW.code), '[[:space:]]+', '-', 'g'));
  NEW.name := btrim(NEW.name);
  NEW.description := nullif(btrim(NEW.description), '');
  NEW.operational_notes := nullif(btrim(NEW.operational_notes), '');
  NEW.commercial_notes := nullif(btrim(NEW.commercial_notes), '');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_normalize_catalog_product
BEFORE INSERT OR UPDATE
ON public.products
FOR EACH ROW EXECUTE FUNCTION public.normalize_catalog_product();

CREATE OR REPLACE FUNCTION public.normalize_product_deliverable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.deliverable_key := lower(
    regexp_replace(btrim(NEW.deliverable_key), '[[:space:]]+', '-', 'g')
  );
  NEW.title := btrim(NEW.title);
  NEW.description := nullif(btrim(NEW.description), '');
  NEW.group_name := nullif(btrim(NEW.group_name), '');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_normalize_product_deliverable
BEFORE INSERT OR UPDATE OF deliverable_key, title, description, group_name
ON public.product_deliverables
FOR EACH ROW EXECUTE FUNCTION public.normalize_product_deliverable();

CREATE TRIGGER trg_products_updated
BEFORE UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_product_deliverables_updated
BEFORE UPDATE ON public.product_deliverables
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

GRANT SELECT, INSERT, UPDATE ON public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.product_deliverables TO authenticated;
GRANT ALL ON public.products TO service_role;
GRANT ALL ON public.product_deliverables TO service_role;
REVOKE DELETE ON public.products FROM authenticated;
REVOKE DELETE ON public.product_deliverables FROM authenticated;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_deliverables ENABLE ROW LEVEL SECURITY;

CREATE POLICY "active users can read available products"
ON public.products
FOR SELECT TO authenticated
USING (
  public.is_active_user()
  AND (status = 'active' OR public.is_manager())
);

CREATE POLICY "managers can create products"
ON public.products
FOR INSERT TO authenticated
WITH CHECK (public.is_manager());

CREATE POLICY "managers can update products"
ON public.products
FOR UPDATE TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

CREATE POLICY "active users can read available product deliverables"
ON public.product_deliverables
FOR SELECT TO authenticated
USING (
  public.is_active_user()
  AND (
    public.is_manager()
    OR (
      is_active
      AND EXISTS (
        SELECT 1
        FROM public.products product
        WHERE product.id = product_id
          AND product.status = 'active'
      )
    )
  )
);

CREATE POLICY "managers can create product deliverables"
ON public.product_deliverables
FOR INSERT TO authenticated
WITH CHECK (public.is_manager());

CREATE POLICY "managers can update product deliverables"
ON public.product_deliverables
FOR UPDATE TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

COMMENT ON TABLE public.products IS
  'Manager-configured commercial products contracted from Media Scaling; not ecommerce products under test.';
COMMENT ON TABLE public.product_deliverables IS
  'Ordered deliverable definitions belonging to a commercial catalog product.';
COMMENT ON COLUMN public.products.code IS
  'Stable uppercase product identifier used by integrations and future imports.';

COMMIT;

-- Verification: every boolean should be true. Counts must remain zero until a
-- manager validates and creates the real catalog through the application.
SELECT
  to_regclass('public.products') IS NOT NULL AS products_ready,
  to_regclass('public.product_deliverables') IS NOT NULL AS deliverables_ready,
  (
    SELECT relrowsecurity
    FROM pg_class
    WHERE oid = 'public.products'::regclass
  ) AS products_rls_enabled,
  (
    SELECT relrowsecurity
    FROM pg_class
    WHERE oid = 'public.product_deliverables'::regclass
  ) AS deliverables_rls_enabled,
  has_table_privilege('authenticated', 'public.products', 'SELECT')
    AS authenticated_can_read_products,
  NOT has_table_privilege('authenticated', 'public.products', 'DELETE')
    AS authenticated_cannot_delete_products,
  NOT has_table_privilege('authenticated', 'public.product_deliverables', 'DELETE')
    AS authenticated_cannot_delete_deliverables,
  NOT EXISTS (SELECT 1 FROM public.products)
    AS no_unapproved_products_seeded,
  NOT EXISTS (SELECT 1 FROM public.product_deliverables)
    AS no_unapproved_deliverables_seeded;
