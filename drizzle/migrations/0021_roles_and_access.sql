-- 0021 - Roles and access (part 2 of 2): roles, visibility, writes, Client Partner users
--
-- Release "Roles and access". Decisions by Jesiel (2026-11-30, 2026-12-01, 2026-12-04).
-- Needs 0020 (enum values 'media_buyer' and 'client_partner') committed first.
--
-- Roles, highest first: admin > manager > media_buyer > client_partner > viewer.
--
-- 1. Legacy roles. 'account_manager' and 'tech' are no longer used: every write maps them
--    to 'media_buyer' (trigger trg_04_map_legacy_role, so the deployed app keeps working)
--    and CHECK profiles_role_current forbids them. Existing rows are migrated (none in
--    production when this ran). The two enum labels are dropped in Database cleanup.
--
-- 2. Client Partner users. client_partners.profile_id (unique) links a list entry to the
--    Hub user of that Client Partner; clients.client_partner_user_id is the client's
--    Client Partner user. They stay consistent through trg_06_sync_client_partner_user:
--      * setting client_partner_id sets client_partner_user_id to that entry's linked user
--        (NULL when the entry is not linked);
--      * setting only client_partner_user_id (an active client_partner user) sets
--        client_partner_id to the entry linked to that user (NULL when none);
--      * clearing client_partner_id clears client_partner_user_id.
--    client_partner_user_id is a bookkeeping field (no last_update move, no history row);
--    client_partner_id changes are still logged.
--    RPC public.link_client_partner(cp, profile) links them (admins only).
--
-- 3. Read scope (RLS on clients and every client-scoped table through
--    private.accessible_client_ids()):
--      admin, manager, viewer: every client; media_buyer: assigned_am_id = self;
--      client_partner: client_partner_user_id = self.
--    Views are security_invoker and the report/dashboard RPCs are SECURITY INVOKER, so
--    aggregates only count visible clients. am_operation_overview drops its
--    can_read_all() guard: media buyers and Client Partners get rows for their own
--    clients only.
--
-- 4. Writes.
--      admin: everything. Team & access (transfer, offboard, reactivate, roles, links)
--        and Settings (stage requirements, statuses, Client Partner, niche, close model
--        and CRM lists, operational groups) are admin only from now on.
--      manager: every client-data write on every client.
--      media_buyer: the same writes on their own clients; creates ad tests.
--      client_partner: inserts clients (Client Partner = self, no Media Buyer, stage
--        Onboarding with the default status) and updates detail fields of their own
--        clients. Never stage, status, Media Buyer or Client Partner; never requirements,
--        assets, ad tests, runs or reports.
--      viewer: nothing (own profile fields and own notifications only, as before).
--
-- 5. Every current client's Media Buyer (assigned_am_id) is Jesiel
--    (jesiel@mediascaling.com).
--
-- Non-destructive: adds columns, functions, a trigger and a constraint; replaces
-- functions, policies and two views (columns appended only).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Legacy roles
-- ---------------------------------------------------------------------------

UPDATE public.profiles SET role = 'media_buyer' WHERE role IN ('account_manager', 'tech');

CREATE OR REPLACE FUNCTION private.map_legacy_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Deprecated since 0021: both legacy roles became Media Buyer.
  IF NEW.role IN ('account_manager', 'tech') THEN
    NEW.role := 'media_buyer';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.map_legacy_role() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_04_map_legacy_role ON public.profiles;
CREATE TRIGGER trg_04_map_legacy_role
  BEFORE INSERT OR UPDATE OF role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.map_legacy_role();

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_current CHECK (role NOT IN ('account_manager', 'tech'));

-- ---------------------------------------------------------------------------
-- 2. Client Partner users: columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.client_partners
  ADD COLUMN profile_id uuid NULL REFERENCES public.profiles (id) ON DELETE SET NULL;
ALTER TABLE public.client_partners
  ADD CONSTRAINT client_partners_profile_id_key UNIQUE (profile_id);
COMMENT ON COLUMN public.client_partners.profile_id IS
  'Hub user of this Client Partner (role client_partner). Set only by public.link_client_partner. Since 0021.';

ALTER TABLE public.clients
  ADD COLUMN client_partner_user_id uuid NULL REFERENCES public.profiles (id) ON DELETE SET NULL;
CREATE INDEX idx_clients_client_partner_user ON public.clients (client_partner_user_id);
COMMENT ON COLUMN public.clients.client_partner_user_id IS
  'Client Partner user of this client; decides what a client_partner user sees. Kept in sync with client_partner_id by trg_06_sync_client_partner_user. Since 0021.';

-- Bookkeeping: the derived user column never moves last_update nor writes history.
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update', 'onboarding_started_at', 'stage_entered_at', 'client_partner_user_id']::text[] $$;

-- ---------------------------------------------------------------------------
-- 3. Role helpers
-- ---------------------------------------------------------------------------

-- Role of the signed-in user; NULL when signed out, unknown or deactivated.
CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.role FROM public.profiles p WHERE p.id = auth.uid() AND p.is_active;
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(private.current_user_role() = 'admin'::public.user_role, false);
$$;

REVOKE ALL ON FUNCTION private.current_user_role(), private.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_user_role(), private.is_admin() TO authenticated, service_role;

-- Unchanged meaning: active admin or manager. Kept for client delete and client fields.
CREATE OR REPLACE FUNCTION private.is_manager()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(private.current_user_role() IN ('admin'::public.user_role, 'manager'::public.user_role), false);
$$;

-- Unchanged meaning: reads every client (admin, manager, viewer).
CREATE OR REPLACE FUNCTION private.can_read_all()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(private.current_user_role() IN
    ('admin'::public.user_role, 'manager'::public.user_role, 'viewer'::public.user_role), false);
$$;

-- Since 0021: writes client data (ads side). Client Partners and viewers do not.
CREATE OR REPLACE FUNCTION private.can_write()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(private.current_user_role() IN
    ('admin'::public.user_role, 'manager'::public.user_role, 'media_buyer'::public.user_role), false);
$$;

CREATE OR REPLACE FUNCTION private.accessible_client_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id
  FROM public.clients c
  CROSS JOIN (SELECT private.current_user_role() AS r) me
  WHERE me.r IN ('admin'::public.user_role, 'manager'::public.user_role, 'viewer'::public.user_role)
     OR (me.r = 'media_buyer'::public.user_role AND c.assigned_am_id = auth.uid())
     OR (me.r = 'client_partner'::public.user_role AND c.client_partner_user_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION private.writable_client_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id
  FROM public.clients c
  CROSS JOIN (SELECT private.current_user_role() AS r) me
  WHERE me.r IN ('admin'::public.user_role, 'manager'::public.user_role)
     OR (me.r = 'media_buyer'::public.user_role AND c.assigned_am_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- 4. Policies
-- ---------------------------------------------------------------------------

DROP POLICY clients_select ON public.clients;
CREATE POLICY clients_select ON public.clients FOR SELECT TO authenticated USING (
  (SELECT private.can_read_all())
  OR (assigned_am_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'media_buyer'::public.user_role)
  OR (client_partner_user_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'client_partner'::public.user_role)
);

DROP POLICY clients_insert ON public.clients;
CREATE POLICY clients_insert ON public.clients FOR INSERT TO authenticated WITH CHECK (
  (SELECT private.is_manager())
  OR (assigned_am_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'media_buyer'::public.user_role)
  OR (client_partner_user_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'client_partner'::public.user_role)
);

DROP POLICY clients_update ON public.clients;
CREATE POLICY clients_update ON public.clients FOR UPDATE TO authenticated
USING (
  (SELECT private.is_manager())
  OR (assigned_am_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'media_buyer'::public.user_role)
  OR (client_partner_user_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'client_partner'::public.user_role)
)
WITH CHECK (
  (SELECT private.is_manager())
  OR (assigned_am_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'media_buyer'::public.user_role)
  OR (client_partner_user_id = (SELECT auth.uid())
      AND (SELECT private.current_user_role()) = 'client_partner'::public.user_role)
);

-- Settings lists and operational groups: admin only (was admin or manager).
ALTER POLICY stage_requirements_insert ON public.stage_requirements WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY stage_requirements_update ON public.stage_requirements
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY client_statuses_insert ON public.client_statuses WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY client_statuses_update ON public.client_statuses
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY client_partners_insert ON public.client_partners WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY client_partners_update ON public.client_partners
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY niches_insert ON public.niches WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY niches_update ON public.niches
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY close_models_insert ON public.close_models WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY close_models_update ON public.close_models
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY crms_insert ON public.crms WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY crms_update ON public.crms
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY operational_groups_insert ON public.operational_groups WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY operational_groups_update ON public.operational_groups
  USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY operational_group_memberships_insert ON public.operational_group_memberships
  WITH CHECK ((SELECT private.is_admin()));
ALTER POLICY operational_group_memberships_delete ON public.operational_group_memberships
  USING ((SELECT private.is_admin()));

-- Unchanged policies that now follow the helpers above:
--   client_assets, client_requirements, performance_reports, performance_report_campaigns,
--   ad_test_runs: read = accessible_client_ids(), write = writable_client_ids();
--   ad_tests: read = every active user, insert/update = can_write();
--   activity_events, client_daily_snapshots: accessible_client_ids();
--   clients delete: is_manager(); notifications and profiles: own rows.

-- ---------------------------------------------------------------------------
-- 5. Client triggers
-- ---------------------------------------------------------------------------

-- Field rules by role for API users (migrations, RPCs and the service role skip them).
CREATE OR REPLACE FUNCTION private.protect_managed_client_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  my_role public.user_role;
  linked_partner uuid;
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  my_role := private.current_user_role();

  IF my_role = 'client_partner' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.client_partner_user_id IS NULL THEN
        NEW.client_partner_user_id := auth.uid();
      ELSIF NEW.client_partner_user_id <> auth.uid() THEN
        RAISE EXCEPTION 'You can only create clients with yourself as the Client Partner.'
          USING ERRCODE = '42501';
      END IF;
      SELECT cp.id INTO linked_partner FROM public.client_partners cp WHERE cp.profile_id = auth.uid();
      IF NEW.client_partner_id IS NOT NULL AND NEW.client_partner_id IS DISTINCT FROM linked_partner THEN
        RAISE EXCEPTION 'You can only create clients with yourself as the Client Partner.'
          USING ERRCODE = '42501';
      END IF;
      NEW.client_partner_id := linked_partner;
      IF NEW.assigned_am_id IS NOT NULL THEN
        RAISE EXCEPTION 'Client Partners cannot choose a client''s Media Buyer.' USING ERRCODE = '42501';
      END IF;
      IF NEW.phase IS DISTINCT FROM 'Onboarding'::public.client_phase THEN
        RAISE EXCEPTION 'A new client starts in Onboarding.' USING ERRCODE = '42501';
      END IF;
      -- trg_00_sync_client_status_catalog already filled an empty status with the default.
      IF NOT EXISTS (
        SELECT 1 FROM public.client_statuses s
        WHERE s.id = NEW.status_id AND s.is_default AND s.behavior = 'Onboarding'
      ) THEN
        RAISE EXCEPTION 'A new client starts with the default Onboarding status.' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.phase IS DISTINCT FROM OLD.phase THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s stage.' USING ERRCODE = '42501';
      END IF;
      IF NEW.status_id IS DISTINCT FROM OLD.status_id THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s status.' USING ERRCODE = '42501';
      END IF;
      IF NEW.assigned_am_id IS DISTINCT FROM OLD.assigned_am_id THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s Media Buyer.' USING ERRCODE = '42501';
      END IF;
      IF NEW.client_partner_id IS DISTINCT FROM OLD.client_partner_id
         OR NEW.client_partner_user_id IS DISTINCT FROM OLD.client_partner_user_id THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s Client Partner.' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NOT private.is_manager()
     AND NEW.assigned_am_id IS DISTINCT FROM OLD.assigned_am_id THEN
    RAISE EXCEPTION 'Only managers can reassign a client.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.protect_managed_client_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER trg_05_protect_managed_client_fields ON public.clients;
CREATE TRIGGER trg_05_protect_managed_client_fields
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION private.protect_managed_client_fields();

CREATE OR REPLACE FUNCTION private.sync_client_partner_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  partner_changed boolean := TG_OP = 'INSERT' OR NEW.client_partner_id IS DISTINCT FROM OLD.client_partner_id;
  user_changed boolean := TG_OP = 'INSERT' OR NEW.client_partner_user_id IS DISTINCT FROM OLD.client_partner_user_id;
  target public.profiles%ROWTYPE;
BEGIN
  IF partner_changed AND NEW.client_partner_id IS NOT NULL THEN
    -- The list entry decides: its linked user, or nobody while it is not linked.
    NEW.client_partner_user_id :=
      (SELECT cp.profile_id FROM public.client_partners cp WHERE cp.id = NEW.client_partner_id);
  ELSIF user_changed AND NEW.client_partner_user_id IS NOT NULL THEN
    SELECT * INTO target FROM public.profiles p WHERE p.id = NEW.client_partner_user_id;
    IF NOT FOUND OR NOT target.is_active OR target.role <> 'client_partner' THEN
      RAISE EXCEPTION 'Choose an active user with the Client Partner role.' USING ERRCODE = '23514';
    END IF;
    NEW.client_partner_id :=
      (SELECT cp.id FROM public.client_partners cp WHERE cp.profile_id = NEW.client_partner_user_id);
  ELSIF partner_changed AND TG_OP = 'UPDATE' THEN
    -- Client Partner cleared.
    NEW.client_partner_user_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_client_partner_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_06_sync_client_partner_user
  BEFORE INSERT OR UPDATE OF client_partner_id, client_partner_user_id ON public.clients
  FOR EACH ROW EXECUTE FUNCTION private.sync_client_partner_user();

-- ---------------------------------------------------------------------------
-- 6. Team & access (admin only), import and owners
--   transfer_clients, offboard_team_member, reactivate_team_member: admins only (was
--   managers). A client's Media Buyer (assigned_am_id) must be an active admin, manager or
--   media_buyer. import_clients: admins, managers and media buyers. Offboarded people
--   are left as viewer (was account_manager).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
 RETURNS TABLE(source_row integer, client_id uuid, client_name text, business text, outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
#variable_conflict use_column
DECLARE
  actor public.profiles%ROWTYPE;
  item jsonb;
  item_index integer := 0;
  row_value integer;
  assigned_value uuid;
  created_id uuid;
  name_value text;
  business_value text;
  status_value uuid;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF jsonb_typeof(batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The import payload must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(batch) = 0 OR jsonb_array_length(batch) > 500 THEN
    RAISE EXCEPTION 'An import must contain between 1 and 500 clients.' USING ERRCODE = '22023';
  END IF;
  IF octet_length(batch::text) > 5 * 1024 * 1024 THEN
    RAISE EXCEPTION 'The import payload must be 5 MB or smaller.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active THEN
    RAISE EXCEPTION 'Only active users can import clients.' USING ERRCODE = '42501';
  END IF;
  IF actor.role = 'viewer' THEN
    RAISE EXCEPTION 'Viewers have read-only access and cannot import clients.' USING ERRCODE = '42501';
  END IF;
  IF actor.role NOT IN ('admin', 'manager', 'media_buyer') THEN
    RAISE EXCEPTION 'Only admins, managers and Media Buyers can import clients.' USING ERRCODE = '42501';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    item_index := item_index + 1;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Import item % must be a JSON object.', item_index USING ERRCODE = '22023';
    END IF;
    IF coalesce(item->>'row_number', '') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Import item % has an invalid row number.', item_index USING ERRCODE = '22023';
    END IF;
    row_value := (item->>'row_number')::integer;
    IF nullif(btrim(item->>'name'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: client name is required.', row_value USING ERRCODE = '23502';
    END IF;
    IF nullif(btrim(item->>'assigned_am_id'), '') IS NULL THEN
      IF NOT actor.is_manager THEN
        RAISE EXCEPTION 'Row %: owner is required.', row_value USING ERRCODE = '23502';
      END IF;
    ELSE
      IF btrim(item->>'assigned_am_id') !~* uuid_pattern THEN
        RAISE EXCEPTION 'Row %: owner is invalid.', row_value USING ERRCODE = '22023';
      END IF;
      assigned_value := btrim(item->>'assigned_am_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role IN ('admin', 'manager', 'media_buyer')) THEN
        RAISE EXCEPTION 'Row %: owner is not active.', row_value USING ERRCODE = '23514';
      END IF;
      IF NOT actor.is_manager AND assigned_value <> actor.id THEN
        RAISE EXCEPTION 'You can import clients only into your own portfolio.' USING ERRCODE = '42501';
      END IF;
    END IF;
    IF nullif(btrim(item->>'client_partner'), '') IS NOT NULL
       AND nullif(btrim(item->>'client_partner_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: send client_partner_id (an id from the Client Partner list), not a name.', row_value
        USING ERRCODE = '22023';
    END IF;
    IF nullif(btrim(item->>'niche'), '') IS NOT NULL
       AND nullif(btrim(item->>'niche_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: send niche_id (an id from the niche list), not a name.', row_value
        USING ERRCODE = '22023';
    END IF;
    IF nullif(btrim(item->>'client_partner_id'), '') IS NOT NULL THEN
      IF btrim(item->>'client_partner_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.client_partners p
           WHERE p.id = btrim(item->>'client_partner_id')::uuid AND p.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: Client Partner is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'niche_id'), '') IS NOT NULL THEN
      IF btrim(item->>'niche_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.niches n
           WHERE n.id = btrim(item->>'niche_id')::uuid AND n.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: niche is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'close_model_id'), '') IS NOT NULL THEN
      IF btrim(item->>'close_model_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.close_models m
           WHERE m.id = btrim(item->>'close_model_id')::uuid AND m.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: close model is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'crm_id'), '') IS NOT NULL THEN
      IF btrim(item->>'crm_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.crms r
           WHERE r.id = btrim(item->>'crm_id')::uuid AND r.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: CRM is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
        nullif(btrim(item->>'status'), '')::public.client_status,
        nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
        nullif(btrim(item->>'close_model'), '')::public.close_model,
        nullif(btrim(item->>'phase'), '')::public.client_phase,
        nullif(btrim(item->>'ticket'), '')::numeric,
        nullif(btrim(item->>'monthly_ad_budget'), '')::numeric;
    EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
      RAISE EXCEPTION 'Row %: invalid value (%).', row_value, SQLERRM USING ERRCODE = '22023';
    END;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(batch) AS e(item) GROUP BY (e.item->>'row_number')::integer HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'The import payload contains repeated row numbers.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(batch) AS e(item)
    GROUP BY lower(btrim(e.item->>'name')), lower(btrim(coalesce(e.item->>'business', '')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload repeats the same client and business.' USING ERRCODE = '23505';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch) ORDER BY (value->>'row_number')::integer
  LOOP
    row_value := (item->>'row_number')::integer;
    name_value := btrim(item->>'name');
    business_value := nullif(btrim(item->>'business'), '');
    created_id := NULL;
    -- The CSV carries a status behavior; it maps to that behavior's default catalog status.
    SELECT s.id INTO status_value FROM public.client_statuses s
    WHERE s.is_default
      AND s.behavior = coalesce(nullif(btrim(item->>'status'), '')::public.client_status, 'Onboarding');
    IF status_value IS NULL THEN
      RAISE EXCEPTION 'Row %: no default catalog status for this status.', row_value USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.clients (
      name, business, assigned_am_id, client_partner_id, niche_id, close_model_id, crm_id, offer,
      status_id, onboarding_form, ticket, close_model, monthly_ad_budget, crm, website_platform,
      ad_account_id, phase, missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner_id'), '')::uuid,
      nullif(btrim(item->>'niche_id'), '')::uuid,
      nullif(btrim(item->>'close_model_id'), '')::uuid,
      nullif(btrim(item->>'crm_id'), '')::uuid,
      nullif(btrim(item->>'offer'), '')::public.client_offer,
      status_value,
      nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
      nullif(btrim(item->>'ticket'), '')::numeric,
      nullif(btrim(item->>'close_model'), '')::public.close_model,
      nullif(btrim(item->>'monthly_ad_budget'), '')::numeric,
      nullif(btrim(item->>'crm'), ''),
      nullif(btrim(item->>'website_platform'), ''),
      nullif(btrim(item->>'ad_account_id'), ''),
      coalesce(nullif(btrim(item->>'phase'), '')::public.client_phase, 'Onboarding'),
      nullif(btrim(item->>'missing_from_client'), ''),
      nullif(btrim(item->>'next_step'), ''),
      nullif(btrim(item->>'links'), ''),
      nullif(btrim(item->>'notes'), '')
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO created_id;
    source_row := row_value;
    client_id := created_id;
    client_name := name_value;
    business := business_value;
    outcome := CASE WHEN created_id IS NULL THEN 'skipped_duplicate' ELSE 'created' END;
    RETURN NEXT;
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION private.apply_client_assignments(assignments jsonb, required_owner uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
DECLARE
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  item jsonb;
  item_index bigint;
  client_value uuid;
  recipient_value uuid;
  client_row record;
  recipient_row public.profiles%ROWTYPE;
  client_ids uuid[] := ARRAY[]::uuid[];
  recipient_ids uuid[] := ARRAY[]::uuid[];
  moved jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(assignments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Client assignments must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(assignments) > 1000 THEN
    RAISE EXCEPTION 'Move at most 1000 clients at a time.' USING ERRCODE = '22023';
  END IF;

  FOR item, item_index IN
    SELECT e.value, e.ordinality FROM jsonb_array_elements(assignments) WITH ORDINALITY AS e
  LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Assignment % must be an object with client_id and to_profile_id.', item_index
        USING ERRCODE = '22023';
    END IF;
    IF coalesce(btrim(item->>'client_id'), '') !~* uuid_pattern THEN
      RAISE EXCEPTION 'Assignment %: client_id is not a valid id.', item_index USING ERRCODE = '22023';
    END IF;
    IF coalesce(btrim(item->>'to_profile_id'), '') !~* uuid_pattern THEN
      RAISE EXCEPTION 'Assignment %: to_profile_id is not a valid id.', item_index USING ERRCODE = '22023';
    END IF;
    client_value := btrim(item->>'client_id')::uuid;
    recipient_value := btrim(item->>'to_profile_id')::uuid;

    SELECT c.id, c.name, c.assigned_am_id INTO client_row
    FROM public.clients c WHERE c.id = client_value
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Assignment %: client not found.', item_index USING ERRCODE = 'P0002';
    END IF;
    IF client_value = ANY (client_ids) THEN
      RAISE EXCEPTION 'Client "%" appears more than once.', client_row.name USING ERRCODE = '22023';
    END IF;
    IF required_owner IS NOT NULL THEN
      IF client_row.assigned_am_id IS DISTINCT FROM required_owner THEN
        RAISE EXCEPTION 'Client "%" is not in this person''s portfolio.', client_row.name
          USING ERRCODE = '23514';
      END IF;
      IF recipient_value = required_owner THEN
        RAISE EXCEPTION 'Choose someone other than the person leaving for client "%".', client_row.name
          USING ERRCODE = '23514';
      END IF;
    END IF;

    -- FOR SHARE: the new owner cannot be offboarded while this transfer runs.
    SELECT * INTO recipient_row FROM public.profiles p WHERE p.id = recipient_value FOR SHARE;
    IF NOT FOUND OR NOT recipient_row.is_active THEN
      RAISE EXCEPTION 'Choose an active Media Buyer for client "%".', client_row.name
        USING ERRCODE = '23514';
    END IF;
    IF recipient_row.role NOT IN ('admin', 'manager', 'media_buyer') THEN
      RAISE EXCEPTION 'Only Media Buyers, managers and admins can run a client''s ads (client "%").', client_row.name
        USING ERRCODE = '23514';
    END IF;

    client_ids := client_ids || client_value;
    recipient_ids := recipient_ids || recipient_value;
    IF client_row.assigned_am_id IS DISTINCT FROM recipient_value THEN
      moved := moved || jsonb_build_array(jsonb_build_object(
        'client_id', client_value,
        'from_profile_id', client_row.assigned_am_id,
        'to_profile_id', recipient_value
      ));
    END IF;
  END LOOP;

  -- One statement: assignment events fire per row, pipeline snapshots once.
  UPDATE public.clients c
  SET assigned_am_id = a.to_profile_id
  FROM unnest(client_ids, recipient_ids) AS a(client_id, to_profile_id)
  WHERE c.id = a.client_id
    AND c.assigned_am_id IS DISTINCT FROM a.to_profile_id;

  RETURN moved;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.offboard_team_member(target_user_id uuid, reassign_to_id uuid DEFAULT NULL::uuid, client_assignments jsonb DEFAULT NULL::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
  recipient public.profiles%ROWTYPE;
  listed_ids text[];
  plan jsonb;
  moved jsonb;
  moved_clients integer := 0;
  missing_count integer;
  grouped jsonb;
  event_payload jsonb;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only active administrators can offboard team members.' USING ERRCODE = '42501';
  END IF;
  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot deactivate your own access.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT target.is_active THEN
    RAISE EXCEPTION 'This account is already deactivated.' USING ERRCODE = '23514';
  END IF;
  IF target.role IN ('admin', 'manager') AND actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can offboard managers or administrators.' USING ERRCODE = '42501';
  END IF;
  IF target.role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id <> target.id AND p.role = 'admin' AND p.is_active) THEN
    RAISE EXCEPTION 'The last active administrator cannot be deactivated.' USING ERRCODE = '23514';
  END IF;

  IF client_assignments IS NOT NULL AND jsonb_typeof(client_assignments) <> 'array' THEN
    RAISE EXCEPTION 'Client assignments must be a JSON array.' USING ERRCODE = '22023';
  END IF;

  IF reassign_to_id IS NOT NULL THEN
    IF reassign_to_id = target_user_id THEN
      RAISE EXCEPTION 'The portfolio must be assigned to someone else.' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO recipient FROM public.profiles WHERE id = reassign_to_id FOR SHARE;
    IF NOT FOUND OR NOT recipient.is_active THEN
      RAISE EXCEPTION 'Choose an active Media Buyer for the portfolio.' USING ERRCODE = '23514';
    END IF;
    IF recipient.role NOT IN ('admin', 'manager', 'media_buyer') THEN
      RAISE EXCEPTION 'Only Media Buyers, managers and admins can receive a client portfolio.' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Lock the portfolio so it cannot change while it is being split.
  PERFORM 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id FOR UPDATE;

  SELECT coalesce(array_agg(lower(btrim(e.value->>'client_id'))), ARRAY[]::text[])
  INTO listed_ids
  FROM jsonb_array_elements(coalesce(client_assignments, '[]'::jsonb)) AS e
  WHERE jsonb_typeof(e.value) = 'object';

  IF reassign_to_id IS NULL THEN
    SELECT count(*) INTO missing_count
    FROM public.clients c
    WHERE c.assigned_am_id = target_user_id AND NOT (c.id::text = ANY (listed_ids));
    IF missing_count > 0 THEN
      IF client_assignments IS NULL THEN
        RAISE EXCEPTION 'Choose an active Media Buyer to receive this portfolio.' USING ERRCODE = '23514';
      END IF;
      RAISE EXCEPTION 'Choose a new owner for every client of this person (% without one).', missing_count
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Listed clients first, then the default owner for everything not listed.
  plan := coalesce(client_assignments, '[]'::jsonb) || coalesce((
    SELECT jsonb_agg(jsonb_build_object('client_id', c.id, 'to_profile_id', reassign_to_id) ORDER BY c.name, c.id)
    FROM public.clients c
    WHERE reassign_to_id IS NOT NULL
      AND c.assigned_am_id = target_user_id
      AND NOT (c.id::text = ANY (listed_ids))
  ), '[]'::jsonb);

  moved := private.apply_client_assignments(plan, target_user_id);
  moved_clients := jsonb_array_length(moved);

  IF EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'This person still owns clients. Choose a new owner for every client before deactivating.'
      USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.operational_group_memberships WHERE profile_id = target_user_id;
  UPDATE public.profiles SET role = 'viewer', is_active = false, deactivated_at = now()
  WHERE id = target_user_id;

  -- Client ids grouped by new owner; counts only if the list would not fit the event.
  SELECT coalesce(jsonb_agg(g.entry ORDER BY g.entry->>'to_profile_id'), '[]'::jsonb) INTO grouped
  FROM (
    SELECT jsonb_build_object(
      'to_profile_id', m.value->>'to_profile_id',
      'clients', count(*),
      'client_ids', jsonb_agg(m.value->>'client_id' ORDER BY m.value->>'client_id')
    ) AS entry
    FROM jsonb_array_elements(moved) AS m
    GROUP BY m.value->>'to_profile_id'
  ) g;
  event_payload := jsonb_build_object(
    'previous_role', target.role,
    'reassigned_to', reassign_to_id,
    'moved_clients', moved_clients,
    'assignments', grouped
  );
  IF octet_length(event_payload::text) > 15000 THEN
    event_payload := jsonb_set(event_payload, '{assignments}', (
      SELECT coalesce(jsonb_agg(x.value - 'client_ids'), '[]'::jsonb) FROM jsonb_array_elements(grouped) AS x
    ));
  END IF;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES ('user.offboarded', auth.uid(), target_user_id, 'profile', target_user_id, event_payload);

  RETURN moved_clients;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reactivate_team_member(target_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only active administrators can reactivate team members.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF target.is_active THEN
    RAISE EXCEPTION 'This account is already active.' USING ERRCODE = '23514';
  END IF;
  IF NOT private.is_allowed_email((SELECT u.email FROM auth.users u WHERE u.id = target_user_id)) THEN
    RAISE EXCEPTION 'Only @mediascaling.com accounts can be given access.' USING ERRCODE = '42501';
  END IF;
  IF target.role IN ('admin', 'manager') AND actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can reactivate managers or administrators.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.profiles SET role = 'viewer', is_active = true, deactivated_at = NULL WHERE id = target_user_id;
  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES ('user.reactivated', auth.uid(), target_user_id, 'profile', target_user_id,
    jsonb_build_object('role', 'viewer'));
END;
$fn$;

CREATE OR REPLACE FUNCTION public.transfer_clients(assignments jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $fn$
DECLARE
  actor public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only active administrators can transfer clients.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(assignments) = 'array' AND jsonb_array_length(assignments) = 0 THEN
    RAISE EXCEPTION 'Choose at least one client to transfer.' USING ERRCODE = '22023';
  END IF;
  -- Each moved client is logged by trg_capture_client_assignment_event (client.reassigned).
  RETURN jsonb_array_length(private.apply_client_assignments(assignments));
END;
$fn$;

-- Settings lists: admins only (was admins and managers). Bodies unchanged otherwise.

CREATE OR REPLACE FUNCTION public.import_client_partners(names text[])
 RETURNS TABLE(id uuid, name text, outcome text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
#variable_conflict use_column
DECLARE
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage Client Partners.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(p.sort_order), 0) INTO next_order FROM public.client_partners p;
  FOR item IN
    SELECT s.normalized FROM (
      SELECT DISTINCT ON (lower(private.normalize_lookup_name(u.raw)))
        private.normalize_lookup_name(u.raw) AS normalized, u.ord
      FROM unnest(names) WITH ORDINALITY AS u(raw, ord)
      WHERE private.normalize_lookup_name(u.raw) IS NOT NULL
      ORDER BY lower(private.normalize_lookup_name(u.raw)), u.ord
    ) s ORDER BY s.ord
  LOOP
    IF char_length(item) > 120 THEN
      RAISE EXCEPTION 'Name is too long (max 120 characters): %', left(item, 40) || '…' USING ERRCODE = '22001';
    END IF;
    SELECT p.id INTO found_id FROM public.client_partners p
    WHERE p.archived_at IS NULL AND lower(p.name) = lower(item);
    IF FOUND THEN
      id := found_id; name := item; outcome := 'existing';
      SELECT p.name INTO name FROM public.client_partners p WHERE p.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT p.id INTO found_id FROM public.client_partners p
    WHERE p.archived_at IS NOT NULL AND lower(p.name) = lower(item)
    ORDER BY p.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.client_partners p SET archived_at = NULL WHERE p.id = found_id
      RETURNING p.id, p.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.client_partners (name, sort_order) VALUES (item, next_order)
    RETURNING client_partners.id, client_partners.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.import_close_models(names text[])
 RETURNS TABLE(id uuid, name text, outcome text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
#variable_conflict use_column
DECLARE
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage close models.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(m.sort_order), 0) INTO next_order FROM public.close_models m;
  FOR item IN
    SELECT s.normalized FROM (
      SELECT DISTINCT ON (lower(private.normalize_lookup_name(u.raw)))
        private.normalize_lookup_name(u.raw) AS normalized, u.ord
      FROM unnest(names) WITH ORDINALITY AS u(raw, ord)
      WHERE private.normalize_lookup_name(u.raw) IS NOT NULL
      ORDER BY lower(private.normalize_lookup_name(u.raw)), u.ord
    ) s ORDER BY s.ord
  LOOP
    IF char_length(item) > 120 THEN
      RAISE EXCEPTION 'Name is too long (max 120 characters): %', left(item, 40) || '…' USING ERRCODE = '22001';
    END IF;
    SELECT m.id INTO found_id FROM public.close_models m
    WHERE m.archived_at IS NULL AND lower(m.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT m.name INTO name FROM public.close_models m WHERE m.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT m.id INTO found_id FROM public.close_models m
    WHERE m.archived_at IS NOT NULL AND lower(m.name) = lower(item)
    ORDER BY m.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.close_models m SET archived_at = NULL WHERE m.id = found_id
      RETURNING m.id, m.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.close_models (name, sort_order) VALUES (item, next_order)
    RETURNING close_models.id, close_models.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.import_crms(names text[])
 RETURNS TABLE(id uuid, name text, outcome text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
#variable_conflict use_column
DECLARE
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage CRMs.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(r.sort_order), 0) INTO next_order FROM public.crms r;
  FOR item IN
    SELECT s.normalized FROM (
      SELECT DISTINCT ON (lower(private.normalize_lookup_name(u.raw)))
        private.normalize_lookup_name(u.raw) AS normalized, u.ord
      FROM unnest(names) WITH ORDINALITY AS u(raw, ord)
      WHERE private.normalize_lookup_name(u.raw) IS NOT NULL
      ORDER BY lower(private.normalize_lookup_name(u.raw)), u.ord
    ) s ORDER BY s.ord
  LOOP
    IF char_length(item) > 120 THEN
      RAISE EXCEPTION 'Name is too long (max 120 characters): %', left(item, 40) || '…' USING ERRCODE = '22001';
    END IF;
    SELECT r.id INTO found_id FROM public.crms r
    WHERE r.archived_at IS NULL AND lower(r.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT r.name INTO name FROM public.crms r WHERE r.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT r.id INTO found_id FROM public.crms r
    WHERE r.archived_at IS NOT NULL AND lower(r.name) = lower(item)
    ORDER BY r.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.crms r SET archived_at = NULL WHERE r.id = found_id
      RETURNING r.id, r.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.crms (name, sort_order) VALUES (item, next_order)
    RETURNING crms.id, crms.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.import_niches(names text[])
 RETURNS TABLE(id uuid, name text, outcome text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
#variable_conflict use_column
DECLARE
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage niches.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(n.sort_order), 0) INTO next_order FROM public.niches n;
  FOR item IN
    SELECT s.normalized FROM (
      SELECT DISTINCT ON (lower(private.normalize_lookup_name(u.raw)))
        private.normalize_lookup_name(u.raw) AS normalized, u.ord
      FROM unnest(names) WITH ORDINALITY AS u(raw, ord)
      WHERE private.normalize_lookup_name(u.raw) IS NOT NULL
      ORDER BY lower(private.normalize_lookup_name(u.raw)), u.ord
    ) s ORDER BY s.ord
  LOOP
    IF char_length(item) > 120 THEN
      RAISE EXCEPTION 'Name is too long (max 120 characters): %', left(item, 40) || '…' USING ERRCODE = '22001';
    END IF;
    SELECT n.id INTO found_id FROM public.niches n
    WHERE n.archived_at IS NULL AND lower(n.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT n.name INTO name FROM public.niches n WHERE n.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT n.id INTO found_id FROM public.niches n
    WHERE n.archived_at IS NOT NULL AND lower(n.name) = lower(item)
    ORDER BY n.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.niches n SET archived_at = NULL WHERE n.id = found_id
      RETURNING n.id, n.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.niches (name, sort_order) VALUES (item, next_order)
    RETURNING niches.id, niches.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.import_stage_requirements(stage client_phase, names text[])
 RETURNS TABLE(id uuid, name text, outcome text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
#variable_conflict use_column
DECLARE
  target public.client_phase := import_stage_requirements.stage;
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage stage requirements.' USING ERRCODE = '42501';
  END IF;
  IF target IS NULL OR target = 'Paused' THEN
    RAISE EXCEPTION 'Choose a delivery stage (Paused has no requirements).' USING ERRCODE = '22023';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(r.sort_order), 0) INTO next_order
  FROM public.stage_requirements r WHERE r.stage = target;
  FOR item IN
    SELECT s.normalized FROM (
      SELECT DISTINCT ON (lower(private.normalize_lookup_name(u.raw)))
        private.normalize_lookup_name(u.raw) AS normalized, u.ord
      FROM unnest(names) WITH ORDINALITY AS u(raw, ord)
      WHERE private.normalize_lookup_name(u.raw) IS NOT NULL
      ORDER BY lower(private.normalize_lookup_name(u.raw)), u.ord
    ) s ORDER BY s.ord
  LOOP
    IF char_length(item) > 120 THEN
      RAISE EXCEPTION 'Name is too long (max 120 characters): %', left(item, 40) || '…' USING ERRCODE = '22001';
    END IF;
    SELECT r.id INTO found_id FROM public.stage_requirements r
    WHERE r.stage = target AND r.archived_at IS NULL AND lower(r.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT r.name INTO name FROM public.stage_requirements r WHERE r.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT r.id INTO found_id FROM public.stage_requirements r
    WHERE r.stage = target AND r.archived_at IS NOT NULL AND lower(r.name) = lower(item)
    ORDER BY r.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.stage_requirements r SET archived_at = NULL WHERE r.id = found_id
      RETURNING r.id, r.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.stage_requirements (stage, name, sort_order) VALUES (target, item, next_order)
    RETURNING stage_requirements.id, stage_requirements.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reorder_client_partners(ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage Client Partners.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.client_partners p SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE p.id = o.id AND p.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reorder_close_models(ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage close models.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.close_models m SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE m.id = o.id AND m.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reorder_crms(ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage CRMs.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.crms r SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE r.id = o.id AND r.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reorder_niches(ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage niches.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.niches n SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE n.id = o.id AND n.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reorder_stage_requirements(stage client_phase, ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $fn$
DECLARE
  target public.client_phase := reorder_stage_requirements.stage;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only admins can manage stage requirements.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.stage_requirements r SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE r.id = o.id AND r.stage = target AND r.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 7. Roles and Client Partner links
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_user_role(target_user_id uuid, requested_role public.user_role)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  IF requested_role IS NULL THEN
    RAISE EXCEPTION 'Choose a valid role.' USING ERRCODE = '22004';
  END IF;
  -- Deprecated since 0021: both legacy roles became Media Buyer.
  IF requested_role IN ('account_manager', 'tech') THEN
    requested_role := 'media_buyer';
  END IF;
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only active administrators can change roles.' USING ERRCODE = '42501';
  END IF;
  IF target_user_id = actor.id THEN
    RAISE EXCEPTION 'You cannot change your own role.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT target.is_active THEN
    RAISE EXCEPTION 'Restore this account before changing its role.' USING ERRCODE = '23514';
  END IF;
  IF target.role = requested_role THEN
    RETURN;
  END IF;
  IF requested_role IN ('client_partner', 'viewer')
     AND EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'This person is the Media Buyer of clients. Choose a new Media Buyer for them before changing the role to %.',
      CASE requested_role WHEN 'client_partner' THEN 'Client Partner' ELSE 'Viewer' END
      USING ERRCODE = '23514';
  END IF;
  UPDATE public.profiles SET role = requested_role WHERE id = target_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.link_client_partner(p_client_partner_id uuid, p_profile_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  partner public.client_partners%ROWTYPE;
  target public.profiles%ROWTYPE;
  other_name text;
  linked integer;
BEGIN
  IF NOT private.is_admin() THEN
    RAISE EXCEPTION 'Only active administrators can link Client Partners.' USING ERRCODE = '42501';
  END IF;
  IF p_client_partner_id IS NULL OR p_profile_id IS NULL THEN
    RAISE EXCEPTION 'Choose a Client Partner and a user.' USING ERRCODE = '22004';
  END IF;

  SELECT * INTO partner FROM public.client_partners cp WHERE cp.id = p_client_partner_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client Partner not found.' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO target FROM public.profiles p WHERE p.id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT target.is_active THEN
    RAISE EXCEPTION 'This user is deactivated. Restore the account first.' USING ERRCODE = '23514';
  END IF;
  IF target.role NOT IN ('viewer', 'client_partner') THEN
    RAISE EXCEPTION 'Only a Viewer or a Client Partner user can be linked to a Client Partner (this user is %).',
      CASE target.role
        WHEN 'admin' THEN 'an Admin'
        WHEN 'manager' THEN 'a Manager'
        ELSE 'a Media Buyer'
      END
      USING ERRCODE = '23514';
  END IF;
  IF partner.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Client Partner "%" is archived. Restore it first.', partner.name USING ERRCODE = '23514';
  END IF;
  IF partner.profile_id IS NOT NULL AND partner.profile_id <> p_profile_id THEN
    SELECT coalesce(p.full_name, p.email) INTO other_name FROM public.profiles p WHERE p.id = partner.profile_id;
    RAISE EXCEPTION 'Client Partner "%" is already linked to %.', partner.name, other_name USING ERRCODE = '23505';
  END IF;
  SELECT cp.name INTO other_name FROM public.client_partners cp
  WHERE cp.profile_id = p_profile_id AND cp.id <> p_client_partner_id;
  IF FOUND THEN
    RAISE EXCEPTION '% is already linked to Client Partner "%".', coalesce(target.full_name, target.email), other_name
      USING ERRCODE = '23505';
  END IF;

  IF target.role <> 'client_partner' THEN
    UPDATE public.profiles SET role = 'client_partner' WHERE id = p_profile_id;
  END IF;
  IF partner.profile_id IS DISTINCT FROM p_profile_id THEN
    UPDATE public.client_partners SET profile_id = p_profile_id WHERE id = p_client_partner_id;
  END IF;
  UPDATE public.clients c SET client_partner_user_id = p_profile_id
  WHERE c.client_partner_id = p_client_partner_id
    AND c.client_partner_user_id IS DISTINCT FROM p_profile_id;

  SELECT count(*)::int INTO linked FROM public.clients c WHERE c.client_partner_id = p_client_partner_id;
  RETURN linked;
END;
$$;

COMMENT ON FUNCTION public.link_client_partner(uuid, uuid) IS
  'Admins only. Links a Client Partner list entry to a Hub user: the user becomes role client_partner (allowed from viewer or client_partner), client_partners.profile_id is set and every client of that entry gets client_partner_user_id. Idempotent. Returns the number of clients of that Client Partner. Since 0021.';

REVOKE ALL ON FUNCTION public.link_client_partner(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_client_partner(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Views
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
WITH active_requirements AS (
  -- Archived requirements are out of every count.
  SELECT cr.client_id, r.stage, r.legacy_asset, cr.status, cr.status_changed_at
  FROM public.client_requirements cr
  JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
),
asset_counts AS (
  SELECT a.client_id,
    count(*)::int AS assets_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS assets_done,
    count(*) FILTER (WHERE a.status = 'In progress')::int AS assets_in_progress,
    count(*) FILTER (WHERE a.status = 'Sent')::int AS assets_sent,
    count(*) FILTER (WHERE a.status = 'Not approved')::int AS assets_not_approved,
    count(*) FILTER (WHERE a.status = 'Not started')::int AS assets_not_started,
    coalesce(bool_or(a.legacy_asset = 'vsl_recorded' AND a.status = 'Approved'), false) AS vsl_recorded,
    max(a.status_changed_at) AS last_asset_update
  FROM active_requirements a
  GROUP BY a.client_id
),
stage_counts AS (
  -- Active requirements of the client's current phase (none for Paused).
  SELECT a.client_id,
    count(*)::int AS stage_requirements_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS stage_requirements_done
  FROM active_requirements a
  JOIN public.clients c ON c.id = a.client_id AND c.phase = a.stage
  GROUP BY a.client_id
),
tests AS (
  -- Since 0017: runs of ad tests for this client (a test run for two clients counts once on each).
  SELECT t.client_id,
    count(*)::int AS ad_tests_total,
    count(*) FILTER (WHERE t.status = 'Live')::int AS ad_tests_live,
    count(*) FILTER (WHERE t.status = 'Winner')::int AS ad_tests_winners
  FROM public.ad_test_runs t
  GROUP BY t.client_id
),
base AS (
  SELECT
    c.id AS client_id,
    c.name,
    c.business,
    -- Since 0021: the linked Client Partner user's name, else the list name.
    coalesce(cpu.full_name, cp.name) AS client_partner,
    c.assigned_am_id,
    c.status_id,
    s.key AS status_key,
    s.name AS status_name,
    s.color AS status_color,
    s.behavior AS status_behavior,
    c.offer,
    c.onboarding_form,
    c.ticket,
    c.close_model,
    c.monthly_ad_budget,
    c.crm,
    c.website_platform,
    c.ad_account_id,
    c.phase,
    c.missing_from_client,
    c.next_step,
    c.links,
    c.notes,
    c.last_update,
    c.created_at,
    c.updated_at,
    CASE WHEN c.phase = 'Paused' THEN NULL
      ELSE array_position(enum_range(NULL::public.client_phase), c.phase)
    END AS stage_number,
    coalesce(ac.assets_total, 0) AS assets_total,
    coalesce(ac.assets_done, 0) AS assets_done,
    coalesce(ac.assets_in_progress, 0) AS assets_in_progress,
    coalesce(ac.assets_sent, 0) AS assets_sent,
    coalesce(ac.assets_not_approved, 0) AS assets_not_approved,
    coalesce(ac.assets_not_started, 0) AS assets_not_started,
    coalesce(ac.vsl_recorded, false) AS vsl_recorded,
    ac.last_asset_update,
    coalesce(t.ad_tests_total, 0) AS ad_tests_total,
    coalesce(t.ad_tests_live, 0) AS ad_tests_live,
    coalesce(t.ad_tests_winners, 0) AS ad_tests_winners,
    (c.phase = 'Paused' OR s.behavior = 'Paused') AS is_paused,
    (s.behavior = 'Churn') AS is_churned,
    (private.business_today() - private.business_date(c.last_update))::int AS days_since_update,
    coalesce(m.report_count, 0) AS mtd_report_count,
    m.covered_from AS mtd_covered_from,
    m.covered_to AS mtd_covered_to,
    coalesce(m.covered_days, 0) AS mtd_covered_days,
    m.spend AS mtd_spend,
    m.impressions AS mtd_impressions,
    m.clicks AS mtd_clicks,
    m.leads AS mtd_leads,
    m.booked_calls AS mtd_booked_calls,
    m.ctr AS mtd_ctr,
    m.cpc AS mtd_cpc,
    m.cpl AS mtd_cpl,
    m.cost_per_booked_call AS mtd_cost_per_booked_call,
    c.client_partner_id,
    c.niche_id,
    n.name AS niche_name,
    m.page_views AS mtd_page_views,
    m.sales AS mtd_sales,
    m.revenue AS mtd_revenue,
    m.connect_rate AS mtd_connect_rate,
    m.cost_per_sale AS mtd_cost_per_sale,
    m.roas AS mtd_roas,
    m.opt_in_rate AS mtd_opt_in_rate,
    m.booking_rate AS mtd_booking_rate,
    m.close_rate AS mtd_close_rate,
    c.close_model_id,
    cm.name AS close_model_name,
    c.crm_id,
    cr.name AS crm_name,
    coalesce(sc.stage_requirements_total, 0) AS stage_requirements_total,
    coalesce(sc.stage_requirements_done, 0) AS stage_requirements_done,
    c.onboarding_started_at,
    c.stage_entered_at,
    (private.business_today() - private.business_date(c.stage_entered_at))::int AS days_in_stage,
    c.client_partner_user_id
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.profiles cpu ON cpu.id = c.client_partner_user_id
  LEFT JOIN public.niches n ON n.id = c.niche_id
  LEFT JOIN public.close_models cm ON cm.id = c.close_model_id
  LEFT JOIN public.crms cr ON cr.id = c.crm_id
  LEFT JOIN asset_counts ac ON ac.client_id = c.id
  LEFT JOIN stage_counts sc ON sc.client_id = c.id
  LEFT JOIN tests t ON t.client_id = c.id
  LEFT JOIN public.client_performance_month_to_date m ON m.client_id = c.id
),
flags AS (
  SELECT base.*,
    (base.is_paused OR base.is_churned) AS is_inactive,
    NOT base.is_churned AS in_pipeline,
    (NOT (base.is_paused OR base.is_churned) AND coalesce(base.stage_number, 0) >= 5) AS ads_live,
    (NOT (base.is_paused OR base.is_churned)
      AND base.days_since_update >= private.stall_days()) AS is_stalled
  FROM base
),
reasons AS (
  -- Needs attention is disabled since 0013 (backlog C9): no reason is computed.
  -- The previous rules are kept in docs/DATA_MODEL.md for the redesign.
  SELECT flags.*,
    ARRAY[]::text[] AS attention_reasons
  FROM flags
)
SELECT
  client_id,
  name,
  business,
  client_partner,
  assigned_am_id,
  status_id,
  status_key,
  status_name,
  status_color,
  status_behavior,
  offer,
  onboarding_form,
  ticket,
  close_model,
  monthly_ad_budget,
  crm,
  website_platform,
  ad_account_id,
  phase,
  missing_from_client,
  next_step,
  links,
  notes,
  last_update,
  created_at,
  updated_at,
  stage_number,
  7 AS stage_total,
  CASE WHEN stage_number IS NULL THEN NULL ELSE round(stage_number * 100.0 / 7)::int END AS stage_pct,
  assets_total,
  assets_done,
  assets_in_progress,
  assets_sent,
  assets_not_approved,
  assets_not_started,
  CASE WHEN assets_total > 0 THEN round(assets_done * 100.0 / assets_total)::int ELSE 0 END AS assets_pct,
  vsl_recorded,
  last_asset_update,
  ad_tests_total,
  ad_tests_live,
  ad_tests_winners,
  is_paused,
  is_churned,
  is_inactive,
  in_pipeline,
  CASE WHEN is_churned THEN NULL
    WHEN is_paused THEN 'Paused'::public.client_phase
    ELSE phase
  END AS pipeline_column,
  ads_live,
  (in_pipeline AND NOT is_paused AND NOT ads_live) AS is_building,
  days_since_update,
  is_stalled,
  attention_reasons,
  false AS needs_attention,
  0 AS risk_score,
  mtd_report_count,
  mtd_covered_from,
  mtd_covered_to,
  mtd_covered_days,
  mtd_spend,
  mtd_impressions,
  mtd_clicks,
  mtd_leads,
  mtd_booked_calls,
  mtd_ctr,
  mtd_cpc,
  mtd_cpl,
  mtd_cost_per_booked_call,
  client_partner_id,
  niche_id,
  niche_name,
  mtd_page_views,
  mtd_sales,
  mtd_revenue,
  mtd_connect_rate,
  mtd_cost_per_sale,
  mtd_roas,
  mtd_opt_in_rate,
  mtd_booking_rate,
  mtd_close_rate,
  close_model_id,
  close_model_name,
  crm_id,
  crm_name,
  stage_requirements_total,
  stage_requirements_done,
  onboarding_started_at,
  stage_entered_at,
  days_in_stage,
  client_partner_user_id
FROM reasons;

COMMENT ON COLUMN public.client_overview.client_partner IS
  'Client Partner display name: the linked user''s full_name (client_partner_user_id) when there is one, else the list name (client_partner_id). Since 0021.';
COMMENT ON COLUMN public.client_overview.client_partner_user_id IS
  'Client Partner user of this client (clients.client_partner_user_id). Since 0021.';

-- Same columns; the can_read_all() guard is gone: RLS on client_overview limits a
-- media buyer or Client Partner to their own clients.
CREATE OR REPLACE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT o.assigned_am_id AS am_id,
  count(*)::integer AS clients,
  count(*) FILTER (WHERE o.status_behavior = 'Active')::integer AS clients_active,
  count(*) FILTER (WHERE o.status_behavior = 'Onboarding')::integer AS clients_onboarding,
  count(*) FILTER (WHERE o.is_paused AND NOT o.is_churned)::integer AS clients_paused,
  count(*) FILTER (WHERE o.is_churned)::integer AS clients_churn,
  count(*) FILTER (WHERE o.is_building)::integer AS clients_building,
  count(*) FILTER (WHERE o.ads_live)::integer AS clients_live,
  coalesce(sum(o.assets_done) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_done,
  coalesce(sum(o.assets_total) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_total,
  coalesce(sum(o.assets_sent) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_awaiting_approval,
  coalesce(sum(o.assets_not_approved) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_not_approved,
  count(*) FILTER (WHERE 'waiting_on_client' = ANY (o.attention_reasons))::integer AS clients_missing_info,
  count(*) FILTER (WHERE o.is_stalled)::integer AS clients_stale,
  count(*) FILTER (WHERE 'no_report' = ANY (o.attention_reasons))::integer AS clients_no_report,
  coalesce(sum(o.ad_tests_live), 0)::integer AS ad_tests_live,
  coalesce(sum(o.mtd_spend) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS spend,
  coalesce(sum(o.mtd_leads) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS leads,
  coalesce(sum(o.mtd_booked_calls) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS booked_calls,
  coalesce(
    array_agg(DISTINCT btrim(o.client_partner) ORDER BY btrim(o.client_partner))
      FILTER (WHERE coalesce(btrim(o.client_partner), '') <> ''),
    ARRAY[]::text[]
  ) AS client_partners,
  coalesce(
    array_agg(DISTINCT o.client_partner_id) FILTER (WHERE o.client_partner_id IS NOT NULL),
    ARRAY[]::uuid[]
  ) AS client_partner_ids
FROM public.client_overview o
GROUP BY o.assigned_am_id;

-- ---------------------------------------------------------------------------
-- 9. Data: Jesiel runs the ads of every current client
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  jesiel uuid;
  moved integer;
BEGIN
  SELECT p.id INTO jesiel FROM public.profiles p WHERE lower(p.email) = 'jesiel@mediascaling.com';
  IF jesiel IS NULL THEN
    RAISE EXCEPTION '0021: profile jesiel@mediascaling.com not found.';
  END IF;
  UPDATE public.clients c SET assigned_am_id = jesiel WHERE c.assigned_am_id IS DISTINCT FROM jesiel;
  GET DIAGNOSTICS moved = ROW_COUNT;
  RAISE NOTICE '0021: % client(s) moved to jesiel@mediascaling.com as Media Buyer.', moved;
END;
$$;

COMMIT;

-- Verification (read-only):
-- SELECT role, count(*) FROM public.profiles GROUP BY 1;
-- SELECT c.name, p.email FROM public.clients c LEFT JOIN public.profiles p ON p.id = c.assigned_am_id;
-- SELECT polname, pg_get_expr(polqual, polrelid) FROM pg_policy WHERE polrelid = 'public.clients'::regclass;
