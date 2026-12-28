-- Checks for migrations 0017 to 0019: reusable ad tests with per-client runs (backlog C17)
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway users (manager, two account managers, viewer), clients, tests and runs created
-- inside the transaction; no real row is modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE run_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON run_checks TO authenticated;
GRANT USAGE ON SEQUENCE run_checks_seq_seq TO authenticated;

DO $$
DECLARE
  m_id uuid := gen_random_uuid();    -- manager
  am1 uuid := gen_random_uuid();     -- account manager, owns c1
  am2 uuid := gen_random_uuid();     -- account manager, owns c2
  v_id uuid := gen_random_uuid();    -- viewer
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  c1 uuid; c2 uuid;
  t1 uuid; t2 uuid; t_rpc uuid;
  r1 uuid; r2 uuid; r3 uuid; r_rpc uuid;
  run public.ad_test_runs%ROWTYPE;
  ov public.ad_test_overview%ROWTYPE;
  fin timestamptz;
  st text; msg text;
  n bigint;
  ev jsonb;
  r_touch uuid;
  lu timestamptz;
  client_events bigint;
  col text;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  VALUES
    (m_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'zz.runs.manager@mediascaling.com', '{"full_name":"ZZ runs manager"}', now(), now()),
    (am1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'zz.runs.am1@mediascaling.com', '{"full_name":"ZZ runs am1"}', now(), now()),
    (am2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'zz.runs.am2@mediascaling.com', '{"full_name":"ZZ runs am2"}', now(), now()),
    (v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'zz.runs.viewer@mediascaling.com', '{"full_name":"ZZ runs viewer"}', now(), now());
  UPDATE public.profiles SET role = 'manager' WHERE id = m_id;
  UPDATE public.profiles SET role = 'account_manager' WHERE id IN (am1, am2);

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ runs client one', 'ZZ', 'Build', active_status, am1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c1;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ runs client two', 'ZZ', 'Build', active_status, am2, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c2;

  -- -------------------------------------------------------------------------
  -- Manager: library, one open run per test, finish, restart, history
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.ad_tests (angle, hook, format, creative_link)
  VALUES ('  ZZ pain angle  ', ' Stop losing leads ', 'Video', '   ') RETURNING id INTO t1;
  INSERT INTO run_checks (rule, passed, detail)
  SELECT 'test text is trimmed, blank -> NULL, created_by = caller',
    t.angle = 'ZZ pain angle' AND t.hook = 'Stop losing leads' AND t.creative_link IS NULL AND t.created_by = m_id,
    format('%s | %s | %s', t.angle, t.hook, t.created_by)
  FROM public.ad_tests t WHERE t.id = t1;

  SELECT * INTO ov FROM public.ad_test_overview WHERE test_id = t1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('a test with no run is an Idea', ov.status = 'Idea' AND NOT ov.is_running AND ov.run_count = 0,
      format('%s %s %s', ov.status, ov.is_running, ov.run_count));

  BEGIN
    INSERT INTO public.ad_tests (angle) VALUES ('   ');
    INSERT INTO run_checks (rule, passed, detail) VALUES ('blank angle is refused', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('blank angle is refused', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;

  run := public.start_ad_test_run(t1, c1);
  r1 := run.id;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('start_ad_test_run creates a Briefed run for the client',
      run.status = 'Briefed' AND run.client_id = c1 AND run.test_id = t1 AND run.finished_at IS NULL
        AND run.created_by = m_id,
      format('%s %s', run.status, run.finished_at));

  BEGIN
    PERFORM public.start_ad_test_run(t1, c2);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('second open run via RPC is refused', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('second open run via RPC is refused (23505, names the client)',
        SQLSTATE = '23505' AND SQLERRM LIKE '%ZZ runs client one%', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.ad_test_runs (test_id, client_id, status) VALUES (t1, c1, 'Live');
    INSERT INTO run_checks (rule, passed, detail) VALUES ('second open run via insert is refused', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('second open run via insert is refused (23505)', SQLSTATE = '23505', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    -- t2 has no open run, so only the status rule can refuse this.
    INSERT INTO public.ad_tests (angle) VALUES ('ZZ spare idea') RETURNING id INTO t2;
    INSERT INTO public.ad_test_runs (test_id, client_id, status) VALUES (t2, c2, 'Idea');
    INSERT INTO run_checks (rule, passed, detail) VALUES ('a run cannot be Idea', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('a run cannot be Idea (23514)', SQLSTATE = '23514' AND SQLERRM LIKE '%ad_test_runs_status_not_idea%', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    UPDATE public.ad_test_runs SET client_id = c2 WHERE id = r1;
    INSERT INTO run_checks (rule, passed, detail) VALUES ('run client is fixed', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('run client is fixed', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;

  -- Ratios
  UPDATE public.ad_test_runs
  SET status = 'Live', spend = 1000, impressions = 50000, clicks = 500, leads = 40,
      booked_calls = 10, sales = 4, revenue = 3250, finished_at = now() - interval '9 days'
  WHERE id = r1;
  SELECT * INTO run FROM public.ad_test_runs WHERE id = r1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('ratios: ctr, cpc, cpl, cost per booked call, cost per sale, roas',
      run.ctr = 1.00 AND run.cpc = 2.00 AND run.cpl = 25.00 AND run.cost_per_booked_call = 100.00
        AND run.cost_per_sale = 250.00 AND run.roas = 3.25,
      format('%s %s %s %s %s %s', run.ctr, run.cpc, run.cpl, run.cost_per_booked_call, run.cost_per_sale, run.roas)),
    ('finished_at stays NULL on an open run (not writable)', run.finished_at IS NULL, coalesce(run.finished_at::text, 'null'));
  UPDATE public.ad_test_runs SET leads = 0, clicks = 0, impressions = 0, sales = 0, spend = 0 WHERE id = r1;
  SELECT * INTO run FROM public.ad_test_runs WHERE id = r1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('ratios are NULL when the denominator is 0',
      run.ctr IS NULL AND run.cpc IS NULL AND run.cpl IS NULL AND run.cost_per_sale IS NULL AND run.roas IS NULL, '');
  UPDATE public.ad_test_runs SET spend = 1000, impressions = 50000, clicks = 500, leads = 40, sales = 4 WHERE id = r1;

  SELECT * INTO ov FROM public.ad_test_overview WHERE test_id = t1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('overview shows the open run',
      ov.status = 'Live' AND ov.is_running AND ov.open_run_id = r1 AND ov.open_run_client_id = c1
        AND ov.open_run_client_name = 'ZZ runs client one' AND ov.open_run_cpl = 25.00 AND ov.run_count = 1
        AND ov.last_result IS NULL,
      format('%s %s %s', ov.status, ov.open_run_client_name, ov.run_count));
  INSERT INTO run_checks (rule, passed, detail)
  SELECT 'client_overview counts the Live run', o.ad_tests_total = 1 AND o.ad_tests_live = 1 AND o.ad_tests_winners = 0,
    format('%s %s %s', o.ad_tests_total, o.ad_tests_live, o.ad_tests_winners)
  FROM public.client_overview o WHERE o.client_id = c1;

  BEGIN
    UPDATE public.ad_tests SET archived_at = now() WHERE id = t1;
    INSERT INTO run_checks (rule, passed, detail) VALUES ('archive with an open run is refused', false, 'archived');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('archive with an open run is refused', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;

  -- Finish
  UPDATE public.ad_test_runs SET status = 'Winner' WHERE id = r1;
  SELECT * INTO run FROM public.ad_test_runs WHERE id = r1;
  fin := run.finished_at;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('Winner sets finished_at', run.finished_at = now(), coalesce(run.finished_at::text, 'null'));
  UPDATE public.ad_test_runs SET status = 'Loser', finished_at = now() - interval '3 days' WHERE id = r1;
  SELECT * INTO run FROM public.ad_test_runs WHERE id = r1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('Winner -> Loser keeps finished_at (not writable)', run.finished_at = fin, run.finished_at::text);
  UPDATE public.ad_test_runs SET status = 'Winner' WHERE id = r1;

  -- Restart for another client; the first run stays as history.
  run := public.start_ad_test_run(t1, c2);
  r2 := run.id;
  SELECT * INTO ov FROM public.ad_test_overview WHERE test_id = t1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('restart after finish: new open run, history kept',
      ov.open_run_id = r2 AND ov.open_run_client_id = c2 AND ov.status = 'Briefed' AND ov.run_count = 2
        AND ov.finished_run_count = 1 AND ov.winner_count = 1 AND ov.client_count = 2
        AND ov.last_finished_run_id = r1 AND ov.last_result = 'Winner'
        AND ov.last_finished_client_name = 'ZZ runs client one' AND ov.last_cpl = 25.00,
      format('%s %s %s %s', ov.status, ov.run_count, ov.last_result, ov.last_finished_client_name)),
    ('finished run keeps its results',
      (SELECT r.status = 'Winner' AND r.spend = 1000 AND r.finished_at IS NOT NULL FROM public.ad_test_runs r WHERE r.id = r1), '');

  -- Reopen rule
  BEGIN
    UPDATE public.ad_test_runs SET status = 'Live' WHERE id = r1;
    INSERT INTO run_checks (rule, passed, detail) VALUES ('reopen while another run is open is refused', false, 'reopened');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('reopen while another run is open is refused (23505)', SQLSTATE = '23505', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.ad_test_runs SET status = 'Loser' WHERE id = r2;
  UPDATE public.ad_test_runs SET status = 'Paused' WHERE id = r1;
  SELECT * INTO run FROM public.ad_test_runs WHERE id = r1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('reopen with no other open run is allowed and clears finished_at',
      run.status = 'Paused' AND run.finished_at IS NULL, coalesce(run.finished_at::text, 'null'));
  UPDATE public.ad_test_runs SET status = 'Winner' WHERE id = r1;

  -- Same client again is allowed once nothing is open.
  run := public.start_ad_test_run(t1, c1);
  r3 := run.id;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('restart for the same client keeps both runs',
      (SELECT count(*) FROM public.ad_test_runs r WHERE r.test_id = t1 AND r.client_id = c1) = 2, '');

  -- History
  SELECT jsonb_agg(jsonb_build_object('type', e.event_type, 'payload', e.payload, 'client', e.client_id,
           'actor', e.actor_id, 'recipient', e.recipient_id) ORDER BY e.created_at, e.id)
  INTO ev FROM public.activity_events e WHERE e.subject_type = 'ad_test_run' AND e.subject_id = r1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('history: started event labelled with angle and client',
      EXISTS (SELECT 1 FROM public.activity_events e WHERE e.subject_id = r1 AND e.event_type = 'ad_test_run.started'
        AND e.payload->>'angle' = 'ZZ pain angle' AND e.payload->>'client_name' = 'ZZ runs client one'
        AND e.client_id = c1 AND e.actor_id = m_id AND e.recipient_id = am1), coalesce(ev::text, 'none')),
    ('history: status change from -> to',
      EXISTS (SELECT 1 FROM public.activity_events e WHERE e.subject_id = r1 AND e.event_type = 'ad_test_run.updated'
        AND e.payload #>> '{changes,status,from}' = 'Live' AND e.payload #>> '{changes,status,to}' = 'Winner'), ''),
    ('history: metric edits without a status change are not logged',
      (SELECT count(*) FROM public.activity_events e WHERE e.subject_id = r1) = 7,
      (SELECT count(*)::text FROM public.activity_events e WHERE e.subject_id = r1));

  -- Deleting a test that has runs is refused; archive is the way.
  BEGIN
    DELETE FROM public.ad_tests WHERE id = t1;
    INSERT INTO run_checks (rule, passed, detail) VALUES ('delete a test with runs is refused', false, 'deleted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('delete a test with runs is refused (23503)', SQLSTATE = '23503', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.ad_test_runs SET status = 'Loser' WHERE id = r3;
  UPDATE public.ad_tests SET archived_at = now() WHERE id = t1;
  BEGIN
    PERFORM public.start_ad_test_run(t1, c1);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('archived test cannot start', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('archived test cannot start (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.start_ad_test_run(gen_random_uuid(), c1);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('unknown test is P0002', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('unknown test is P0002', SQLSTATE = 'P0002', SQLSTATE || ' ' || SQLERRM);
  END;

  -- Client profile flow
  SELECT f.test_id, f.run_id INTO t_rpc, r_rpc
  FROM public.create_ad_test_for_client(c2, '  ZZ profile angle ', 'Hook', 'Problem aware', 'Image', NULL, NULL) f;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('create_ad_test_for_client: test + Briefed run for that client',
      EXISTS (SELECT 1 FROM public.ad_tests t WHERE t.id = t_rpc AND t.angle = 'ZZ profile angle'
                AND t.awareness_level = 'Problem aware' AND t.format = 'Image' AND t.created_by = m_id)
        AND EXISTS (SELECT 1 FROM public.ad_test_runs r WHERE r.id = r_rpc AND r.test_id = t_rpc
                AND r.client_id = c2 AND r.status = 'Briefed'),
      format('%s %s', t_rpc, r_rpc));
  BEGIN
    PERFORM public.create_ad_test_for_client(c2, '  ');
    INSERT INTO run_checks (rule, passed, detail) VALUES ('create_ad_test_for_client refuses a blank angle', false, 'created');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('create_ad_test_for_client refuses a blank angle (23514)', SQLSTATE = '23514', SQLSTATE || ' ' || SQLERRM);
  END;

  -- The spare idea for the account manager checks (the failed block above rolled it back).
  INSERT INTO public.ad_tests (angle) VALUES ('ZZ spare idea') RETURNING id INTO t2;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Account manager 1 (owns c1 only)
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', am1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('AM reads the whole test library',
      (SELECT count(*) FROM public.ad_tests t WHERE t.id IN (t1, t2, t_rpc)) = 3, ''),
    ('AM reads only runs of own clients',
      (SELECT count(*) FROM public.ad_test_runs r WHERE r.test_id IN (t1, t_rpc)) = 2
        AND NOT EXISTS (SELECT 1 FROM public.ad_test_runs r WHERE r.client_id = c2),
      (SELECT count(*)::text FROM public.ad_test_runs r WHERE r.test_id IN (t1, t_rpc)));

  SELECT * INTO ov FROM public.ad_test_overview WHERE test_id = t_rpc;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('AM overview: test busy on a client they cannot see -> is_running, status NULL, no run data',
      ov.is_running AND ov.status IS NULL AND ov.open_run_id IS NULL AND ov.run_count = 0,
      format('%s %s %s', ov.is_running, ov.status, ov.run_count));
  BEGIN
    PERFORM public.start_ad_test_run(t_rpc, c1);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('AM cannot start a busy test', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('AM cannot start a busy test; message hides the other client (23505)',
        SQLSTATE = '23505' AND SQLERRM LIKE '%another client%' AND SQLERRM NOT LIKE '%ZZ runs client two%',
        SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.start_ad_test_run(t2, c2);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('AM cannot start a run for another AM client', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    -- The client is invisible to this AM (RLS), so it reads as not found.
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('AM cannot start a run for another AM client (P0002, client hidden)', SQLSTATE = 'P0002', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO public.ad_test_runs (test_id, client_id) VALUES (t2, c2);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('AM direct insert for another client blocked by RLS', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('AM direct insert for another client blocked by RLS (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.ad_test_runs SET notes = 'x' WHERE id = r_rpc; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO run_checks (rule, passed, detail) VALUES ('AM update of another client run touches 0 rows', n = 0, n::text);

  run := public.start_ad_test_run(t2, c1);
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('AM starts a run for own client', run.client_id = c1 AND run.created_by = am1, run.status::text);
  UPDATE public.ad_tests SET hook = 'Edited by am1' WHERE id = t_rpc; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO run_checks (rule, passed, detail) VALUES ('AM (writer) edits a shared test idea', n = 1, n::text);
  DELETE FROM public.ad_tests WHERE id = t_rpc; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO run_checks (rule, passed, detail) VALUES ('AM cannot delete a test created by someone else', n = 0, n::text);
  INSERT INTO public.ad_tests (angle, created_by) VALUES ('ZZ am1 idea', m_id);
  INSERT INTO run_checks (rule, passed, detail)
  SELECT 'created_by is always the caller', t.created_by = am1, t.created_by::text
  FROM public.ad_tests t WHERE t.angle = 'ZZ am1 idea';
  DELETE FROM public.ad_tests WHERE angle = 'ZZ am1 idea'; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO run_checks (rule, passed, detail) VALUES ('AM deletes own test with no runs', n = 1, n::text);
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Viewer: reads everything, writes nothing
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('viewer reads tests and every run',
      (SELECT count(*) FROM public.ad_test_runs r WHERE r.client_id IN (c1, c2)) = 5
        AND (SELECT count(*) FROM public.ad_test_overview o WHERE o.test_id IN (t1, t2, t_rpc)) = 3,
      (SELECT count(*)::text FROM public.ad_test_runs r WHERE r.client_id IN (c1, c2)));
  BEGIN
    INSERT INTO public.ad_tests (angle) VALUES ('ZZ viewer idea');
    INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer cannot create tests', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer cannot create tests (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.create_ad_test_for_client(c1, 'ZZ viewer idea');
    INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer cannot use create_ad_test_for_client', false, 'created');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES
      ('viewer cannot use create_ad_test_for_client (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    PERFORM public.start_ad_test_run(t2, c2);
    INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer cannot start runs', false, 'started');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer cannot start runs (42501)', SQLSTATE = '42501', SQLSTATE || ' ' || SQLERRM);
  END;
  UPDATE public.ad_test_runs SET notes = 'x' WHERE client_id IN (c1, c2); GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer update of runs touches 0 rows', n = 0, n::text);
  UPDATE public.ad_tests SET hook = 'x' WHERE id IN (t1, t2); GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO run_checks (rule, passed, detail) VALUES ('viewer update of tests touches 0 rows', n = 0, n::text);
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- 0018 and 0019: starting a run and changing its status or results move clients.last_update
  -- (now() is fixed per transaction, so last_update is first moved into the past
  -- with a privileged correction).
  -- -------------------------------------------------------------------------
  UPDATE public.clients SET last_update = now() - interval '10 days' WHERE id = c1;
  SELECT count(*) INTO client_events FROM public.activity_events
  WHERE subject_type = 'client' AND subject_id = c1 AND event_type = 'client.updated';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT f.run_id INTO r_touch FROM public.create_ad_test_for_client(c1, 'ZZ touch angle') f;
  RESET ROLE;
  SELECT last_update INTO lu FROM public.clients WHERE id = c1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('starting a run moves the client last_update to now', lu = now(), lu::text);

  UPDATE public.clients SET last_update = now() - interval '10 days' WHERE id = c1;
  SET LOCAL ROLE authenticated;
  UPDATE public.ad_test_runs
  SET campaign = 'ZZ campaign', ad_set = 'ZZ ad set', start_date = current_date, end_date = current_date + 7,
      notes = 'ZZ run notes'
  WHERE id = r_touch;
  RESET ROLE;
  SELECT last_update INTO lu FROM public.clients WHERE id = c1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('editing only campaign, ad set, dates or notes does not touch the client',
      lu = now() - interval '10 days', lu::text);

  -- 0019: every result column touches the client on its own.
  FOREACH col IN ARRAY ARRAY['spend', 'impressions', 'clicks', 'leads', 'booked_calls', 'sales', 'revenue'] LOOP
    UPDATE public.clients SET last_update = now() - interval '10 days' WHERE id = c1;
    SET LOCAL ROLE authenticated;
    EXECUTE format('UPDATE public.ad_test_runs SET %I = coalesce(%I, 0) + 1 WHERE id = $1', col, col) USING r_touch;
    RESET ROLE;
    SELECT last_update INTO lu FROM public.clients WHERE id = c1;
    INSERT INTO run_checks (rule, passed, detail) VALUES
      (format('changing result %s moves the client last_update to now', col), lu = now(), lu::text);
  END LOOP;

  UPDATE public.clients SET last_update = now() - interval '10 days' WHERE id = c1;
  SET LOCAL ROLE authenticated;
  UPDATE public.ad_test_runs
  SET spend = spend, impressions = impressions, clicks = clicks, leads = leads,
      booked_calls = booked_calls, sales = sales, revenue = revenue
  WHERE id = r_touch;
  RESET ROLE;
  SELECT last_update INTO lu FROM public.clients WHERE id = c1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('saving the same results again does not touch the client', lu = now() - interval '10 days', lu::text);

  SET LOCAL ROLE authenticated;
  UPDATE public.ad_test_runs SET status = 'Live' WHERE id = r_touch;
  RESET ROLE;
  SELECT last_update INTO lu FROM public.clients WHERE id = c1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('a run status change moves the client last_update to now', lu = now(), lu::text),
    ('the touch writes no client.updated history event',
      (SELECT count(*) FROM public.activity_events
       WHERE subject_type = 'client' AND subject_id = c1 AND event_type = 'client.updated') = client_events, '');

  UPDATE public.clients SET last_update = now() - interval '10 days' WHERE id = c1;
  SET LOCAL ROLE authenticated;
  UPDATE public.ad_test_runs SET status = 'Live' WHERE id = r_touch;
  RESET ROLE;
  SELECT last_update INTO lu FROM public.clients WHERE id = c1;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('saving the same status again does not touch the client', lu = now() - interval '10 days', lu::text);

  -- Deleting a client removes its runs (as ad_tests did); history of that is client.deleted.
  DELETE FROM public.clients WHERE id = c2;
  INSERT INTO run_checks (rule, passed, detail) VALUES
    ('deleting a client deletes its runs, the tests stay',
      NOT EXISTS (SELECT 1 FROM public.ad_test_runs r WHERE r.client_id = c2)
        AND EXISTS (SELECT 1 FROM public.ad_tests t WHERE t.id = t_rpc), '');
END;
$$;

SELECT seq, passed, rule, detail FROM run_checks ORDER BY seq;

ROLLBACK;
