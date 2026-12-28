-- Checks for migrations 0020 and 0021: roles and access (release "Roles and access").
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway users (admin, manager, two media buyers, two Client Partner users, viewer),
-- Client Partner list entries, clients and reports created inside the transaction; no real
-- row is modified. Real admins and managers are only impersonated for read-only checks.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE role_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON role_checks TO authenticated;
GRANT USAGE ON SEQUENCE role_checks_seq_seq TO authenticated;

DO $$
DECLARE
  adm uuid := gen_random_uuid();
  mgr uuid := gen_random_uuid();
  mb1 uuid := gen_random_uuid();
  mb2 uuid := gen_random_uuid();
  cpu1 uuid := gen_random_uuid();   -- viewer, linked to list entry A below
  cpu2 uuid := gen_random_uuid();   -- client_partner, never linked
  vw uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  onboarding_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Onboarding' AND is_default);
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  cp_a uuid; cp_b uuid; cp_old uuid;
  k1 uuid; k2 uuid; k3 uuid; k_new uuid; k_cp uuid; k_cp2 uuid;
  t1 uuid;
  total bigint;
  n bigint; n2 bigint;
  ids uuid[];
  u1 uuid; u2 uuid;
  lu timestamptz;
  r record;
  ov public.client_overview%ROWTYPE;
  real_admin uuid := (SELECT id FROM public.profiles WHERE lower(email) = 'jesiel@mediascaling.com');
  real_manager uuid := (SELECT id FROM public.profiles WHERE role = 'manager' AND is_active ORDER BY created_at LIMIT 1);
  role_value text;
BEGIN
  -- -------------------------------------------------------------------------
  -- Fixtures (as the migration owner)
  -- -------------------------------------------------------------------------
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'zz.roles.' || u.tag || '@mediascaling.com', json_build_object('full_name', 'ZZ roles ' || u.tag)::jsonb, now(), now()
  FROM (VALUES (adm, 'admin'), (mgr, 'manager'), (mb1, 'mb1'), (mb2, 'mb2'), (cpu1, 'cpu1'),
               (cpu2, 'cpu2'), (vw, 'viewer'), (legacy, 'legacy')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id = adm;
  UPDATE public.profiles SET role = 'manager' WHERE id = mgr;
  UPDATE public.profiles SET role = 'media_buyer' WHERE id IN (mb1, mb2);
  UPDATE public.profiles SET role = 'client_partner' WHERE id = cpu2;

  INSERT INTO public.client_partners (name, sort_order) VALUES ('ZZ roles CP A', 9001) RETURNING id INTO cp_a;
  INSERT INTO public.client_partners (name, sort_order) VALUES ('ZZ roles CP B', 9002) RETURNING id INTO cp_b;
  INSERT INTO public.client_partners (name, sort_order, archived_at) VALUES ('ZZ roles CP old', 9003, now()) RETURNING id INTO cp_old;

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, client_partner_id, close_model_id)
  VALUES ('ZZ roles k1', 'ZZ', 'Build', active_status, mb1, cp_a, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k1;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, client_partner_id, close_model_id)
  VALUES ('ZZ roles k2', 'ZZ', 'Build', active_status, mb2, cp_b, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k2;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ roles k3', 'ZZ', 'Onboarding', onboarding_status, mb1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k3;
  INSERT INTO public.performance_reports (client_id, period, period_end, spend, leads)
  VALUES (k1, '2025-02-01', '2025-02-28', 2800, 28), (k2, '2025-02-01', '2025-02-28', 1400, 14);
  SELECT count(*) INTO total FROM public.clients;

  -- -------------------------------------------------------------------------
  -- Enum and legacy roles
  -- -------------------------------------------------------------------------
  INSERT INTO role_checks (rule, passed, detail)
  SELECT 'user_role has media_buyer and client_partner',
    'media_buyer' = ANY (enum_range(NULL::public.user_role)::text[])
      AND 'client_partner' = ANY (enum_range(NULL::public.user_role)::text[]),
    enum_range(NULL::public.user_role)::text;

  UPDATE public.profiles SET role = 'account_manager' WHERE id = legacy;
  SELECT role::text INTO role_value FROM public.profiles WHERE id = legacy;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('writing account_manager stores media_buyer', role_value = 'media_buyer', role_value);
  UPDATE public.profiles SET role = 'viewer' WHERE id = legacy;
  UPDATE public.profiles SET role = 'tech' WHERE id = legacy;
  SELECT role::text INTO role_value FROM public.profiles WHERE id = legacy;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('writing tech stores media_buyer', role_value = 'media_buyer', role_value);
  SELECT count(*) INTO n FROM public.profiles WHERE role IN ('account_manager', 'tech');
  INSERT INTO role_checks (rule, passed, detail) VALUES ('no profile holds account_manager or tech', n = 0, n::text);
  INSERT INTO role_checks (rule, passed, detail)
  SELECT 'CHECK profiles_role_current exists', count(*) = 1, count(*)::text
  FROM pg_constraint WHERE conname = 'profiles_role_current';

  -- -------------------------------------------------------------------------
  -- link_client_partner
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.link_client_partner(cp_a, cpu1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot link a Client Partner', false, 'linked');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot link a Client Partner (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.link_client_partner(cp_a, mb1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a media buyer cannot be linked', false, 'linked');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a media buyer cannot be linked (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.link_client_partner(cp_old, cpu2);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('an archived Client Partner cannot be linked', false, 'linked');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('an archived Client Partner cannot be linked (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.link_client_partner(gen_random_uuid(), cpu1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('unknown Client Partner', false, 'linked');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('unknown Client Partner (P0002)', SQLSTATE = 'P0002', SQLSTATE || ' ' || SQLERRM);
  END;

  RESET ROLE;
  SELECT last_update INTO lu FROM public.clients WHERE id = k1;
  SELECT count(*) INTO n2 FROM public.activity_events WHERE client_id = k1 AND event_type = 'client.updated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  n := public.link_client_partner(cp_a, cpu1);
  RESET ROLE;
  INSERT INTO role_checks (rule, passed, detail)
  SELECT 'link: viewer becomes client_partner, entry and clients linked, returns client count',
    n = 1 AND p.role = 'client_partner'
      AND (SELECT profile_id FROM public.client_partners WHERE id = cp_a) = cpu1
      AND (SELECT client_partner_user_id FROM public.clients WHERE id = k1) = cpu1,
    format('returned %s role %s', n, p.role)
  FROM public.profiles p WHERE p.id = cpu1;
  INSERT INTO role_checks (rule, passed, detail)
  SELECT 'link moves no last_update and writes no client.updated',
    c.last_update = lu AND (SELECT count(*) FROM public.activity_events WHERE client_id = k1 AND event_type = 'client.updated') = n2,
    format('%s vs %s', c.last_update, lu)
  FROM public.clients c WHERE c.id = k1;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    n := public.link_client_partner(cp_a, cpu1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('link is idempotent', n = 1, n::text);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('link is idempotent', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.link_client_partner(cp_b, cpu1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a user links to one Client Partner only', false, 'linked');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a user links to one Client Partner only (23505)', SQLSTATE = '23505', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.link_client_partner(cp_a, cpu2);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a Client Partner links to one user only', false, 'linked');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a Client Partner links to one user only (23505)', SQLSTATE = '23505', SQLSTATE || ' ' || SQLERRM);
  END;

  SELECT * INTO ov FROM public.client_overview WHERE client_id = k1;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('client_overview: client_partner = linked user name, client_partner_user_id exposed',
      ov.client_partner = 'ZZ roles cpu1' AND ov.client_partner_user_id = cpu1 AND ov.client_partner_id = cp_a,
      format('%s %s', ov.client_partner, ov.client_partner_user_id));
  SELECT * INTO ov FROM public.client_overview WHERE client_id = k2;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('client_overview: unlinked entry shows the list name', ov.client_partner = 'ZZ roles CP B' AND ov.client_partner_user_id IS NULL,
      format('%s %s', ov.client_partner, ov.client_partner_user_id));

  -- Sync between client_partner_id and client_partner_user_id (admin writes)
  UPDATE public.clients SET client_partner_id = cp_a WHERE id = k2;
  SELECT client_partner_user_id INTO u1 FROM public.clients WHERE id = k2;
  UPDATE public.clients SET client_partner_id = cp_b WHERE id = k2;
  SELECT client_partner_user_id INTO u2 FROM public.clients WHERE id = k2;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('client_partner_id sets the linked user, or NULL when unlinked', u1 = cpu1 AND u2 IS NULL,
      format('%s / %s', u1, u2));
  BEGIN
    UPDATE public.clients SET client_partner_user_id = vw WHERE id = k3;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('client_partner_user_id must be a client_partner user', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('client_partner_user_id must be a client_partner user (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.clients SET client_partner_user_id = cpu1 WHERE id = k3;
  INSERT INTO role_checks (rule, passed, detail)
  SELECT 'client_partner_user_id of a linked user sets client_partner_id', c.client_partner_id = cp_a, coalesce(c.client_partner_id::text, 'null')
  FROM public.clients c WHERE c.id = k3;
  UPDATE public.clients SET client_partner_id = NULL WHERE id = k3;
  INSERT INTO role_checks (rule, passed, detail)
  SELECT 'clearing client_partner_id clears the user', c.client_partner_user_id IS NULL, coalesce(c.client_partner_user_id::text, 'null')
  FROM public.clients c WHERE c.id = k3;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Reads per role
  -- -------------------------------------------------------------------------
  FOR r IN SELECT * FROM (VALUES ('admin', adm), ('manager', mgr), ('viewer', vw)) AS x(tag, id) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.client_overview;
    SELECT clients_in_scope INTO n2 FROM public.performance_summary('2025-02-01', '2025-02-28');
    INSERT INTO role_checks (rule, passed, detail) VALUES
      (r.tag || ' reads every client (overview and performance_summary)', n = total AND n2 = total, format('%s / %s of %s', n, n2, total));
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', mb1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(client_id ORDER BY name) INTO ids FROM public.client_overview;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('media buyer reads only own clients', ids = ARRAY[k1, k3], coalesce(array_length(ids, 1), 0)::text);
  SELECT count(*) INTO n FROM public.clients WHERE id = k2;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot read another client row', n = 0, n::text);
  SELECT count(DISTINCT client_id) INTO n FROM public.client_requirements WHERE client_id IN (k1, k2, k3);
  SELECT count(DISTINCT client_id) INTO n2 FROM public.client_assets WHERE client_id IN (k1, k2, k3);
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('media buyer: requirements and assets of own clients only', n <= 2 AND n2 <= 2
      AND NOT EXISTS (SELECT 1 FROM public.client_requirements WHERE client_id = k2)
      AND NOT EXISTS (SELECT 1 FROM public.client_assets WHERE client_id = k2), format('%s / %s', n, n2));
  SELECT count(*) INTO n FROM public.performance_reports WHERE client_id IN (k1, k2);
  INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer: reports of own clients only', n = 1, n::text);
  SELECT clients_in_scope, spend INTO r FROM public.performance_summary('2025-02-01', '2025-02-28');
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('media buyer: performance_summary counts own clients only', r.clients_in_scope = 2 AND r.spend = 2800,
      format('%s clients, spend %s', r.clients_in_scope, r.spend));
  SELECT count(*) INTO n FROM public.performance_by_client('2025-02-01', '2025-02-28');
  SELECT clients_in_scope, spend INTO r FROM public.management_dashboard('2025-02-01', '2025-02-28');
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('media buyer: performance_by_client and management_dashboard scoped', n = 2 AND r.clients_in_scope = 2 AND r.spend = 2800,
      format('%s rows; dashboard %s clients, spend %s', n, r.clients_in_scope, r.spend));
  SELECT coalesce(sum(clients), 0) INTO n FROM public.am_operation_overview;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer: am_operation_overview counts own clients', n = 2, n::text);
  SELECT count(*) INTO n FROM public.activity_events WHERE client_id = k2;
  SELECT count(*) INTO n2 FROM public.client_daily_snapshots WHERE client_id = k2;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('media buyer: no history or snapshots of another client', n = 0 AND n2 = 0, format('%s / %s', n, n2));
  SELECT count(*) INTO n FROM public.client_partners;
  SELECT count(*) INTO n2 FROM public.client_statuses;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer reads the lookup lists', n > 0 AND n2 > 0, format('%s / %s', n, n2));
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', cpu1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT array_agg(client_id) INTO ids FROM public.client_overview;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('Client Partner reads only own clients', ids = ARRAY[k1], coalesce(array_length(ids, 1), 0)::text);
  SELECT count(*) INTO n FROM public.performance_reports WHERE client_id IN (k1, k2);
  SELECT clients_in_scope, spend INTO r FROM public.performance_summary('2025-02-01', '2025-02-28');
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('Client Partner: reports and aggregates of own clients only', n = 1 AND r.clients_in_scope = 1 AND r.spend = 2800,
      format('%s reports; %s clients, spend %s', n, r.clients_in_scope, r.spend));
  SELECT coalesce(sum(clients), 0) INTO n FROM public.am_operation_overview;
  SELECT count(*) INTO n2 FROM public.client_requirements WHERE client_id = k2;
  INSERT INTO role_checks (rule, passed, detail) VALUES
    ('Client Partner: am_operation_overview and requirements scoped', n = 1 AND n2 = 0, format('%s / %s', n, n2));
  SELECT count(*) INTO n FROM public.niches;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner reads the lookup lists', n > 0, n::text);
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', cpu2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.client_overview;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('unlinked Client Partner with no clients reads none', n = 0, n::text);
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Writes: media buyer
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mb1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET business = 'ZZ mb1' WHERE id IN (k1, k2); GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer updates own client only', n = 1, n::text);
  UPDATE public.client_requirements SET notes = 'zz' WHERE client_id IN (k1, k2); GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO n2 FROM public.client_requirements WHERE client_id = k1;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer updates own requirements only', n = n2, format('%s of %s', n, n2));
  BEGIN
    UPDATE public.clients SET assigned_am_id = mb2 WHERE id = k1;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot reassign', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot reassign (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, assigned_am_id, close_model_id) VALUES ('ZZ roles mb new', 'ZZ', mb1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_new;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer creates own client', k_new IS NOT NULL, coalesce(k_new::text, 'null'));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer creates own client', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, assigned_am_id, close_model_id) VALUES ('ZZ roles mb other', 'ZZ', mb2, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot create a client for someone else', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot create a client for someone else (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.performance_reports (client_id, period, period_end, spend) VALUES (k1, '2025-01-01', '2025-01-31', 10);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer adds a report to own client', true, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer adds a report to own client', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.performance_reports (client_id, period, period_end, spend) VALUES (k2, '2025-01-01', '2025-01-31', 10);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot report on another client', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot report on another client (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.ad_tests (angle) VALUES ('ZZ roles angle') RETURNING id INTO t1;
    PERFORM public.start_ad_test_run(t1, k1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer creates an ad test and runs it on own client', true, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer creates an ad test and runs it on own client', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.niches (name) VALUES ('ZZ roles niche mb');
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot edit Settings lists', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('media buyer cannot edit Settings lists (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Writes: Client Partner (linked cpu1, unlinked cpu2)
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cpu1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.clients (name, business, close_model_id) VALUES ('ZZ roles cp new', 'ZZ', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_cp;
    SELECT * INTO ov FROM public.client_overview WHERE client_id = k_cp;
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('Client Partner creates a client: CP = self (linked entry), no Media Buyer, Onboarding, default status',
        ov.client_partner_user_id = cpu1 AND ov.client_partner_id = cp_a AND ov.assigned_am_id IS NULL
          AND ov.phase = 'Onboarding' AND ov.status_id = onboarding_status,
        format('%s %s %s %s', ov.client_partner_user_id, ov.client_partner_id, ov.assigned_am_id, ov.phase));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner creates a client', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, assigned_am_id, close_model_id) VALUES ('ZZ roles cp am', 'ZZ', mb1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot choose the Media Buyer', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot choose the Media Buyer (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, phase, close_model_id) VALUES ('ZZ roles cp build', 'ZZ', 'Build', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner client starts in Onboarding', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner client starts in Onboarding (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, status_id, close_model_id) VALUES ('ZZ roles cp status', 'ZZ', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner client starts with the default status', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner client starts with the default status (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, client_partner_id, close_model_id) VALUES ('ZZ roles cp other', 'ZZ', cp_b, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot pick another Client Partner', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot pick another Client Partner (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, client_partner_user_id, close_model_id) VALUES ('ZZ roles cp other user', 'ZZ', cpu2, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot create for another CP user', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot create for another CP user (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;

  UPDATE public.clients SET business = 'ZZ cp edit', ad_account_id = 'act_zz' WHERE id IN (k1, k2); GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner updates detail fields of own client only', n = 1, n::text);
  BEGIN
    UPDATE public.clients SET phase = 'Editing' WHERE id = k1;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot change the stage', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot change the stage (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  -- 0023: a Client Partner changes the status of their own clients (never another CP's).
  BEGIN
    UPDATE public.clients SET status_id = onboarding_status WHERE id IN (k1, k2); GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0023 Client Partner changes the status of own client only, stage unchanged',
        n = 1 AND (SELECT status_id FROM public.clients WHERE id = k1) = onboarding_status
          AND (SELECT phase FROM public.clients WHERE id = k1) = 'Build',
        n::text);
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0023 status change by a Client Partner is logged with labels',
        EXISTS (SELECT 1 FROM public.activity_events e
                WHERE e.client_id = k1 AND e.event_type = 'client.updated' AND e.actor_id = cpu1
                  AND e.payload->'changes'->'status_id'->>'to_label' IS NOT NULL),
        'client.updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('0023 Client Partner changes the status of own client', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET status_id = active_status WHERE id = k1;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('0023 Client Partner can set the status back', true, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('0023 Client Partner can set the status back', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET assigned_am_id = mb2 WHERE id = k1;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot change the Media Buyer', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot change the Media Buyer (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET client_partner_id = cp_b WHERE id = k1;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot change the Client Partner', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot change the Client Partner (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.client_requirements SET notes = 'zz cp' WHERE client_id = k1; GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.client_assets SET notes = 'zz cp' WHERE client_id = k1; GET DIAGNOSTICS n2 = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot write requirements or assets', n = 0 AND n2 = 0, format('%s / %s', n, n2));
  BEGIN
    INSERT INTO public.performance_reports (client_id, period, period_end, spend) VALUES (k1, '2025-01-01', '2025-01-31', 10);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot add reports', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot add reports (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.ad_tests (angle) VALUES ('ZZ roles cp angle');
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot create ad tests', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot create ad tests (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.start_ad_test_run(t1, k1);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot start ad test runs', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot start ad test runs (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  DELETE FROM public.clients WHERE id = k1; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('Client Partner cannot delete clients', n = 0, n::text);
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', cpu2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.clients (name, business, close_model_id) VALUES ('ZZ roles cp2 new', 'ZZ', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_cp2;
    SELECT * INTO ov FROM public.client_overview WHERE client_id = k_cp2;
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('unlinked Client Partner creates a client: user = self, no list entry, name from the user',
        ov.client_partner_user_id = cpu2 AND ov.client_partner_id IS NULL AND ov.client_partner = 'ZZ roles cpu2',
        format('%s %s %s', ov.client_partner_user_id, ov.client_partner_id, ov.client_partner));
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('unlinked Client Partner creates a client', false, SQLSTATE || ' ' || SQLERRM);
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Writes: viewer, manager, admin
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', vw, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.clients (name, business, close_model_id) VALUES ('ZZ roles viewer', 'ZZ', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('viewer cannot create clients', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('viewer cannot create clients (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.clients SET business = business WHERE id IN (k1, k2, k3); GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('viewer updates nothing', n = 0, n::text);
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET business = 'ZZ mgr' WHERE id IN (k1, k2, k3); GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.client_requirements SET notes = 'zz mgr' WHERE client_id = k2; GET DIAGNOSTICS n2 = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('manager writes every client and its requirements', n = 3 AND n2 > 0, format('%s / %s', n, n2));
  UPDATE public.clients SET assigned_am_id = mb2 WHERE id = k3; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO role_checks (rule, passed, detail) VALUES ('manager changes the Media Buyer', n = 1, n::text);
  BEGIN
    INSERT INTO public.niches (name) VALUES ('ZZ roles niche mgr');
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot edit Settings lists', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot edit Settings lists (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.import_niches(ARRAY['ZZ roles niche rpc']);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot import Settings lists', false, 'imported');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot import Settings lists (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k3, 'to_profile_id', mb1)));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot use Team & access transfer', false, 'moved');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot use Team & access transfer (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.offboard_team_member(vw);
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot offboard', false, 'offboarded');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('manager cannot offboard (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.niches (name) VALUES ('ZZ roles niche admin');
    INSERT INTO role_checks (rule, passed, detail) VALUES ('admin edits Settings lists', true, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('admin edits Settings lists', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k3, 'to_profile_id', cpu1)));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a Client Partner cannot be a Media Buyer', false, 'moved');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a Client Partner cannot be a Media Buyer (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    n := public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k3, 'to_profile_id', mb1)));
    INSERT INTO role_checks (rule, passed, detail) VALUES ('admin transfers a client to a media buyer', n = 1, n::text);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('admin transfers a client to a media buyer', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.set_user_role(mb1, 'client_partner');
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a Media Buyer with clients cannot become Client Partner', false, 'changed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('a Media Buyer with clients cannot become Client Partner (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.set_user_role(vw, 'tech');
    SELECT role::text INTO role_value FROM public.profiles WHERE id = vw;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('set_user_role tech gives media_buyer', role_value = 'media_buyer', role_value);
    PERFORM public.set_user_role(vw, 'client_partner');
    SELECT role::text INTO role_value FROM public.profiles WHERE id = vw;
    INSERT INTO role_checks (rule, passed, detail) VALUES ('set_user_role client_partner', role_value = 'client_partner', role_value);
    PERFORM public.set_user_role(vw, 'viewer');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO role_checks (rule, passed, detail) VALUES ('set_user_role tech / client_partner', false, SQLSTATE || ' ' || SQLERRM);
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- 0022: a role change away from client_partner unlinks the user
  -- -------------------------------------------------------------------------
  DECLARE
    cpx uuid := gen_random_uuid();
    cpy uuid := gen_random_uuid();
    cpz uuid := gen_random_uuid();
    cp_c uuid;
    k_c uuid;
    other_link uuid := (SELECT profile_id FROM public.client_partners WHERE id = cp_a);
    other_user uuid := (SELECT client_partner_user_id FROM public.clients WHERE id = k1);
    ev bigint;
    entry_user uuid;
    client_user uuid;
    client_entry uuid;
  BEGIN
    INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      'zz.roles.' || u.tag || '@mediascaling.com', json_build_object('full_name', 'ZZ roles ' || u.tag)::jsonb, now(), now()
    FROM (VALUES (cpx, 'cpx'), (cpy, 'cpy'), (cpz, 'cpz')) AS u(id, tag);
    INSERT INTO public.client_partners (name, sort_order) VALUES ('ZZ roles CP C', 9004) RETURNING id INTO cp_c;
    INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, client_partner_id, close_model_id)
    VALUES ('ZZ roles kc', 'ZZ', 'Build', active_status, mb1, cp_c, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_c;

    PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;

    -- set_user_role: client_partner -> viewer
    PERFORM public.link_client_partner(cp_c, cpx);
    SELECT last_update INTO lu FROM public.clients WHERE id = k_c;
    SELECT count(*) INTO ev FROM public.activity_events WHERE client_id = k_c;
    PERFORM public.set_user_role(cpx, 'viewer');
    SELECT profile_id INTO entry_user FROM public.client_partners WHERE id = cp_c;
    SELECT client_partner_user_id, client_partner_id INTO client_user, client_entry FROM public.clients WHERE id = k_c;
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0022 set_user_role viewer: entry free, client unlinked, client keeps the list entry',
        entry_user IS NULL AND client_user IS NULL AND client_entry = cp_c,
        format('%s %s %s', entry_user, client_user, client_entry));
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0022 unlinking moves no last_update and writes no client event',
        (SELECT last_update FROM public.clients WHERE id = k_c) = lu
          AND (SELECT count(*) FROM public.activity_events WHERE client_id = k_c) = ev,
        format('%s / %s', (SELECT last_update FROM public.clients WHERE id = k_c), lu));
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0022 other linked Client Partners are untouched',
        (SELECT profile_id FROM public.client_partners WHERE id = cp_a) IS NOT DISTINCT FROM other_link
          AND (SELECT client_partner_user_id FROM public.clients WHERE id = k1) IS NOT DISTINCT FROM other_user,
        format('%s %s', other_link, other_user));

    -- re-link to another user, then offboard
    BEGIN
      PERFORM public.link_client_partner(cp_c, cpy);
      SELECT client_partner_user_id INTO client_user FROM public.clients WHERE id = k_c;
      INSERT INTO role_checks (rule, passed, detail) VALUES
        ('0022 freed entry links to another user', client_user = cpy, client_user::text);
      PERFORM public.offboard_team_member(cpy);
      SELECT profile_id INTO entry_user FROM public.client_partners WHERE id = cp_c;
      SELECT client_partner_user_id, client_partner_id INTO client_user, client_entry FROM public.clients WHERE id = k_c;
      INSERT INTO role_checks (rule, passed, detail) VALUES
        ('0022 offboard: entry free, client unlinked, client keeps the list entry',
          entry_user IS NULL AND client_user IS NULL AND client_entry = cp_c,
          format('%s %s %s', entry_user, client_user, client_entry));
      PERFORM public.link_client_partner(cp_c, cpz);
      SELECT client_partner_user_id INTO client_user FROM public.clients WHERE id = k_c;
      INSERT INTO role_checks (rule, passed, detail) VALUES
        ('0022 entry links again after offboarding', client_user = cpz, client_user::text);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO role_checks (rule, passed, detail) VALUES ('0022 re-link / offboard', false, SQLSTATE || ' ' || SQLERRM);
    END;
    RESET ROLE;

    -- direct update (any path), and a non-role update keeps the link
    UPDATE public.profiles SET full_name = 'ZZ roles cpz renamed' WHERE id = cpz;
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0022 a profile update without a role change keeps the link',
        (SELECT profile_id FROM public.client_partners WHERE id = cp_c) = cpz, 'cpz');
    UPDATE public.profiles SET role = 'media_buyer' WHERE id = cpz;
    SELECT profile_id INTO entry_user FROM public.client_partners WHERE id = cp_c;
    SELECT client_partner_user_id, client_partner_id INTO client_user, client_entry FROM public.clients WHERE id = k_c;
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('0022 direct role update: entry free, client unlinked, client keeps the list entry',
        entry_user IS NULL AND client_user IS NULL AND client_entry = cp_c,
        format('%s %s %s', entry_user, client_user, client_entry));
  END;

  -- -------------------------------------------------------------------------
  -- Current production users keep full access (read-only impersonation)
  -- -------------------------------------------------------------------------
  FOR r IN SELECT p.id, p.role::text AS tag FROM public.profiles p WHERE p.id IN (real_admin, real_manager) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', r.id, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.client_overview;
    SELECT count(*) INTO n2 FROM private.writable_client_ids();
    INSERT INTO role_checks (rule, passed, detail) VALUES
      ('real ' || r.tag || ' reads and writes every client', n = (SELECT count(*) FROM public.clients) AND n2 = n
        AND private.can_write() AND private.is_manager(), format('%s read, %s writable', n, n2));
    RESET ROLE;
  END LOOP;
END;
$$;

SELECT seq, passed, rule, detail FROM role_checks ORDER BY seq;

ROLLBACK;
