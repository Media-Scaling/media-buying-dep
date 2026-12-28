-- Checks for migration 0016: clients.stage_entered_at and client_overview.days_in_stage
-- (backlog C21). Runs against the live database in a transaction that always rolls back.
-- Fixtures are a throwaway manager, clients, history events and daily snapshots created
-- inside the transaction; no real row is modified.
--
-- now() is fixed for the whole transaction, so "set to now()" checks first move the value
-- into the past with a privileged correction.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE stage_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON stage_checks TO authenticated;
GRANT USAGE ON SEQUENCE stage_checks_seq_seq TO authenticated;

DO $$
DECLARE
  m_id uuid := gen_random_uuid();   -- manager
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  tz text := private.app_time_zone();
  today date := private.business_today();
  auto_stage public.client_phase;
  next_stage public.client_phase;
  c_ins uuid; c_priv uuid; c_api uuid; c_move uuid; c_auto uuid;
  c_hist uuid; c_snap uuid; c_created uuid; c_clamp uuid;
  t1 timestamptz;
  lu timestamptz;
  ph public.client_phase;
  ev jsonb;
  d record;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  VALUES (m_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'zz.stage.manager@mediascaling.com', jsonb_build_object('full_name', 'ZZ stage manager'), now(), now());
  UPDATE public.profiles SET role = 'manager' WHERE id = m_id;

  -- -------------------------------------------------------------------------
  -- Insert
  -- -------------------------------------------------------------------------
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ stage insert', 'ZZ', 'Build', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_ins;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, stage_entered_at, close_model_id)
  VALUES ('ZZ stage privileged', 'ZZ', 'Build', active_status, m_id, now() - interval '45 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO c_priv;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('insert sets stage_entered_at = now()',
      (SELECT stage_entered_at = now() FROM public.clients WHERE id = c_ins), ''),
    ('privileged insert keeps an explicit stage_entered_at',
      (SELECT stage_entered_at = now() - interval '45 days' FROM public.clients WHERE id = c_priv), '');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, stage_entered_at, close_model_id)
  VALUES ('ZZ stage api', 'ZZ', 'Build', active_status, m_id, now() - interval '400 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO c_api;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('API insert cannot choose stage_entered_at (gets now())',
      (SELECT stage_entered_at = now() FROM public.clients WHERE id = c_api), '');
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Bookkeeping: a privileged correction moves neither last_update nor history
  -- -------------------------------------------------------------------------
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ stage move', 'ZZ', 'Build', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_move;
  UPDATE public.clients SET last_update = now() - interval '3 days' WHERE id = c_move;
  SELECT last_update INTO lu FROM public.clients WHERE id = c_move;
  UPDATE public.clients SET stage_entered_at = now() - interval '10 days' WHERE id = c_move;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('privileged correction is kept',
      (SELECT stage_entered_at = now() - interval '10 days' FROM public.clients WHERE id = c_move), ''),
    ('correcting stage_entered_at leaves last_update untouched',
      (SELECT last_update = lu FROM public.clients WHERE id = c_move), lu::text),
    ('correcting stage_entered_at writes no history', NOT EXISTS (
      SELECT 1 FROM public.activity_events e
      WHERE e.client_id = c_move AND e.event_type = 'client.updated'), ''),
    ('client_overview.days_in_stage = business days since stage_entered_at (10)',
      (SELECT o.days_in_stage = 10
              AND o.days_in_stage = today - private.business_date(o.stage_entered_at)
       FROM public.client_overview o WHERE o.client_id = c_move),
      (SELECT o.days_in_stage::text FROM public.client_overview o WHERE o.client_id = c_move));

  -- -------------------------------------------------------------------------
  -- Manual moves (as a manager through the API role)
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET notes = 'ZZ note' WHERE id = c_move;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('editing another field keeps stage_entered_at',
      (SELECT stage_entered_at = now() - interval '10 days' FROM public.clients WHERE id = c_move), '');
  UPDATE public.clients SET stage_entered_at = now() - interval '400 days' WHERE id = c_move;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('API user cannot overwrite stage_entered_at',
      (SELECT stage_entered_at = now() - interval '10 days' FROM public.clients WHERE id = c_move), '');
  UPDATE public.clients SET phase = 'Editing' WHERE id = c_move;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('manual phase move sets stage_entered_at = now()',
      (SELECT stage_entered_at = now() FROM public.clients WHERE id = c_move), ''),
    ('client_overview.days_in_stage is 0 after a move',
      (SELECT days_in_stage = 0 FROM public.client_overview WHERE client_id = c_move), ''),
    ('history logs the phase change, never stage_entered_at',
      EXISTS (SELECT 1 FROM public.activity_events e
              WHERE e.client_id = c_move AND e.payload->'changes' ? 'phase')
      AND NOT EXISTS (SELECT 1 FROM public.activity_events e
              WHERE e.client_id = c_move AND e.payload->'changes' ? 'stage_entered_at'), '');
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Auto-advance (0014): approving every requirement of the current stage
  -- -------------------------------------------------------------------------
  SELECT r.stage INTO auto_stage
  FROM public.stage_requirements r
  WHERE r.archived_at IS NULL AND r.stage NOT IN ('Scale', 'Paused')
  ORDER BY array_position(enum_range(NULL::public.client_phase), r.stage)
  LIMIT 1;
  next_stage := (enum_range(NULL::public.client_phase))[array_position(enum_range(NULL::public.client_phase), auto_stage) + 1];
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, stage_entered_at, close_model_id)
  VALUES ('ZZ stage auto', 'ZZ', auto_stage, active_status, m_id, now() - interval '20 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO c_auto;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.client_requirements cr SET status = 'Approved'
  FROM public.stage_requirements r
  WHERE r.id = cr.requirement_id AND cr.client_id = c_auto
    AND r.stage = auto_stage AND r.archived_at IS NULL;
  RESET ROLE;

  SELECT c.phase, c.stage_entered_at INTO ph, t1 FROM public.clients c WHERE c.id = c_auto;
  SELECT e.payload INTO ev FROM public.activity_events e
  WHERE e.client_id = c_auto AND e.payload->'changes' ? 'phase' ORDER BY e.created_at DESC LIMIT 1;
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('auto-advance moves the client and sets stage_entered_at = now()',
      ph = next_stage AND t1 = now(), coalesce(auto_stage::text, 'none') || ' -> ' || ph::text),
    ('the automatic move is logged as automatic', coalesce((ev->>'automatic')::boolean, false),
      coalesce(ev::text, 'no event'));

  -- -------------------------------------------------------------------------
  -- Backfill rule: private.derive_stage_entered_at()
  -- -------------------------------------------------------------------------
  -- History wins: the last logged phase change into the current phase.
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, created_at, close_model_id)
  VALUES ('ZZ stage hist', 'ZZ', 'Build', active_status, m_id, now() - interval '30 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO c_hist;
  INSERT INTO public.activity_events (event_type, client_id, subject_type, subject_id, payload, created_at) VALUES
    ('client.updated', c_hist, 'client', c_hist,
      '{"changes": {"phase": {"from": "Onboarding", "to": "Build"}}}', now() - interval '20 days'),
    ('client.updated', c_hist, 'client', c_hist,
      '{"changes": {"phase": {"from": "Build", "to": "Onboarding"}}}', now() - interval '12 days'),
    ('client.updated', c_hist, 'client', c_hist,
      '{"changes": {"phase": {"from": "Onboarding", "to": "Build"}}}', now() - interval '5 days'),
    ('client.updated', c_hist, 'client', c_hist,
      '{"changes": {"notes": {"from": null, "to": "x"}}}', now() - interval '1 day');

  -- Snapshots: the last logged change is not into the current phase, so the start of
  -- the latest unbroken run in the current phase is used.
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, created_at, close_model_id)
  VALUES ('ZZ stage snap', 'ZZ', 'Build', active_status, m_id, now() - interval '30 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO c_snap;
  INSERT INTO public.activity_events (event_type, client_id, subject_type, subject_id, payload, created_at) VALUES
    ('client.updated', c_snap, 'client', c_snap,
      '{"changes": {"phase": {"from": "Build", "to": "Onboarding"}}}', now() - interval '6 days');
  INSERT INTO public.client_daily_snapshots (day, client_id, phase, source)
  SELECT today - v.back, c_snap, v.phase::public.client_phase, 'backfill'
  FROM (VALUES (9, 'Onboarding'), (8, 'Build'), (7, 'Build'), (6, 'Onboarding'), (5, 'Build'), (4, 'Build'))
    AS v(back, phase)
  ON CONFLICT (client_id, day) DO UPDATE SET phase = excluded.phase;

  -- Neither history nor snapshots: created_at.
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, created_at, close_model_id)
  VALUES ('ZZ stage created', 'ZZ', 'Build', active_status, m_id, now() - interval '30 days', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO c_created;
  DELETE FROM public.client_daily_snapshots WHERE client_id = c_created;

  -- A snapshot day never puts the entry before created_at.
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ stage clamp', 'ZZ', 'Build', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_clamp;
  INSERT INTO public.client_daily_snapshots (day, client_id, phase, source)
  VALUES (today - 3, c_clamp, 'Build', 'backfill')
  ON CONFLICT (client_id, day) DO UPDATE SET phase = excluded.phase;

  SELECT * INTO d FROM private.derive_stage_entered_at(ARRAY[c_hist]);
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('backfill: last logged phase change into the current phase',
      d.source = 'history' AND d.entered_at = now() - interval '5 days', d.source || ' ' || d.entered_at);
  SELECT * INTO d FROM private.derive_stage_entered_at(ARRAY[c_snap]);
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('backfill: else start of the latest snapshot run in the current phase (business tz)',
      d.source = 'snapshot' AND d.entered_at = (today - 5)::timestamp AT TIME ZONE tz,
      d.source || ' ' || d.entered_at);
  SELECT * INTO d FROM private.derive_stage_entered_at(ARRAY[c_created]);
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('backfill: else created_at',
      d.source = 'created_at' AND d.entered_at = now() - interval '30 days', d.source || ' ' || d.entered_at);
  SELECT * INTO d FROM private.derive_stage_entered_at(ARRAY[c_clamp]);
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('backfill: a snapshot day never goes before created_at',
      d.source = 'snapshot' AND d.entered_at = now(), d.source || ' ' || d.entered_at);
  INSERT INTO stage_checks (rule, passed, detail) VALUES
    ('every client has stage_entered_at (NOT NULL after backfill)',
      NOT EXISTS (SELECT 1 FROM public.clients WHERE stage_entered_at IS NULL), '');
END;
$$;

SELECT seq, passed, rule, detail FROM stage_checks ORDER BY seq;

ROLLBACK;
