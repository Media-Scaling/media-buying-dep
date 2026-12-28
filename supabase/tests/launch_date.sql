-- Checks for migrations 0024 and 0025 (release "Client launch date"): launch status on client_overview,
-- the automatic launch date, write rules per role, history events and the Overdue bell view.
-- Runs against the live database in a transaction that always rolls back; fixtures are
-- throwaway users and clients, no real row is modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE launch_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON launch_checks TO authenticated;
GRANT USAGE ON SEQUENCE launch_checks_seq_seq TO authenticated;

DO $$
DECLARE
  cp uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  mb2 uuid := gen_random_uuid();
  mgr uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  today date := private.business_today();
  -- Labels computed as the owner (private functions are not callable by API users).
  lbl_today text := private.format_us_date(private.business_today());
  lbl_m3 text := private.format_us_date(private.business_today() - 3);
  lbl_p10 text := private.format_us_date(private.business_today() + 10);
  paused_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Paused' AND is_default);
  k_cp uuid; k_nodate uuid; k_launch uuid; k_paused uuid; k_auto uuid;
  r record;
  ev jsonb;
  n bigint;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'zz.launch.' || u.tag || '@mediascaling.com', json_build_object('full_name', 'ZZ launch ' || u.tag)::jsonb, now(), now()
  FROM (VALUES (cp, 'cp'), (mb, 'mb'), (mb2, 'mb2'), (mgr, 'mgr'), (viewer, 'viewer')) AS u(id, tag);
  UPDATE public.profiles SET role = 'client_partner' WHERE id = cp;
  UPDATE public.profiles SET role = 'media_buyer' WHERE id IN (mb, mb2);
  UPDATE public.profiles SET role = 'manager' WHERE id = mgr;

  -- Client Partner creates a client with an expected date (web app).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cp, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, offer, expected_launch_date, close_model_id)
  VALUES ('ZZ launch cp', 'ZZ', 'OSS', today + 10, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_cp;
  SELECT launch_status, days_overdue, expected_launch_date, launched_on INTO r
  FROM public.client_overview WHERE client_id = k_cp;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('CP sets the expected date on create; status on_track, 0 days overdue',
      r.expected_launch_date = today + 10 AND r.launch_status = 'on_track' AND r.days_overdue = 0
        AND r.launched_on IS NULL, row_to_json(r)::text);
  SELECT payload INTO ev FROM public.activity_events WHERE client_id = k_cp AND event_type = 'client.created';
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('client.created carries the expected date and its label',
      ev->>'expected_launch_date' = (today + 10)::text
        AND ev->>'expected_launch_date_label' = lbl_p10, ev::text);

  BEGIN
    UPDATE public.clients SET expected_launch_date = today + 20 WHERE id = k_cp;
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('CP cannot change the expected date', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES
      ('CP cannot change the expected date (42501)',
        SQLSTATE = '42501' AND SQLERRM = 'Only Media Buyers and above can change the expected ads launch.', SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET expected_launch_date = NULL WHERE id = k_cp;
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('CP cannot clear the expected date', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('CP cannot clear the expected date (42501)', SQLSTATE = '42501', SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET launched_on = today WHERE id = k_cp;
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('CP cannot set the launch date', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES
      ('CP cannot set the launch date (42501)',
        SQLSTATE = '42501' AND SQLERRM = 'Only Media Buyers and above can set the ads live date.', SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, offer, launched_on, close_model_id) VALUES ('ZZ launch cp2', 'ZZ', 'OSS', today, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('CP cannot create a client with a launch date', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('CP cannot create a client with a launch date (42501)', SQLSTATE = '42501', SQLERRM);
  END;
  BEGIN
    INSERT INTO public.clients (name, business, offer, expected_launch_date, close_model_id) VALUES ('ZZ launch cp3', 'ZZ', 'OSS', DATE '1999-01-01', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1));
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('expected date out of range refused', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('expected date out of range refused (23514)', SQLSTATE = '23514', SQLERRM);
  END;
  UPDATE public.clients SET links = 'https://example.com' WHERE id = k_cp; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('CP still edits other fields of a client with an expected date', n = 1, n::text);
  INSERT INTO public.clients (name, business, offer, close_model_id) VALUES ('ZZ launch nodate', 'ZZ', 'VSS', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_nodate;
  RESET ROLE;

  SELECT launch_status, days_overdue INTO r FROM public.client_overview WHERE client_id = k_nodate;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('no expected date: status no_date, 0 days overdue', r.launch_status = 'no_date' AND r.days_overdue = 0, row_to_json(r)::text);

  -- Manager makes mb the Media Buyer and changes the expected date.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET assigned_am_id = mb WHERE id IN (k_cp, k_nodate);
  UPDATE public.clients SET expected_launch_date = today WHERE id = k_cp; GET DIAGNOSTICS n = ROW_COUNT;
  SELECT launch_status, days_overdue INTO r FROM public.client_overview WHERE client_id = k_cp;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('manager changes the expected date; due today is on_track', n = 1 AND r.launch_status = 'on_track' AND r.days_overdue = 0, row_to_json(r)::text);
  RESET ROLE;

  -- Media Buyer moves it into the past: overdue. A connector request tags the event.
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', mb, 'role', 'authenticated', 'client_id', 'zz-test-oauth-client')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET expected_launch_date = today - 3 WHERE id = k_cp; GET DIAGNOSTICS n = ROW_COUNT;
  SELECT launch_status, days_overdue INTO r FROM public.client_overview WHERE client_id = k_cp;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('media buyer changes the expected date; past date is overdue by 3 days',
      n = 1 AND r.launch_status = 'overdue' AND r.days_overdue = 3, row_to_json(r)::text);
  SELECT payload INTO ev FROM public.activity_events
  WHERE client_id = k_cp AND event_type = 'client.updated'
    AND payload->'changes'->'expected_launch_date'->>'to' = (today - 3)::text;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('expected date change logged with old/new values and US labels, connector source kept',
      ev->'changes'->'expected_launch_date'->>'from' = today::text
        AND ev->'changes'->'expected_launch_date'->>'to' = (today - 3)::text
        AND ev->'changes'->'expected_launch_date'->>'from_label' = lbl_today
        AND ev->'changes'->'expected_launch_date'->>'to_label' = lbl_m3
        AND ev->>'source' = 'claude_connector', ev::text);
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('bell: the client''s Media Buyer sees the overdue client',
      EXISTS (SELECT 1 FROM public.my_overdue_launches WHERE client_id = k_cp AND days_overdue = 3)
        AND NOT EXISTS (SELECT 1 FROM public.my_overdue_launches WHERE client_id = k_nodate),
      (SELECT json_agg(m)::text FROM public.my_overdue_launches m));

  -- A paused overdue client does not ring the bell.
  INSERT INTO public.clients (name, business, offer, assigned_am_id, expected_launch_date, status_id, close_model_id)
  VALUES ('ZZ launch paused', 'ZZ', 'ISS', mb, today - 5, paused_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_paused;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('bell: paused overdue client is left out (status still overdue)',
      NOT EXISTS (SELECT 1 FROM public.my_overdue_launches WHERE client_id = k_paused)
        AND (SELECT launch_status FROM public.client_overview WHERE client_id = k_paused) = 'overdue', k_paused::text);
  RESET ROLE;

  -- Nobody else gets the bell item.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('bell: a manager who is not the Media Buyer does not see it',
      NOT EXISTS (SELECT 1 FROM public.my_overdue_launches WHERE client_id = k_cp), '');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cp, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('bell: the Client Partner does not see it (status is visible to them)',
      NOT EXISTS (SELECT 1 FROM public.my_overdue_launches WHERE client_id = k_cp)
        AND (SELECT launch_status FROM public.client_overview WHERE client_id = k_cp) = 'overdue', '');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mb2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('bell: another media buyer sees nothing', NOT EXISTS (SELECT 1 FROM public.my_overdue_launches), '');
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', viewer, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('bell: a viewer sees nothing', NOT EXISTS (SELECT 1 FROM public.my_overdue_launches), '');
  UPDATE public.clients SET expected_launch_date = today WHERE id = k_cp; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO launch_checks (rule, passed, detail) VALUES ('viewer cannot change the expected date (no row)', n = 0, n::text);
  RESET ROLE;

  -- Automatic launch date, as the Media Buyer moving the stage.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, offer, assigned_am_id, client_partner_user_id, expected_launch_date, phase, close_model_id)
  VALUES ('ZZ launch go', 'ZZ', 'VSS', mb, cp, today - 1, 'Go live', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_launch;
  UPDATE public.clients SET phase = 'Paused' WHERE id = k_launch;
  UPDATE public.clients SET phase = 'Go live' WHERE id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('Go live to Paused does not launch',
      (SELECT launched_on IS NULL FROM public.clients WHERE id = k_launch), '');
  UPDATE public.clients SET phase = 'Optimize' WHERE id = k_launch;
  SELECT launched_on, launch_status, days_overdue INTO r FROM public.client_overview WHERE client_id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('Go live to Optimize sets launched_on = business today; status launched, 0 days overdue',
      r.launched_on = today AND r.launch_status = 'launched' AND r.days_overdue = 0, row_to_json(r)::text);
  SELECT payload INTO ev FROM public.activity_events
  WHERE client_id = k_launch AND event_type = 'client.updated' AND payload->'changes' ? 'launched_on';
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('automatic launch date logged with the stage move',
      ev->'changes' ? 'phase' AND ev->'changes'->'launched_on'->>'to' = today::text
        AND ev->'changes'->'launched_on'->>'to_label' = lbl_today
        AND ev->'changes'->'launched_on'->'from_label' = 'null'::jsonb, ev::text);
  UPDATE public.clients SET phase = 'Go live' WHERE id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('demotion back to Go live keeps launched_on',
      (SELECT launched_on = today FROM public.clients WHERE id = k_launch), '');

  -- Manual corrections by a Media Buyer.
  UPDATE public.clients SET launched_on = today - 30 WHERE id = k_launch; GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.clients SET phase = 'Scale' WHERE id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('media buyer corrects launched_on by hand; a later launch move keeps it',
      n = 1 AND (SELECT launched_on = today - 30 FROM public.clients WHERE id = k_launch), '');
  -- Since 0025: a future launch date (ads scheduled to start later) is accepted and counts as launched.
  UPDATE public.clients SET launched_on = today + 7 WHERE id = k_launch; GET DIAGNOSTICS n = ROW_COUNT;
  SELECT launch_status, days_overdue INTO r FROM public.client_overview WHERE client_id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('future launch date accepted: launched, never overdue (expected date in the past)',
      n = 1 AND r.launch_status = 'launched' AND r.days_overdue = 0
        AND NOT EXISTS (SELECT 1 FROM public.my_overdue_launches WHERE client_id = k_launch),
      row_to_json(r)::text);
  BEGIN
    UPDATE public.clients SET launched_on = DATE '2100-01-01' WHERE id = k_launch;
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('launch date after 2099 refused', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES
      ('launch date after 2099 refused (23514)',
        SQLSTATE = '23514' AND SQLERRM = 'The ads live date must be between 2020-01-01 and 2099-12-31.', SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET launched_on = DATE '2019-12-31' WHERE id = k_launch;
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('launch date before 2020 refused', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO launch_checks (rule, passed, detail) VALUES ('launch date before 2020 refused (23514)', SQLSTATE = '23514', SQLERRM);
  END;
  UPDATE public.clients SET launched_on = NULL WHERE id = k_launch;
  SELECT launch_status, days_overdue INTO r FROM public.client_overview WHERE client_id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('clearing launched_on by hand; client in Scale with a past date is overdue again',
      r.launch_status = 'overdue' AND r.days_overdue = 1, row_to_json(r)::text);
  UPDATE public.clients SET expected_launch_date = NULL WHERE id = k_launch;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('media buyer clears the expected date: no_date',
      (SELECT launch_status FROM public.client_overview WHERE client_id = k_launch) = 'no_date', '');
  RESET ROLE;

  -- Auto-advance: approving every Go live requirement moves the client to Optimize
  -- (advance_client_stage, SECURITY DEFINER) and records the launch date.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, offer, assigned_am_id, client_partner_user_id, expected_launch_date, phase, close_model_id)
  VALUES ('ZZ launch auto', 'ZZ', 'OSS', mb, cp, today + 5, 'Go live', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_auto;
  UPDATE public.client_requirements cr SET status = 'Approved'
  FROM public.stage_requirements sr
  WHERE cr.client_id = k_auto AND sr.id = cr.requirement_id AND sr.stage = 'Go live' AND sr.archived_at IS NULL;
  SELECT phase, launched_on, launch_status INTO r FROM public.client_overview WHERE client_id = k_auto;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('auto-advance Go live to Optimize records the launch date (launched before the expected date)',
      r.phase = 'Optimize' AND r.launched_on = today AND r.launch_status = 'launched', row_to_json(r)::text);
  RESET ROLE;

  -- Manager sets a launch date by hand on a client in Onboarding.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', mgr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET launched_on = today - 2 WHERE id = k_nodate; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO launch_checks (rule, passed, detail) VALUES
    ('manager sets launched_on by hand: launched',
      n = 1 AND (SELECT launch_status FROM public.client_overview WHERE client_id = k_nodate) = 'launched', '');
  RESET ROLE;
END;
$$;

SELECT seq, passed, rule, detail FROM launch_checks ORDER BY seq;

ROLLBACK;
