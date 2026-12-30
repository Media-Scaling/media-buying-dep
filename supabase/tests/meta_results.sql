-- Checks for migration 0031: Meta numbers in the results, typed reports as the fallback.
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users, clients, reports and imports (March 2025, far from real data).
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

SET LOCAL lock_timeout = '3s';

CREATE TEMP TABLE mr_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON mr_checks TO authenticated, service_role;
GRANT USAGE ON SEQUENCE mr_checks_seq_seq TO authenticated, service_role;

DO $$
DECLARE
  a_id uuid := gen_random_uuid();   -- admin
  g_id uuid := gen_random_uuid();   -- manager
  v_id uuid := gen_random_uuid();   -- viewer
  m_id uuid := gen_random_uuid();   -- media buyer of every client but c_eur
  p_id uuid := gen_random_uuid();   -- Client Partner of c_mix
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  model uuid := (SELECT id FROM public.close_models WHERE archived_at IS NULL ORDER BY sort_order, name LIMIT 1);
  partner uuid;
  c_mix uuid;    -- typed month plus imported days
  c_ads uuid;    -- Meta only, no typed report
  c_bare uuid;   -- Meta only, the account never sent an event
  c_buy uuid;    -- purchase event chosen
  c_eur uuid;    -- account in another currency
  c_none uuid;   -- no ad account
  c_new uuid;    -- account typed, never synced
  c_bad uuid;    -- typed text that is not an id
  r record;
  who record;
  bad record;
  got text;
  state text;
  detail text;
  n bigint;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.metares.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (a_id, 'admin'), (g_id, 'manager'), (v_id, 'viewer'), (m_id, 'buyer'), (p_id, 'partner')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id = a_id;
  UPDATE public.profiles SET role = 'manager' WHERE id = g_id;
  UPDATE public.profiles SET role = 'viewer' WHERE id = v_id;
  UPDATE public.profiles SET role = 'media_buyer' WHERE id = m_id;
  UPDATE public.profiles SET role = 'client_partner' WHERE id = p_id;
  INSERT INTO public.client_partners (name, sort_order, profile_id) VALUES ('ZZ Metares Partner', 991, p_id)
  RETURNING id INTO partner;

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id, client_partner_id)
  VALUES ('ZZ mr mix', 'ZZ', 'Scale', active_status, m_id, model, ' 101 ', partner) RETURNING id INTO c_mix;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr ads', 'ZZ', 'Scale', active_status, m_id, model, 'act_102') RETURNING id INTO c_ads;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr bare', 'ZZ', 'Scale', active_status, m_id, model, '103') RETURNING id INTO c_bare;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr buy', 'ZZ', 'Scale', active_status, m_id, model, '104') RETURNING id INTO c_buy;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr eur', 'ZZ', 'Scale', active_status, g_id, model, '105') RETURNING id INTO c_eur;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr none', 'ZZ', 'Scale', active_status, m_id, model, ' ') RETURNING id INTO c_none;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr new', 'ZZ', 'Scale', active_status, m_id, model, '107') RETURNING id INTO c_new;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, ad_account_id)
  VALUES ('ZZ mr bad', 'ZZ', 'Scale', active_status, m_id, model, ' my account ') RETURNING id INTO c_bad;

  -- c_mix: March typed as one report; Mar 1-10 imported, ads only on Mar 2 and 3.
  INSERT INTO public.performance_reports
    (client_id, period, period_end, spend, impressions, clicks, page_views, leads, booked_calls, sales, revenue)
  VALUES (c_mix, '2025-03-01', '2025-03-31', 3100, 31000, 310, 155, 62, 31, 31, 6200),
         (c_eur, '2025-03-01', '2025-03-02', 100, 1000, 10, 5, 4, 2, 1, 500),
         (c_buy, '2025-03-01', '2025-03-02', 999, 999, 99, 99, 99, 6, 99, 999);

  SET LOCAL ROLE service_role;
  INSERT INTO public.meta_connections (client_id, ad_account_id, status, currency, account_name, timezone_name, last_attempt_at, last_success_at, last_error)
  VALUES (c_mix, 'act_101', 'connected', 'USD', 'ZZ one', 'UTC', now(), now(), NULL),
         (c_ads, 'act_102', 'error', 'USD', 'ZZ two', 'UTC', now(), now() - interval '1 day', 'ZZ no access'),
         (c_bare, 'act_103', 'connected', 'USD', NULL, 'UTC', now(), now(), NULL),
         (c_buy, 'act_104', 'connected', 'USD', NULL, 'UTC', now(), now(), NULL),
         (c_eur, 'act_105', 'connected', 'EUR', NULL, 'UTC', now(), now(), NULL),
         (c_bad, 'my account', 'error', NULL, NULL, NULL, now(), NULL, 'ZZ not valid');
  PERFORM public.replace_meta_insights(c_mix, 'act_101', '2025-03-01', '2025-03-10', '2025-03-09', jsonb_build_array(
    jsonb_build_object('day', '2025-03-02', 'campaign_id', '1', 'spend', 300, 'impressions', 3000, 'clicks', 99,
      'link_clicks', 30, 'landing_page_views', 15, 'actions', jsonb_build_object('lead', 5, 'landing_page_view', 15)),
    jsonb_build_object('day', '2025-03-02', 'campaign_id', '2', 'spend', 100, 'impressions', 1000,
      'actions', jsonb_build_object('lead', 1)),
    jsonb_build_object('day', '2025-03-03', 'campaign_id', '1', 'spend', 50, 'impressions', 500)));
  PERFORM public.replace_meta_insights(c_ads, 'act_102', '2025-03-01', '2025-03-02', '2025-03-02', jsonb_build_array(
    jsonb_build_object('day', '2025-03-01', 'campaign_id', '1', 'spend', 10, 'impressions', 100, 'link_clicks', 4,
      'actions', jsonb_build_object('lead', 2, 'custom', 7))));
  PERFORM public.replace_meta_insights(c_bare, 'act_103', '2025-03-01', '2025-03-02', '2025-03-02', jsonb_build_array(
    jsonb_build_object('day', '2025-03-01', 'campaign_id', '1', 'spend', 10, 'impressions', 100)));
  PERFORM public.replace_meta_insights(c_buy, 'act_104', '2025-03-01', '2025-03-04', '2025-03-04', jsonb_build_array(
    jsonb_build_object('day', '2025-03-01', 'campaign_id', '1', 'spend', 10,
      'actions', jsonb_build_object('purchase', 2), 'action_values', jsonb_build_object('purchase', 80.5)),
    jsonb_build_object('day', '2025-03-03', 'campaign_id', '1', 'spend', 10,
      'actions', jsonb_build_object('purchase', 1))));
  PERFORM public.replace_meta_insights(c_eur, 'act_105', '2025-03-01', '2025-03-02', '2025-03-02', jsonb_build_array(
    jsonb_build_object('day', '2025-03-01', 'campaign_id', '1', 'spend', 77)));
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- -------------------------------------------------------------------------
  -- One day at a time
  -- -------------------------------------------------------------------------
  SELECT * INTO r FROM public.performance_by_client('2025-03-02', '2025-03-02', p_client_ids => ARRAY[c_mix]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('imported day: Meta sums its campaigns and the typed report is not added',
      (r.spend, r.impressions, r.clicks, r.page_views, r.leads) = (400, 4000, 30, 15, 6), row_to_json(r)::text),
    ('imported day: clicks are link clicks', r.clicks = 30 AND r.connect_rate = 50, r.clicks::text),
    ('imported day: booked calls, sales and revenue stay typed (1 a day, revenue 200)',
      (r.booked_calls, r.sales, r.revenue) = (1, 1, 200), row_to_json(r)::text),
    ('a day with Meta and a typed report still counts the report', r.report_count = 1 AND r.covered_days = 1, '');

  SELECT * INTO r FROM public.performance_by_client('2025-03-05', '2025-03-05', p_client_ids => ARRAY[c_mix]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('imported day without ads: 0 for spend, impressions, clicks and for events sent before',
      (r.spend, r.impressions, r.clicks, r.page_views, r.leads) = (0, 0, 0, 0, 0), row_to_json(r)::text);
  SELECT * INTO r FROM public.performance_by_client('2025-03-10', '2025-03-10', p_client_ids => ARRAY[c_mix]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('an imported day that is still open counts as imported', r.spend = 0, r.spend::text);

  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-02', p_client_ids => ARRAY[c_bare]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('events the account never sent are no data, not 0', r.spend = 10 AND r.clicks = 0
      AND r.page_views IS NULL AND r.leads IS NULL AND r.sales IS NULL AND r.revenue IS NULL, row_to_json(r)::text),
    ('Meta only: days are covered and no typed report is counted', r.covered_days = 2 AND r.report_count = 0, '');

  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-01', p_client_ids => ARRAY[c_buy]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('imported day: an event the account never sent falls back to the typed report, spend does not',
      r.spend = 10 AND r.clicks = 0 AND r.page_views = 50 AND r.leads = 49.5, row_to_json(r)::text);

  -- -------------------------------------------------------------------------
  -- Remainder of a longer typed report
  -- -------------------------------------------------------------------------
  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_mix]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('month with imported days inside keeps the typed total',
      (r.spend, r.impressions, r.clicks, r.page_views, r.leads, r.booked_calls) = (3100, 31000, 310, 155, 62, 31),
      row_to_json(r)::text);
  SELECT * INTO r FROM public.performance_by_client('2025-03-11', '2025-03-11', p_client_ids => ARRAY[c_mix]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('a day not imported gets the remainder, also when the imported days are outside the period',
      r.spend = round((3100 - 450) / 21.0, 2) AND r.leads = round((62 - 6) / 21.0, 1), row_to_json(r)::text);
  SELECT sum(s.spend) AS spend, count(*) FILTER (WHERE s.clients_with_data = 1) AS days INTO r
  FROM public.performance_series('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_mix]) s;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('the daily series sums to the month', abs(r.spend - 3100) <= 0.25 AND r.days = 31, r.spend::text);

  -- -------------------------------------------------------------------------
  -- Functions over several clients
  -- -------------------------------------------------------------------------
  SELECT * INTO r FROM public.performance_summary('2025-03-01', '2025-03-02', p_client_ids => ARRAY[c_mix, c_ads, c_bare, c_none]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('performance_summary: spend 420, 3 clients with data, 1 typed report',
      (r.spend, r.clients_with_data, r.report_count, r.covered_client_days) = (420, 3, 1, 6), row_to_json(r)::text);
  SELECT * INTO r FROM public.management_dashboard('2025-03-01', '2025-03-02', p_client_ids => ARRAY[c_mix, c_ads, c_bare, c_none]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('management_dashboard agrees', (r.spend, r.clients_with_data, r.leads) = (420, 3, 8), row_to_json(r)::text);

  -- -------------------------------------------------------------------------
  -- Events
  -- -------------------------------------------------------------------------
  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-01', p_client_ids => ARRAY[c_buy]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('without a purchase event, sales and revenue stay typed', r.sales = 49.5 AND r.revenue = 499.5, row_to_json(r)::text);
  PERFORM public.set_meta_events(c_buy, NULL, ' purchase ');
  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-01', p_client_ids => ARRAY[c_buy]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('with a purchase event, Meta gives sales and revenue; booked calls stay typed',
      (r.sales, r.revenue, r.booked_calls) = (2, 80.5, 3), row_to_json(r)::text);
  SELECT * INTO r FROM public.performance_by_client('2025-03-02', '2025-03-02', p_client_ids => ARRAY[c_buy]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('a day without purchases is 0 sales and 0 revenue', (r.sales, r.revenue) = (0, 0), row_to_json(r)::text);
  SELECT * INTO r FROM public.performance_by_client('2025-03-03', '2025-03-03', p_client_ids => ARRAY[c_buy]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('purchases sent without a value, nothing typed: unknown revenue', r.sales = 1 AND r.revenue IS NULL, row_to_json(r)::text);
  PERFORM public.set_meta_events(c_ads, 'custom', NULL);
  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-02', p_client_ids => ARRAY[c_ads]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES ('the chosen lead event is used', r.leads = 7, r.leads::text);
  PERFORM public.set_meta_events(c_ads, NULL, 'custom');
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('meta_fields: purchases without a value give sales, revenue stays typed', (
      SELECT meta_fields = '{spend,impressions,clicks,leads,sales}' FROM public.client_meta_status WHERE client_id = c_ads), ''),
    ('meta_fields: sales and revenue with a purchase event that sends values; leads never sent', (
      SELECT meta_fields = '{spend,impressions,clicks,sales,revenue}' FROM public.client_meta_status WHERE client_id = c_buy), ''),
    ('meta_fields: page views and leads once sent', (
      SELECT meta_fields = '{spend,impressions,clicks,page_views,leads}' FROM public.client_meta_status WHERE client_id = c_mix), ''),
    ('meta_fields: only the ad fields for an account without events', (
      SELECT meta_fields = '{spend,impressions,clicks}' FROM public.client_meta_status WHERE client_id = c_bare), '');
  PERFORM public.set_meta_events(c_ads, '', NULL);
  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-02', p_client_ids => ARRAY[c_ads]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('no lead event means the default, lead', r.leads = 2 AND (
      SELECT lead_action_type IS NULL FROM public.client_meta_status WHERE client_id = c_ads), r.leads::text);

  -- -------------------------------------------------------------------------
  -- Sources and status
  -- -------------------------------------------------------------------------
  SELECT string_agg(s.source || coalesce(':' || s.day_closed::text, ''), ',' ORDER BY s.day) INTO got
  FROM public.performance_day_sources(c_mix, '2025-02-28', '2025-03-01') s;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('day sources: none before the report, meta on an imported day', got = 'none,meta:true', got);
  SELECT string_agg(s.source || coalesce(':' || s.day_closed::text, ''), ',' ORDER BY s.day) INTO got
  FROM public.performance_day_sources(c_mix, '2025-03-10', '2025-03-11') s;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('day sources: an open imported day, then manual', got = 'meta:false,manual', got);

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', g_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR who IN SELECT * FROM (VALUES
    ('connected', c_mix, 'connected', 'act_101'), ('failed sync', c_ads, 'error', 'act_102'),
    ('another currency', c_eur, 'wrong_currency', 'act_105'), ('blank id', c_none, 'not_connected', NULL),
    ('id not synced yet', c_new, 'never_synced', 'act_107'), ('text that is not an id', c_bad, 'error', 'my account')
  ) AS w(name, id, expected, account) LOOP
    SELECT * INTO r FROM public.client_meta_status WHERE client_id = who.id;
    INSERT INTO mr_checks (rule, passed, detail) VALUES
      ('status: ' || who.name, r.state = who.expected AND r.ad_account_id IS NOT DISTINCT FROM who.account, row_to_json(r)::text);
  END LOOP;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('status lists the events the account sent; empty when none', (
      SELECT available_action_types = ARRAY['landing_page_view', 'lead'] FROM public.client_meta_status WHERE client_id = c_mix)
      AND (SELECT available_action_types = '{}' FROM public.client_meta_status WHERE client_id = c_none), '');
  SELECT * INTO r FROM public.performance_by_client('2025-03-01', '2025-03-02', p_client_ids => ARRAY[c_eur]);
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('another currency and no account give no meta_fields', (
      SELECT count(*) = 2 FROM public.client_meta_status WHERE client_id IN (c_eur, c_none) AND meta_fields = '{}'), ''),
    ('another currency is not used: the typed report counts', r.spend = 100 AND r.leads = 4, row_to_json(r)::text);

  -- -------------------------------------------------------------------------
  -- Access
  -- -------------------------------------------------------------------------
  RESET ROLE;
  FOR who IN SELECT * FROM (VALUES
    ('admin', a_id, 'meta', 400, 8, true), ('manager', g_id, 'meta', 400, 8, true), ('viewer', v_id, 'meta', 400, 8, false),
    ('media buyer', m_id, 'meta', 400, 7, true), ('Client Partner', p_id, 'meta', 400, 1, false)
  ) AS w(name, id, source, spend, clients, may_choose) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', who.id, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT s.source INTO got FROM public.performance_day_sources(c_mix, '2025-03-02', '2025-03-02') s;
    SELECT b.spend INTO r FROM public.performance_by_client('2025-03-02', '2025-03-02', p_client_ids => ARRAY[c_mix]) b;
    SELECT count(*) INTO n FROM public.client_meta_status
    WHERE client_id IN (c_mix, c_ads, c_bare, c_buy, c_eur, c_none, c_new, c_bad);
    INSERT INTO mr_checks (rule, passed, detail) VALUES
      (who.name || ' reads the same numbers, source and only their clients',
        got = who.source AND r.spend = who.spend AND n = who.clients, concat_ws(' ', got, r.spend, n));
    BEGIN
      PERFORM public.set_meta_events(c_mix, 'lead', NULL);
      INSERT INTO mr_checks (rule, passed, detail) VALUES (who.name || ' choosing events', who.may_choose, 'allowed');
    EXCEPTION WHEN insufficient_privilege THEN
      INSERT INTO mr_checks (rule, passed, detail) VALUES (who.name || ' choosing events', NOT who.may_choose, 'refused');
    END;
    RESET ROLE;
  END LOOP;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT s.source INTO got FROM public.performance_day_sources(c_ads, '2025-03-01', '2025-03-01') s;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('Client Partner learns nothing about another client', got = 'none', got);
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR bad IN SELECT * FROM (VALUES
    ('media buyer, client of someone else', c_eur, NULL, NULL, '42501'),
    ('no client', NULL::uuid, NULL, NULL, '42501'),
    ('account never synced', c_new, 'lead', NULL, '22023'),
    ('lead event never sent', c_mix, 'leed', NULL, '22023'),
    ('purchase event never sent', c_mix, NULL, 'lead2', '22023')
  ) AS b(name, client, lead, purchase, code) LOOP
    BEGIN
      PERFORM public.set_meta_events(bad.client, bad.lead, bad.purchase);
      INSERT INTO mr_checks (rule, passed, detail) VALUES ('events refused: ' || bad.name, false, 'ran');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
      INSERT INTO mr_checks (rule, passed, detail) VALUES ('events refused: ' || bad.name, state = bad.code, state || ' ' || detail);
    END;
  END LOOP;
  BEGIN
    PERFORM public.performance_day_sources(c_mix, '2025-03-02', '2025-03-01');
    INSERT INTO mr_checks (rule, passed, detail) VALUES ('day sources: a period backwards is refused', false, 'ran');
  EXCEPTION WHEN invalid_parameter_value THEN
    INSERT INTO mr_checks (rule, passed, detail) VALUES ('day sources: a period backwards is refused', true, SQLERRM);
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- The account changes; an event sent once is remembered
  -- -------------------------------------------------------------------------
  SET LOCAL ROLE service_role;
  PERFORM public.replace_meta_insights(c_ads, 'act_102', '2025-03-01', '2025-03-02', '2025-03-02', '[]');
  RESET ROLE;
  SELECT v.leads INTO r FROM private.meta_day_values('2025-03-01', '2025-03-01', ARRAY[c_ads]) v;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('an event sent before stays known when its rows are replaced', r.leads = 0, r.leads::text);
  UPDATE public.clients SET ad_account_id = '999' WHERE id = c_mix;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', g_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO r FROM public.performance_by_client('2025-03-02', '2025-03-02', p_client_ids => ARRAY[c_mix]);
  SELECT string_agg(s.state || ' ' || s.ad_account_id, '') INTO got FROM public.client_meta_status s WHERE s.client_id = c_mix;
  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('days of a former ad account stop counting: back to the typed report', r.spend = 100, r.spend::text),
    ('a changed ad account reads as never synced', got = 'never_synced act_999', got);
  RESET ROLE;

  INSERT INTO mr_checks (rule, passed, detail) VALUES
    ('anon has no access', NOT (
      has_table_privilege('anon', 'public.client_meta_status', 'SELECT')
      OR has_table_privilege('anon', 'public.meta_account_events', 'SELECT')
      OR has_function_privilege('anon', 'public.performance_day_sources(uuid, date, date)', 'EXECUTE')
      OR has_function_privilege('anon', 'public.set_meta_events(uuid, text, text)', 'EXECUTE')), ''),
    ('signed-in users cannot write the event list', NOT (
      has_table_privilege('authenticated', 'public.meta_account_events', 'INSERT, UPDATE, DELETE')), '');
  PERFORM set_config('request.jwt.claims', '', true);
END;
$$;

SELECT seq, passed, rule, detail FROM mr_checks ORDER BY seq;

ROLLBACK;
