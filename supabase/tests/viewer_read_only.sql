-- Checks for migration 0006 (Google sign-in, @mediascaling.com only, 'viewer' read-only).
-- Runs against the live database inside one DO block that always ends with an exception,
-- so every change (throwaway auth users, profiles, attempted writes) is rolled back.
-- The exception message lists each check as PASS/FAIL.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool.

DO $$
DECLARE
  out text := '';
  fails int := 0;
  v_id uuid := gen_random_uuid();
  g_id uuid := gen_random_uuid();
  admin_id uuid;
  any_client uuid;
  n bigint;
  total_clients bigint;
  p public.profiles%ROWTYPE;
BEGIN
  SELECT id INTO admin_id FROM public.profiles WHERE role = 'admin' AND is_active ORDER BY created_at LIMIT 1;
  SELECT count(*) INTO total_clients FROM public.clients;
  SELECT id INTO any_client FROM public.clients LIMIT 1;

  -- Throwaway users, inserted the way Supabase Auth does after the hook accepts them.
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'Test.Viewer@MediaScaling.com', '{"name":"Test Viewer"}', now(), now()),
         (g_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'someone@gmail.com', '{"full_name":"Gmail Person"}', now(), now());

  SELECT * INTO p FROM public.profiles WHERE id = v_id;
  IF p.role = 'viewer' AND p.is_active AND p.full_name = 'Test Viewer' THEN out := out || E'\nPASS new domain user = active viewer, name from Google';
  ELSE fails := fails + 1; out := out || E'\nFAIL new domain user: ' || row_to_json(p)::text; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = g_id;
  IF NOT p.is_active THEN out := out || E'\nPASS foreign domain profile is inactive';
  ELSE fails := fails + 1; out := out || E'\nFAIL foreign domain profile is active'; END IF;

  -- Viewer
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.client_overview;
  IF n = total_clients THEN out := out || E'\nPASS viewer reads every client (' || n || ')';
  ELSE fails := fails + 1; out := out || E'\nFAIL viewer reads ' || n || ' of ' || total_clients; END IF;
  BEGIN
    INSERT INTO public.clients (name, assigned_am_id, phase, close_model_id) VALUES ('zz viewer test', v_id, 'Onboarding', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    fails := fails + 1; out := out || E'\nFAIL viewer inserted a client';
  EXCEPTION WHEN insufficient_privilege THEN out := out || E'\nPASS viewer INSERT clients blocked'; END;
  UPDATE public.clients SET notes = notes WHERE true; GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN out := out || E'\nPASS viewer UPDATE clients touches 0 rows';
  ELSE fails := fails + 1; out := out || E'\nFAIL viewer updated ' || n || ' clients'; END IF;
  DELETE FROM public.clients WHERE true; GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN out := out || E'\nPASS viewer DELETE clients touches 0 rows';
  ELSE fails := fails + 1; out := out || E'\nFAIL viewer deleted ' || n || ' clients'; END IF;
  UPDATE public.client_assets SET notes = notes WHERE true; GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN out := out || E'\nPASS viewer UPDATE client_assets touches 0 rows';
  ELSE fails := fails + 1; out := out || E'\nFAIL viewer updated ' || n || ' assets'; END IF;
  BEGIN
    INSERT INTO public.ad_tests (angle) VALUES ('zz viewer test');
    fails := fails + 1; out := out || E'\nFAIL viewer inserted an ad test';
  EXCEPTION WHEN insufficient_privilege THEN out := out || E'\nPASS viewer INSERT ad_tests blocked'; END;
  -- Since 0017 a test run is per client in ad_test_runs.
  BEGIN
    INSERT INTO public.ad_test_runs (test_id, client_id) VALUES (gen_random_uuid(), any_client);
    fails := fails + 1; out := out || E'\nFAIL viewer inserted an ad test run';
  EXCEPTION WHEN insufficient_privilege THEN out := out || E'\nPASS viewer INSERT ad_test_runs blocked'; END;
  BEGIN
    INSERT INTO public.performance_reports (client_id, period, period_end) VALUES (any_client, current_date, current_date);
    fails := fails + 1; out := out || E'\nFAIL viewer inserted a report';
  EXCEPTION WHEN insufficient_privilege THEN out := out || E'\nPASS viewer INSERT performance_reports blocked'; END;
  BEGIN
    PERFORM * FROM public.import_clients(jsonb_build_array(jsonb_build_object('row_number', '1', 'name', 'zz', 'assigned_am_id', v_id::text)));
    fails := fails + 1; out := out || E'\nFAIL viewer imported clients';
  EXCEPTION WHEN insufficient_privilege THEN out := out || E'\nPASS viewer import_clients blocked'; END;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_id;
    fails := fails + 1; out := out || E'\nFAIL viewer changed own role';
  EXCEPTION WHEN insufficient_privilege THEN out := out || E'\nPASS viewer cannot change own role'; END;
  UPDATE public.profiles SET full_name = 'Renamed' WHERE id = v_id; GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN out := out || E'\nPASS viewer can rename itself';
  ELSE fails := fails + 1; out := out || E'\nFAIL viewer rename touched ' || n; END IF;
  RESET ROLE;

  -- Foreign-domain profile sees nothing
  PERFORM set_config('request.jwt.claims', json_build_object('sub', g_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.clients;
  RESET ROLE;
  IF n = 0 THEN out := out || E'\nPASS foreign domain reads 0 clients';
  ELSE fails := fails + 1; out := out || E'\nFAIL foreign domain reads ' || n; END IF;

  -- Admin still writes (regression)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET notes = notes WHERE id = any_client; GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  IF n = 1 THEN out := out || E'\nPASS admin still updates clients';
  ELSE fails := fails + 1; out := out || E'\nFAIL admin update touched ' || n; END IF;

  -- Auth hook
  IF public.hook_before_user_created('{"user":{"email":"someone@gmail.com"}}') ? 'error'
     AND public.hook_before_user_created('{"user":{"email":"x@evilmediascaling.com"}}') ? 'error'
     AND public.hook_before_user_created('{"user":{"email":"x@mediascaling.com.evil.io"}}') ? 'error'
     AND public.hook_before_user_created('{"user":{"phone":"+15550000"}}') ? 'error'
     AND public.hook_before_user_created('{"user":{"email":"Logan@MediaScaling.COM"}}') = '{}'::jsonb
  THEN out := out || E'\nPASS hook accepts only @mediascaling.com';
  ELSE fails := fails + 1; out := out || E'\nFAIL hook domain rule'; END IF;

  RAISE EXCEPTION 'ROLLED BACK. % failure(s):%', fails, out;
END $$;
