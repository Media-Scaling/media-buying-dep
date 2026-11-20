-- Media Buying Hub V16.4 — active product progress policy
--
-- Product progress may only change while its client assignment is active.
-- The V16.4 interface also enforces this state, while this policy prevents a
-- stale or handcrafted request from changing completed or removed history.
--
-- Apply after 0028_v16_3_client_product_assignments.sql.

BEGIN;

CREATE OR REPLACE FUNCTION public.require_active_catalog_product_on_reactivation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'active'
     AND OLD.status IS DISTINCT FROM 'active'
     AND NOT EXISTS (
       SELECT 1
       FROM public.products product
       WHERE product.id = NEW.product_id
         AND product.status = 'active'
     ) THEN
    RAISE EXCEPTION 'Restore the catalog product before reactivating this assignment.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_require_active_catalog_product_on_reactivation
BEFORE UPDATE OF status
ON public.client_products
FOR EACH ROW EXECUTE FUNCTION public.require_active_catalog_product_on_reactivation();

CREATE OR REPLACE FUNCTION public.can_update_client_product(
  target_client_product_id uuid
)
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
      AND assignment.status = 'active'
      AND public.can_access_client(assignment.client_id)
  );
$$;

REVOKE ALL ON FUNCTION public.can_update_client_product(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_update_client_product(uuid)
  TO authenticated, service_role;

DROP POLICY IF EXISTS "portfolio members can update client product progress"
ON public.client_product_deliverables;

CREATE POLICY "portfolio members can update active client product progress"
ON public.client_product_deliverables
FOR UPDATE TO authenticated
USING (public.can_update_client_product(client_product_id))
WITH CHECK (public.can_update_client_product(client_product_id));

COMMENT ON FUNCTION public.can_update_client_product(uuid) IS
  'Returns true only when the user can access the client and the product assignment is active.';

COMMIT;

-- Verification: every boolean should be true.
SELECT
  to_regprocedure('public.can_update_client_product(uuid)') IS NOT NULL
    AS active_progress_guard_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.client_products'::regclass
      AND tgname = 'trg_10_require_active_catalog_product_on_reactivation'
      AND NOT tgisinternal
  ) AS reactivation_guard_ready,
  NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'client_product_deliverables'
      AND policyname = 'portfolio members can update client product progress'
  ) AS permissive_update_policy_removed,
  EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'client_product_deliverables'
      AND policyname = 'portfolio members can update active client product progress'
      AND coalesce(qual, '') LIKE '%can_update_client_product%'
      AND coalesce(with_check, '') LIKE '%can_update_client_product%'
  ) AS active_only_update_policy_ready,
  has_column_privilege(
    'authenticated',
    'public.client_product_deliverables',
    'status',
    'UPDATE'
  ) AS progress_column_update_ready,
  NOT has_column_privilege(
    'authenticated',
    'public.client_product_deliverables',
    'title',
    'UPDATE'
  ) AS snapshot_still_protected;
