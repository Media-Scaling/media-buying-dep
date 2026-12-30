-- Checks for migration 0029: Meta connections, daily numbers and imported days.
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users and clients created inside the transaction.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

SET LOCAL lock_timeout = '3s';

CREATE TEMP TABLE mi_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON mi_checks TO authenticated, service_role;
GRANT USAGE ON SEQUENCE mi_checks_seq_seq TO authenticated, service_role;

DO $$
DECLARE
  a_id uuid := gen_random_uuid();   -- admin
  g_id uuid := gen_random_uuid();   -- manager
  v_id uuid := gen_random_uuid();   -- viewer
  m_id uuid := gen_random_uuid();   -- media buyer of c_one
  p_id uuid := gen_random_uuid();   -- Client Partner of c_two
  x_id uuid := gen_random_uuid();   -- deactivated admin
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  partner uuid;
  c_one uuid;
  c_two uuid;
  stored integer;
  n bigint;
  expected bigint;
  state text;
  detail text;
  who record;
  bad record;
  tbl text;
  stmt text;
  before_rows jsonb;
  before_days jsonb;
  today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.meta.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (a_id, 'admin'), (g_id, 'manager'), (v_id, 'viewer'), (m_id, 'buyer'),
               (p_id, 'partner'), (x_id, 'off')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id IN (a_id, x_id);
  UPDATE public.profiles SET role = 'manager' WHERE id = g_id;
  UPDATE public.profiles SET role = 'media_buyer' WHERE id = m_id;
  UPDATE public.profiles SET role = 'client_partner' WHERE id = p_id;
  UPDATE public.profiles SET is_active = false WHERE id = x_id;
  INSERT INTO public.client_partners (name, sort_order, profile_id) VALUES ('ZZ Meta Partner', 990, p_id)
  RETURNING id INTO partner;

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id)
  VALUES ('ZZ meta one', 'ZZ', 'Onboarding', active_status, m_id) RETURNING id INTO c_one;
  INSERT INTO public.clients (name, business, phase, status_id, client_partner_id)
  VALUES ('ZZ meta two', 'ZZ', 'Onboarding', active_status, partner) RETURNING id INTO c_two;

  -- -------------------------------------------------------------------------
  -- service_role: the sync's own reads and writes
  -- -------------------------------------------------------------------------
  SET LOCAL ROLE service_role;
  SELECT count(*) INTO n FROM public.client_overview WHERE client_id IN (c_one, c_two) AND NOT is_churned;
  INSERT INTO mi_checks (rule, passed, detail) VALUES ('service_role lists the clients to sync', n = 2, n::text);

  INSERT INTO public.meta_connections (client_id, ad_account_id, status, last_attempt_at)
  VALUES (c_one, 'act_1', 'connected', now()), (c_two, 'act_2', 'error', now());
  BEGIN
    UPDATE public.meta_connections SET status = 'maybe' WHERE client_id = c_one;
    INSERT INTO mi_checks (rule, passed, detail) VALUES ('unknown connection status refused', false, 'saved');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO mi_checks (rule, passed, detail) VALUES ('unknown connection status refused', true, '');
  END;

  stored := public.replace_meta_insights(c_one, 'act_1', today - 4, today, today - 1, jsonb_build_array(
    jsonb_build_object('day', today - 4, 'campaign_id', '10', 'campaign_name', 'A', 'spend', 12.34,
      'impressions', 0, 'clicks', 5, 'link_clicks', NULL, 'landing_page_views', NULL,
      'actions', jsonb_build_object('lead', 3), 'action_values', NULL),
    jsonb_build_object('day', today - 4, 'campaign_id', '20', 'spend', 1),
    jsonb_build_object('day', today, 'campaign_id', '10', 'spend', 2)));
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('replace returns the rows stored', stored = 3, stored::text),
    ('0 stays 0 and what Meta did not send stays NULL', (
      SELECT spend = 12.34 AND impressions = 0 AND clicks = 5 AND link_clicks IS NULL
        AND landing_page_views IS NULL AND actions = '{"lead": 3}' AND action_values IS NULL
      FROM public.meta_daily_insights WHERE client_id = c_one AND campaign_id = '10' AND day = today - 4), ''),
    ('every day of the window is imported, days without ads included', (
      SELECT count(*) = 5 AND min(day) = today - 4 AND max(day) = today
      FROM public.meta_imported_days WHERE client_id = c_one AND ad_account_id = 'act_1'), ''),
    ('today is imported but not closed; the days before are closed', (
      SELECT bool_and(day_closed = (day < today)) FROM public.meta_imported_days WHERE client_id = c_one), '');

  -- A read with zero rows still counts as imported.
  stored := public.replace_meta_insights(c_two, 'act_2', today - 2, today - 1, today - 1, '[]');
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('zero rows: nothing stored, days imported', stored = 0
      AND NOT EXISTS (SELECT 1 FROM public.meta_daily_insights WHERE client_id = c_two)
      AND (SELECT count(*) FROM public.meta_imported_days WHERE client_id = c_two AND day_closed) = 2, stored::text),
    ('a day outside every read is not imported', NOT EXISTS (
      SELECT 1 FROM public.meta_imported_days WHERE client_id = c_two AND day NOT IN (today - 2, today - 1)), '');

  -- Same call twice: same result. A campaign gone from Meta disappears, other days stay.
  FOR i IN 1..2 LOOP
    stored := public.replace_meta_insights(c_one, 'act_1', today - 1, today, today - 1,
      jsonb_build_array(jsonb_build_object('day', today, 'campaign_id', '30', 'spend', 9)));
  END LOOP;
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('replace is idempotent and removes campaigns gone from the window', (
      SELECT string_agg(campaign_id || '@' || (today - day), ',' ORDER BY day, campaign_id)
      FROM public.meta_daily_insights WHERE client_id = c_one) = '10@4,20@4,30@0', ''),
    ('imported days are not duplicated', (
      SELECT count(*) FROM public.meta_imported_days WHERE client_id = c_one) = 5, '');

  -- A partial day becomes closed on a later read.
  PERFORM public.replace_meta_insights(c_two, 'act_2', today - 1, today - 1, today - 2, '[]');
  SELECT count(*) INTO n FROM public.meta_imported_days WHERE client_id = c_two AND day = today - 1 AND NOT day_closed;
  PERFORM public.replace_meta_insights(c_two, 'act_2', today - 1, today - 1, today - 1, '[]');
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('an open day becomes closed when it is read again after it ends', n = 1 AND (
      SELECT day_closed FROM public.meta_imported_days WHERE client_id = c_two AND day = today - 1), '');

  -- Another account of the same client is not touched.
  PERFORM public.replace_meta_insights(c_one, 'act_9', today - 4, today, today - 1, '[]');
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('replace touches only its own ad account', (
      SELECT count(*) FROM public.meta_daily_insights WHERE client_id = c_one AND ad_account_id = 'act_1') = 3, '');

  -- -------------------------------------------------------------------------
  -- Refused calls change neither the rows nor the imported days
  -- -------------------------------------------------------------------------
  SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day, d.campaign_id) INTO before_rows
  FROM public.meta_daily_insights d WHERE client_id = c_one;
  SELECT jsonb_agg(to_jsonb(d) ORDER BY d.ad_account_id, d.day) INTO before_days
  FROM public.meta_imported_days d WHERE client_id = c_one;
  FOR bad IN SELECT * FROM (VALUES
    ('row before the window', 'act_1', today - 1, today, today - 1, jsonb_build_array(jsonb_build_object('day', today - 2, 'campaign_id', '1')), '22023'),
    ('row after the window', 'act_1', today - 3, today - 2, today - 1, jsonb_build_array(jsonb_build_object('day', today - 1, 'campaign_id', '1')), '22023'),
    ('row without campaign', 'act_1', today, today, today - 1, jsonb_build_array(jsonb_build_object('day', today)), '22023'),
    ('row without day', 'act_1', today, today, today - 1, jsonb_build_array(jsonb_build_object('campaign_id', '1')), '22023'),
    ('row that is not an object', 'act_1', today, today, today - 1, '[1]'::jsonb, '22023'),
    ('rows not an array', 'act_1', today, today, today - 1, '{}'::jsonb, '22023'),
    ('rows missing', 'act_1', today, today, today - 1, NULL::jsonb, '22023'),
    ('window backwards', 'act_1', today, today - 1, today - 1, '[]'::jsonb, '22023'),
    ('window too long', 'act_1', today - 400, today, today - 1, '[]'::jsonb, '22023'),
    ('window in the future', 'act_1', today, today + 2, today - 1, '[]'::jsonb, '22023'),
    ('today or later marked as closed', 'act_1', today, today, today + 1, '[]'::jsonb, '22023'),
    ('last closed day missing', 'act_1', today, today, NULL::date, '[]'::jsonb, '22023'),
    ('account id not normalized', '1', today, today, today - 1, '[]'::jsonb, '22023'),
    ('repeated campaign and day', 'act_1', today, today, today - 1, jsonb_build_array(
      jsonb_build_object('day', today, 'campaign_id', '1'), jsonb_build_object('day', today, 'campaign_id', '1')), '23505')
  ) AS b(name, account, since, until, closed, payload, code) LOOP
    BEGIN
      PERFORM public.replace_meta_insights(c_one, bad.account, bad.since, bad.until, bad.closed, bad.payload);
      INSERT INTO mi_checks (rule, passed, detail) VALUES ('refused: ' || bad.name, false, 'ran');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
      INSERT INTO mi_checks (rule, passed, detail) VALUES ('refused: ' || bad.name, state = bad.code, state || ' ' || detail);
    END;
  END LOOP;
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('refused calls leave the rows and the imported days unchanged',
      before_rows = (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.day, d.campaign_id)
                     FROM public.meta_daily_insights d WHERE client_id = c_one)
      AND before_days = (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.ad_account_id, d.day)
                         FROM public.meta_imported_days d WHERE client_id = c_one), '');
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Signed-in users: same visibility as performance_reports, no writes
  -- -------------------------------------------------------------------------
  FOR who IN SELECT * FROM (VALUES
    ('admin', a_id, 2), ('manager', g_id, 2), ('viewer', v_id, 2), ('media buyer (own client only)', m_id, 1),
    ('Client Partner (own client only)', p_id, 1), ('deactivated user', x_id, 0)
  ) AS w(name, id, clients) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', who.id, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOREACH tbl IN ARRAY ARRAY['meta_connections', 'meta_imported_days'] LOOP
      EXECUTE format('SELECT count(DISTINCT client_id) FROM public.%I WHERE client_id IN ($1, $2)', tbl)
        INTO n USING c_one, c_two;
      INSERT INTO mi_checks (rule, passed, detail) VALUES (who.name || ' reads ' || tbl, n = who.clients, n::text);
    END LOOP;
    -- Only c_one has rows, so the Client Partner of c_two sees none.
    SELECT count(DISTINCT client_id) INTO n FROM public.meta_daily_insights WHERE client_id IN (c_one, c_two);
    expected := CASE WHEN who.id IN (p_id, x_id) THEN 0 ELSE 1 END;
    INSERT INTO mi_checks (rule, passed, detail) VALUES (who.name || ' reads meta_daily_insights', n = expected, n::text);
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', a_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOREACH tbl IN ARRAY ARRAY['meta_connections', 'meta_daily_insights', 'meta_imported_days'] LOOP
    FOREACH stmt IN ARRAY ARRAY['INSERT INTO public.%I DEFAULT VALUES',
      'UPDATE public.%I SET ad_account_id = ''act_0'' WHERE false', 'DELETE FROM public.%I WHERE false'] LOOP
      BEGIN
        EXECUTE format(stmt, tbl);
        INSERT INTO mi_checks (rule, passed, detail) VALUES ('admin cannot write: ' || format(stmt, tbl), false, 'ran');
      EXCEPTION WHEN insufficient_privilege THEN
        INSERT INTO mi_checks (rule, passed, detail) VALUES ('admin cannot write: ' || format(stmt, tbl), true, '');
      WHEN OTHERS THEN
        INSERT INTO mi_checks (rule, passed, detail) VALUES ('admin cannot write: ' || format(stmt, tbl), false, SQLERRM);
      END;
    END LOOP;
  END LOOP;
  BEGIN
    PERFORM public.replace_meta_insights(c_one, 'act_1', today, today, today - 1, '[]');
    INSERT INTO mi_checks (rule, passed, detail) VALUES ('admin cannot call replace_meta_insights', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO mi_checks (rule, passed, detail) VALUES ('admin cannot call replace_meta_insights', true, '');
  END;
  RESET ROLE;

  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('anon has no access', NOT (
      has_table_privilege('anon', 'public.meta_connections', 'SELECT')
      OR has_table_privilege('anon', 'public.meta_daily_insights', 'SELECT')
      OR has_table_privilege('anon', 'public.meta_imported_days', 'SELECT')
      OR has_function_privilege('anon', 'public.replace_meta_insights(uuid, text, date, date, date, jsonb)', 'EXECUTE')), '');

  PERFORM set_config('request.jwt.claims', '', true);
  DELETE FROM public.clients WHERE id = c_one;
  INSERT INTO mi_checks (rule, passed, detail) VALUES
    ('deleting a client deletes its Meta data', NOT EXISTS (SELECT 1 FROM public.meta_connections WHERE client_id = c_one)
      AND NOT EXISTS (SELECT 1 FROM public.meta_daily_insights WHERE client_id = c_one)
      AND NOT EXISTS (SELECT 1 FROM public.meta_imported_days WHERE client_id = c_one), '');
END;
$$;

SELECT seq, passed, rule, detail FROM mi_checks ORDER BY seq;

ROLLBACK;
