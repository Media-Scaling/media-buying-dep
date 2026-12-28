-- Checks for migration 0015: management dashboard (backlog C11) and overlapping reports (C15).
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users, a CP, a niche, clients and reports (March 2025, far from real data)
-- created inside the transaction; no real row is modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE dash_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON dash_checks TO authenticated;
GRANT USAGE ON SEQUENCE dash_checks_seq_seq TO authenticated;

DO $$
DECLARE
  m_id uuid := gen_random_uuid();   -- manager
  a_id uuid := gen_random_uuid();   -- account manager
  v_id uuid := gen_random_uuid();   -- viewer
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  paused_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Paused' AND is_default);
  cp1 uuid;
  n1 uuid;
  c_a uuid; c_b uuid; c_c uuid; c_d uuid; c_e uuid; c_f uuid;      -- overlap fixtures
  c_n10 uuid; c_n60 uuid; c_n200 uuid; c_np uuid; c_t uuid;        -- client-count fixtures
  r_daily uuid;
  perf uuid[];
  counts uuid[];
  today date := private.business_today();
  x numeric;
  y numeric;
  n bigint;
  t1 timestamptz;
  detail text;
  d record;
  pc record;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.dash.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (m_id, 'manager'), (a_id, 'am'), (v_id, 'viewer')) AS u(id, tag);
  UPDATE public.profiles SET role = 'manager' WHERE id = m_id;
  UPDATE public.profiles SET role = 'account_manager' WHERE id = a_id;
  UPDATE public.profiles SET role = 'viewer' WHERE id = v_id;

  INSERT INTO public.client_partners (name) VALUES ('ZZ dash CP') RETURNING id INTO cp1;
  INSERT INTO public.niches (name) VALUES ('ZZ dash niche') RETURNING id INTO n1;

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, client_partner_id, niche_id, close_model_id)
  VALUES ('ZZ dash A', 'ZZ', 'Scale', active_status, a_id, cp1, NULL, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_a;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, client_partner_id, niche_id, close_model_id)
  VALUES ('ZZ dash B', 'ZZ', 'Scale', active_status, a_id, cp1, n1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_b;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ dash C', 'ZZ', 'Scale', active_status, a_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_c;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ dash D', 'ZZ', 'Scale', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_d;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ dash E', 'ZZ', 'Scale', paused_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_e;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ dash F', 'ZZ', 'Scale', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_f;
  perf := ARRAY[c_a, c_b, c_c, c_d, c_e, c_f];

  -- A: weekly inside monthly.            Month 3100 (Mar 1-31), week 1400 (Mar 8-14).
  -- B: three levels.                     + day 500 (Mar 10).
  -- C: partial overlap.                  15 days 1500 (Mar 1-15), 11 days 2200 (Mar 10-20).
  -- D: same length, shifted.             7 days 700 (Feb 26 - Mar 4), 7 days 1400 (Mar 1-7).
  -- E: gaps.                             500 (Mar 1-5), 1000 (Mar 11-15).
  -- F: week without sales / revenue.     Month: spend 3100, leads 310, bookings 62, sales 10,
  --                                      revenue 31000. Week Mar 8-14: spend 1400, leads 140,
  --                                      bookings 28, no sales, no revenue.
  INSERT INTO public.performance_reports (client_id, period, period_end, spend) VALUES
    (c_a, '2025-03-01', '2025-03-31', 3100), (c_a, '2025-03-08', '2025-03-14', 1400),
    (c_b, '2025-03-01', '2025-03-31', 3100), (c_b, '2025-03-08', '2025-03-14', 1400),
    (c_c, '2025-03-01', '2025-03-15', 1500), (c_c, '2025-03-10', '2025-03-20', 2200),
    (c_d, '2025-02-26', '2025-03-04', 700), (c_d, '2025-03-01', '2025-03-07', 1400),
    (c_e, '2025-03-01', '2025-03-05', 500), (c_e, '2025-03-11', '2025-03-15', 1000);
  INSERT INTO public.performance_reports (client_id, period, period_end, spend)
  VALUES (c_b, '2025-03-10', '2025-03-10', 500) RETURNING id INTO r_daily;
  INSERT INTO public.performance_reports (client_id, period, period_end, spend, leads, booked_calls, sales, revenue)
  VALUES (c_f, '2025-03-01', '2025-03-31', 3100, 310, 62, 10, 31000),
         (c_f, '2025-03-08', '2025-03-14', 1400, 140, 28, NULL, NULL);

  -- Client-count fixtures (privileged inserts may set onboarding_started_at).
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, onboarding_started_at, close_model_id)
  VALUES ('ZZ dash N10', 'ZZ', 'Build', active_status, m_id, now() - interval '10 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_n10;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, onboarding_started_at, close_model_id)
  VALUES ('ZZ dash N60', 'ZZ', 'Build', active_status, m_id, now() - interval '60 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_n60;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, onboarding_started_at, close_model_id)
  VALUES ('ZZ dash N200', 'ZZ', 'Build', active_status, m_id, now() - interval '200 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_n200;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, onboarding_started_at, close_model_id)
  VALUES ('ZZ dash NP', 'ZZ', 'Paused', active_status, m_id, now() - interval '5 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_np;
  counts := ARRAY[c_n10, c_n60, c_n200, c_np];

  -- -------------------------------------------------------------------------
  -- onboarding_started_at trigger
  -- -------------------------------------------------------------------------
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ dash T', 'ZZ', 'Onboarding', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_t;
  SELECT onboarding_started_at INTO t1 FROM public.clients WHERE id = c_t;
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('insert in Onboarding sets onboarding_started_at = now()', t1 = now(), coalesce(t1::text, 'NULL')),
    ('insert in Build leaves onboarding_started_at NULL (privileged value aside)',
      (SELECT onboarding_started_at IS NULL FROM public.clients WHERE id = c_a), ''),
    ('privileged insert keeps an explicit onboarding_started_at',
      (SELECT onboarding_started_at = now() - interval '60 days' FROM public.clients WHERE id = c_n60), '');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.clients SET phase = 'Onboarding' WHERE id = c_a;
  SELECT onboarding_started_at INTO t1 FROM public.clients WHERE id = c_a;
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('moving to Onboarding sets it', t1 = now(), coalesce(t1::text, 'NULL'));
  UPDATE public.clients SET onboarding_started_at = now() - interval '400 days' WHERE id = c_a;
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('API user cannot overwrite it',
      (SELECT onboarding_started_at = now() FROM public.clients WHERE id = c_a), '');
  UPDATE public.clients SET phase = 'Build' WHERE id = c_t;
  UPDATE public.clients SET phase = 'Onboarding' WHERE id = c_t;
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('re-entering Onboarding keeps the first entry',
      (SELECT onboarding_started_at = now() FROM public.clients WHERE id = c_t), ''),
    ('no history key for onboarding_started_at', NOT EXISTS (
      SELECT 1 FROM public.activity_events e
      WHERE e.client_id IN (c_a, c_t) AND e.payload->'changes' ? 'onboarding_started_at'), ''),
    ('client_overview exposes onboarding_started_at',
      (SELECT onboarding_started_at = now() FROM public.client_overview WHERE client_id = c_t), '');
  RESET ROLE;
  UPDATE public.clients SET phase = 'Scale' WHERE id = c_a;   -- back to the fixture state (privileged)

  -- -------------------------------------------------------------------------
  -- C15: overlap rule (as the manager, through the public RPCs)
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- A: weekly inside monthly
  SELECT spend, report_count INTO x, n FROM public.performance_by_client('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_a]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('A: month with a week inside sums to the monthly total (3100, was 3800)', x = 3100 AND n = 2, x::text || ' / ' || n);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-08', '2025-03-14', p_client_ids => ARRAY[c_a]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('A: the week is the weekly report (1400)', x = 1400, x::text);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-01', '2025-03-07', p_client_ids => ARRAY[c_a]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('A: Mar 1-7 = remainder 1700 / 24 days x 7 (495.83)', x = 495.83, x::text);

  -- B: three levels
  SELECT spend, report_count INTO x, n FROM public.performance_by_client('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_b]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('B: month = 3100 with week and day inside', x = 3100 AND n = 3, x::text || ' / ' || n);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-08', '2025-03-14', p_client_ids => ARRAY[c_b]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('B: week = 1400 with the day inside', x = 1400, x::text);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-10', '2025-03-10', p_client_ids => ARRAY[c_b]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('B: the day = 500', x = 500, x::text);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-11', '2025-03-14', p_client_ids => ARRAY[c_b]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('B: Mar 11-14 = week remainder 900 / 6 x 4 (600)', x = 600, x::text);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('B: the daily report owns Mar 10', coalesce((
    SELECT o.report_id = r_daily FROM private.report_day_owners('2025-03-10', '2025-03-10', ARRAY[c_b]) o), false), '');
  SELECT sum(s.spend) INTO x FROM public.performance_series('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_b]) s;
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('B: daily series sums to the month (+-0.25 rounding)', abs(x - 3100) <= 0.25, x::text);

  -- C: partial overlap
  SELECT spend INTO x FROM public.performance_by_client('2025-03-01', '2025-03-20', p_client_ids => ARRAY[c_c]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('C: partial overlap Mar 1-20 = 2500 (was 3100)', x = 2500, x::text);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-01', '2025-03-15', p_client_ids => ARRAY[c_c]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('C: Mar 1-15 = the 15-day report (1500)', x = 1500, x::text);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-16', '2025-03-20', p_client_ids => ARRAY[c_c]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('C: Mar 16-20 = 5 x 200 (1000)', x = 1000, x::text);

  -- D: same span is impossible; same length shifted splits by month
  BEGIN
    INSERT INTO public.performance_reports (client_id, period, period_end, spend)
    VALUES (c_d, '2025-03-01', '2025-03-07', 9999);
    INSERT INTO dash_checks (rule, passed, detail) VALUES ('D: a second report with the same span is rejected', false, 'inserted');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO dash_checks (rule, passed, detail) VALUES ('D: a second report with the same span is rejected', true, '');
  END;
  SELECT spend INTO x FROM public.performance_by_client('2025-02-26', '2025-03-07', p_client_ids => ARRAY[c_d]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('D: same-length overlap Feb 26 - Mar 7 = 300 + 1400', x = 1700, x::text);
  SELECT spend INTO x FROM public.performance_by_client('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_d]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('D: March days go to the report inside March (1400)', x = 1400, x::text);

  -- E: gaps
  SELECT spend, covered_days INTO x, n FROM public.performance_by_client('2025-03-01', '2025-03-15', p_client_ids => ARRAY[c_e]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('E: gaps: 1500 over 10 covered days', x = 1500 AND n = 10, x::text || ' / ' || n);
  SELECT spend, report_count INTO x, n FROM public.performance_by_client('2025-03-06', '2025-03-10', p_client_ids => ARRAY[c_e]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('E: a gap has no data (NULL, 0 reports)', x IS NULL AND n = 0, coalesce(x::text, 'NULL') || ' / ' || n);

  -- F: field-level ownership and the dashboard math
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_f]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('F: spend 3100', d.spend = 3100, d.spend::text),
    ('F: revenue keeps the monthly 31000 (week without revenue does not erase it)', d.revenue = 31000, d.revenue::text),
    ('F: sales 10', d.sales = 10, d.sales::text),
    ('F: ROAS = 31000 / 3100 = 10.00', d.roas = 10.00, d.roas::text),
    ('F: cost per sale = 3100 / 10 = 310.00', d.cost_per_sale = 310.00, d.cost_per_sale::text),
    ('F: funnel leads 310, bookings 62', d.leads = 310 AND d.booked_calls = 62, d.leads || ' / ' || d.booked_calls),
    ('F: close rate = 10 / 62 = 16.13', d.close_rate = 16.13, d.close_rate::text),
    ('F: booking rate = 62 / 310 = 20.00', d.booking_rate = 20.00, d.booking_rate::text),
    ('F: report_count 2, clients_with_data 1, 31 covered client days',
      d.report_count = 2 AND d.clients_with_data = 1 AND d.covered_client_days = 31,
      d.report_count || ' / ' || d.clients_with_data || ' / ' || d.covered_client_days);

  -- The dashboard results equal performance_summary (one definition)
  SELECT * INTO pc FROM public.performance_summary('2025-03-01', '2025-03-31', p_client_ids => perf);
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => perf);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('dashboard = performance_summary (spend, revenue, ROAS, sales, leads, bookings, close rate, CAC)',
      (d.spend, d.revenue, d.roas, d.sales, d.leads, d.booked_calls, d.close_rate, d.cost_per_sale)
        IS NOT DISTINCT FROM (pc.spend, pc.revenue, pc.roas, pc.sales, pc.leads, pc.booked_calls, pc.close_rate, pc.cost_per_sale),
      d.spend::text || ' vs ' || pc.spend::text),
    ('scope: 6 clients, March spend A 3100 + B 3100 + C 2500 + D 1400 + E 1500 + F 3100',
      d.clients_in_scope = 6 AND d.spend = 14700,
      d.clients_in_scope || ' / ' || d.spend);

  -- Filters
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => perf, p_client_partner_ids => ARRAY[cp1]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('filter: Client Partner (A + B = 6200)', d.spend = 6200 AND d.clients_in_scope = 2, d.spend::text);
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => perf, p_niche_ids => ARRAY[n1]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('filter: niche (B = 3100)', d.spend = 3100 AND d.clients_in_scope = 1, d.spend::text);
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => perf, p_active_only => true);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('filter: active only drops paused E', d.clients_in_scope = 5 AND d.spend = 13200, d.spend::text);

  -- Comparison period
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', '2025-02-01', '2025-02-28', p_client_ids => ARRAY[c_d]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('compare: Feb = 300, Mar = 1400 for D', d.compare_spend = 300 AND d.spend = 1400 AND d.compare_days = 28,
      coalesce(d.compare_spend::text, 'NULL') || ' / ' || d.spend),
    ('client counts are NULL before the pipeline history starts', d.active_clients IS NULL AND d.compare_active_clients IS NULL, '');
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => ARRAY[c_d]);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('no comparison: compare_* NULL', d.compare_from IS NULL AND d.compare_spend IS NULL AND d.compare_report_count IS NULL, '');

  -- Clients: active and new (as of today)
  SELECT * INTO d FROM public.management_dashboard(date_trunc('month', today)::date, today,
    today - 7, today - 1, p_client_ids => counts);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('as_of = end of period capped at today', d.as_of = today, d.as_of::text),
    ('active clients: 3 (paused one excluded)', d.active_clients = 3, d.active_clients::text),
    ('new < 30 days: 1 (10 days ago)', d.new_clients_30d = 1, d.new_clients_30d::text),
    ('new < 120 days: 2 (10 and 60 days ago)', d.new_clients_120d = 2, d.new_clients_120d::text),
    ('past as_of uses history: fixtures did not exist yesterday (0)', d.compare_active_clients = 0,
      coalesce(d.compare_active_clients::text, 'NULL'));
  SELECT * INTO d FROM public.management_dashboard(today, today + 10, p_client_ids => counts);
  INSERT INTO dash_checks (rule, passed, detail) VALUES ('a period ending in the future counts as of today', d.as_of = today AND d.active_clients = 3, d.as_of::text);

  -- Validation
  BEGIN
    PERFORM * FROM public.management_dashboard('2025-03-31', '2025-03-01');
    INSERT INTO dash_checks (rule, passed, detail) VALUES ('inverted range rejected', false, 'ran');
  EXCEPTION WHEN invalid_parameter_value THEN
    INSERT INTO dash_checks (rule, passed, detail) VALUES ('inverted range rejected', true, '');
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Access: AM sees only its clients, viewer reads everything
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => perf || counts);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('AM: only own clients in scope (A, B, C)', d.clients_in_scope = 3 AND d.spend = 8700,
      d.clients_in_scope || ' / ' || d.spend);
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO d FROM public.management_dashboard('2025-03-01', '2025-03-31', p_client_ids => perf);
  INSERT INTO dash_checks (rule, passed, detail) VALUES
    ('viewer: reads every client', d.clients_in_scope = 6, d.clients_in_scope::text);
  RESET ROLE;
END;
$$;

SELECT seq, passed, rule, detail FROM dash_checks ORDER BY seq;

ROLLBACK;
