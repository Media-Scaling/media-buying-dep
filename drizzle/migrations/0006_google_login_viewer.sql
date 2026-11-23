-- 0006: Google sign-in restricted to @mediascaling.com; new users start as read-only 'viewer'.
--
-- 1. private.is_allowed_email(): the one place that defines the allowed domain.
-- 2. public.hook_before_user_created(): Supabase Auth Hook "Before User Created".
--    Rejects (HTTP 403) any sign-up whose e-mail is not @mediascaling.com, for every
--    method (Google OAuth, e-mail, invites). Must be enabled in Auth > Hooks.
-- 3. handle_new_user(): new profiles are 'viewer' (the first profile ever is still 'admin');
--    the name comes from Google ('full_name' or 'name'). Defense in depth: a profile whose
--    e-mail is outside the domain is created with is_active = false. Every policy and RPC
--    already requires an active profile, so that account reads and writes nothing.
-- 4. Viewer is read-only: it reads every client (like a manager), but every write policy and
--    write RPC requires private.can_write() (active and role <> 'viewer'). A viewer can still
--    mark its own notifications read and edit its own full_name (existing column grants).
-- 5. set_user_role accepts 'viewer'; reactivate_team_member restores people as 'viewer' and
--    refuses accounts outside the domain.

-- ---------------------------------------------------------------------------
-- Defaults and helpers
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'viewer';

CREATE OR REPLACE FUNCTION private.is_allowed_email(email text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT coalesce(lower(btrim(email)) ~ '^[^@[:space:]]+@mediascaling\.com$', false);
$$;

-- Reads every client: admins, managers and viewers.
CREATE OR REPLACE FUNCTION private.can_read_all()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT p.is_active
      AND p.role IN ('admin'::public.user_role, 'manager'::public.user_role, 'viewer'::public.user_role)
    FROM public.profiles p WHERE p.id = auth.uid()
  ), false);
$$;

-- May write at all (each table still applies its own ownership rules).
CREATE OR REPLACE FUNCTION private.can_write()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT p.is_active AND p.role <> 'viewer'::public.user_role
    FROM public.profiles p WHERE p.id = auth.uid()
  ), false);
$$;

-- Clients the caller can read (viewers: all).
CREATE OR REPLACE FUNCTION private.accessible_client_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id FROM public.clients c
  WHERE private.is_active_user() AND (private.can_read_all() OR c.assigned_am_id = auth.uid());
$$;

-- Clients the caller can change (viewers: none).
CREATE OR REPLACE FUNCTION private.writable_client_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id FROM public.clients c
  WHERE private.can_write() AND (private.is_manager() OR c.assigned_am_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION private.writable_report_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id FROM public.performance_reports r
  WHERE r.client_id IN (SELECT private.writable_client_ids());
$$;

REVOKE ALL ON FUNCTION private.is_allowed_email(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.can_read_all() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_write() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.writable_client_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.writable_report_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_read_all() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_write() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.writable_client_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.writable_report_ids() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Auth hook: Before User Created
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.hook_before_user_created(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF private.is_allowed_email(event->'user'->>'email') THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Only @mediascaling.com accounts can access Media Buying Hub.'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.hook_before_user_created(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created(jsonb) TO supabase_auth_admin;
GRANT USAGE ON SCHEMA private TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION private.is_allowed_email(text) TO supabase_auth_admin;

-- ---------------------------------------------------------------------------
-- New users
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  initial_role public.user_role := 'viewer';
BEGIN
  PERFORM pg_advisory_xact_lock(91400);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'admin') THEN
    initial_role := 'admin';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, is_active)
  VALUES (
    NEW.id,
    NEW.email,
    coalesce(
      nullif(btrim(NEW.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(NEW.raw_user_meta_data->>'name'), ''),
      split_part(NEW.email, '@', 1)
    ),
    initial_role,
    private.is_allowed_email(NEW.email)
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- Read: viewers see every client. Write: viewers change nothing.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS clients_select ON public.clients;
CREATE POLICY clients_select ON public.clients FOR SELECT TO authenticated
USING (
  (SELECT private.is_active_user())
  AND ((SELECT private.can_read_all()) OR assigned_am_id = (SELECT auth.uid()))
);

DROP POLICY IF EXISTS clients_insert ON public.clients;
CREATE POLICY clients_insert ON public.clients FOR INSERT TO authenticated
WITH CHECK (
  (SELECT private.can_write())
  AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
);

DROP POLICY IF EXISTS clients_update ON public.clients;
CREATE POLICY clients_update ON public.clients FOR UPDATE TO authenticated
USING (
  (SELECT private.can_write())
  AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
)
WITH CHECK (
  (SELECT private.can_write())
  AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
);

-- clients_delete stays is_manager() only; a viewer is never a manager.

DROP POLICY IF EXISTS client_assets_update ON public.client_assets;
CREATE POLICY client_assets_update ON public.client_assets FOR UPDATE TO authenticated
USING (client_id IN (SELECT private.writable_client_ids()))
WITH CHECK (client_id IN (SELECT private.writable_client_ids()));

DROP POLICY IF EXISTS ad_tests_insert ON public.ad_tests;
CREATE POLICY ad_tests_insert ON public.ad_tests FOR INSERT TO authenticated
WITH CHECK (client_id IN (SELECT private.writable_client_ids()));
DROP POLICY IF EXISTS ad_tests_update ON public.ad_tests;
CREATE POLICY ad_tests_update ON public.ad_tests FOR UPDATE TO authenticated
USING (client_id IN (SELECT private.writable_client_ids()))
WITH CHECK (client_id IN (SELECT private.writable_client_ids()));
DROP POLICY IF EXISTS ad_tests_delete ON public.ad_tests;
CREATE POLICY ad_tests_delete ON public.ad_tests FOR DELETE TO authenticated
USING (client_id IN (SELECT private.writable_client_ids()));

DROP POLICY IF EXISTS performance_reports_insert ON public.performance_reports;
CREATE POLICY performance_reports_insert ON public.performance_reports FOR INSERT TO authenticated
WITH CHECK (client_id IN (SELECT private.writable_client_ids()));
DROP POLICY IF EXISTS performance_reports_update ON public.performance_reports;
CREATE POLICY performance_reports_update ON public.performance_reports FOR UPDATE TO authenticated
USING (client_id IN (SELECT private.writable_client_ids()))
WITH CHECK (client_id IN (SELECT private.writable_client_ids()));
DROP POLICY IF EXISTS performance_reports_delete ON public.performance_reports;
CREATE POLICY performance_reports_delete ON public.performance_reports FOR DELETE TO authenticated
USING (client_id IN (SELECT private.writable_client_ids()));

DROP POLICY IF EXISTS performance_report_campaigns_insert ON public.performance_report_campaigns;
CREATE POLICY performance_report_campaigns_insert ON public.performance_report_campaigns FOR INSERT TO authenticated
WITH CHECK (report_id IN (SELECT private.writable_report_ids()));
DROP POLICY IF EXISTS performance_report_campaigns_update ON public.performance_report_campaigns;
CREATE POLICY performance_report_campaigns_update ON public.performance_report_campaigns FOR UPDATE TO authenticated
USING (report_id IN (SELECT private.writable_report_ids()))
WITH CHECK (report_id IN (SELECT private.writable_report_ids()));
DROP POLICY IF EXISTS performance_report_campaigns_delete ON public.performance_report_campaigns;
CREATE POLICY performance_report_campaigns_delete ON public.performance_report_campaigns FOR DELETE TO authenticated
USING (report_id IN (SELECT private.writable_report_ids()));

-- Per-owner aggregate: readable by viewers too (it is read-only data).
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
  ) AS client_partners
FROM public.client_overview o
WHERE (SELECT private.can_read_all())
GROUP BY o.assigned_am_id;

-- ---------------------------------------------------------------------------
-- Write RPCs
-- ---------------------------------------------------------------------------

-- Viewers cannot import; a viewer cannot own clients.
CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
RETURNS TABLE (source_row integer, client_id uuid, client_name text, business text, outcome text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
      IF btrim(item->>'assigned_am_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Row %: owner is invalid.', row_value USING ERRCODE = '22023';
      END IF;
      assigned_value := btrim(item->>'assigned_am_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role NOT IN ('tech', 'viewer')) THEN
        RAISE EXCEPTION 'Row %: owner is not active.', row_value USING ERRCODE = '23514';
      END IF;
      IF NOT actor.is_manager AND assigned_value <> actor.id THEN
        RAISE EXCEPTION 'You can import clients only into your own portfolio.' USING ERRCODE = '42501';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
        nullif(btrim(item->>'niche'), '')::public.client_niche,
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
      name, business, assigned_am_id, client_partner, offer, niche, status_id, onboarding_form, ticket,
      close_model, monthly_ad_budget, crm, website_platform, ad_account_id, phase,
      missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner'), ''),
      nullif(btrim(item->>'offer'), '')::public.client_offer,
      nullif(btrim(item->>'niche'), '')::public.client_niche,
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
$$;

REVOKE ALL ON FUNCTION public.import_clients(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO authenticated, service_role;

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
  IF requested_role = 'tech' AND EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'Reassign this person''s clients before changing the role to Tech.' USING ERRCODE = '23514';
  END IF;
  IF requested_role = 'viewer' AND EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'Reassign this person''s clients before changing the role to Viewer.' USING ERRCODE = '23514';
  END IF;
  UPDATE public.profiles SET role = requested_role WHERE id = target_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reactivate_team_member(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can reactivate team members.' USING ERRCODE = '42501';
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
$$;

REVOKE ALL ON FUNCTION public.set_user_role(uuid, public.user_role) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.user_role) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.reactivate_team_member(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_team_member(uuid) TO authenticated, service_role;
