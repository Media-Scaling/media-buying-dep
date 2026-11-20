-- Media Buying Hub V18.1 — editable custom status behavior
--
-- Custom statuses may change their operational behavior even when assigned.
-- The compatibility enum on every linked client is updated in the same
-- transaction. The four system-default mappings remain protected.

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_client_status_catalog()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  selected_status public.client_statuses%ROWTYPE;
BEGIN
  IF NEW.status_id IS NOT NULL THEN
    SELECT *
    INTO selected_status
    FROM public.client_statuses
    WHERE id = NEW.status_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Client status not found.' USING ERRCODE = '23503';
    END IF;

    IF TG_OP = 'INSERT' OR NEW.status_id IS DISTINCT FROM OLD.status_id THEN
      IF NOT selected_status.is_active THEN
        RAISE EXCEPTION 'Archived client statuses cannot be newly assigned.'
          USING ERRCODE = '23514';
      END IF;

      NEW.status := selected_status.legacy_status;
    ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
      -- A catalog behavior update changes the compatibility enum while keeping
      -- the same catalog status. Direct legacy writes still map to a default.
      IF NEW.status IS DISTINCT FROM selected_status.legacy_status THEN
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
    END IF;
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

CREATE OR REPLACE FUNCTION public.protect_client_status_behavior()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.is_default
     AND NEW.legacy_status IS DISTINCT FROM OLD.legacy_status THEN
    RAISE EXCEPTION 'System-default status behavior cannot be changed.'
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

CREATE OR REPLACE FUNCTION public.sync_clients_for_status_behavior()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.legacy_status IS DISTINCT FROM OLD.legacy_status THEN
    UPDATE public.clients
    SET status = NEW.legacy_status
    WHERE status_id = NEW.id
      AND status IS DISTINCT FROM NEW.legacy_status;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_20_sync_clients_for_status_behavior
ON public.client_statuses;

CREATE TRIGGER trg_20_sync_clients_for_status_behavior
AFTER UPDATE OF legacy_status ON public.client_statuses
FOR EACH ROW EXECUTE FUNCTION public.sync_clients_for_status_behavior();

-- The client form reserves ownership and product assignment for managers. RLS
-- already prevents AMs from moving a client outside their portfolio, while
-- this trigger also protects the product assignment from direct API writes.
CREATE OR REPLACE FUNCTION public.protect_managed_client_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user = 'authenticated' AND NOT public.is_manager() THEN
    IF NEW.assigned_am_id IS DISTINCT FROM OLD.assigned_am_id THEN
      RAISE EXCEPTION 'Only managers can reassign a client.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.primary_product_id IS DISTINCT FROM OLD.primary_product_id THEN
      RAISE EXCEPTION 'Only managers can change the primary product.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.checklist_template_version_id IS DISTINCT FROM OLD.checklist_template_version_id THEN
      RAISE EXCEPTION 'Only managers can change the client process version.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_05_protect_managed_client_fields
ON public.clients;

CREATE TRIGGER trg_05_protect_managed_client_fields
BEFORE UPDATE OF assigned_am_id, primary_product_id, checklist_template_version_id
ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.protect_managed_client_fields();

COMMIT;

-- Verification: all values should be true.
SELECT
  to_regprocedure('public.sync_clients_for_status_behavior()') IS NOT NULL
    AS behavior_sync_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_20_sync_clients_for_status_behavior'
      AND NOT tgisinternal
  ) AS behavior_sync_trigger_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_05_protect_managed_client_fields'
      AND NOT tgisinternal
  ) AS managed_client_fields_protected,
  NOT EXISTS (
    SELECT 1
    FROM public.clients client
    JOIN public.client_statuses status_definition
      ON status_definition.id = client.status_id
    WHERE client.status IS DISTINCT FROM status_definition.legacy_status
  ) AS all_client_behaviors_synced,
  (
    SELECT count(*) = 4
      AND count(DISTINCT legacy_status) = 4
    FROM public.client_statuses
    WHERE is_default
  ) AS default_behavior_map_valid,
  NOT has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
    AS am_cannot_update_entire_profile,
  has_column_privilege('authenticated', 'public.profiles', 'full_name', 'UPDATE')
    AS am_can_update_own_name,
  NOT has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
    AS am_cannot_update_role,
  EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'clients'
      AND cmd = 'UPDATE'
      AND coalesce(qual, '') LIKE '%assigned_am_id%auth.uid()%'
      AND coalesce(with_check, '') LIKE '%assigned_am_id%auth.uid()%'
  ) AS am_client_updates_scoped_to_portfolio;
