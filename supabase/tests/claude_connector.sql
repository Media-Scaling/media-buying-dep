-- Checks for migration 0023 and the Claude connector (release "Claude connector for CPs").
-- Simulates connector requests: the caller's JWT claims carry an OAuth client_id, as
-- Supabase OAuth access tokens do. Runs against the live database in a transaction that
-- always rolls back; fixtures are throwaway users and clients, no real row is modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false. The tool handlers themselves are tested end to end by
-- supabase/functions/mcp/tools.test.ts.

BEGIN;

CREATE TEMP TABLE connector_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON connector_checks TO authenticated;
GRANT USAGE ON SEQUENCE connector_checks_seq_seq TO authenticated;

DO $$
DECLARE
  cp1 uuid := gen_random_uuid();
  cp2 uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  oauth_client text := 'zz-test-oauth-client';
  onboarding_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Onboarding' AND is_default);
  paused_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Paused' AND is_default);
  k_cp1 uuid; k_cp2 uuid; k_web uuid;
  n bigint;
  ev jsonb;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'zz.connector.' || u.tag || '@mediascaling.com', json_build_object('full_name', 'ZZ connector ' || u.tag)::jsonb, now(), now()
  FROM (VALUES (cp1, 'cp1'), (cp2, 'cp2'), (mb, 'mb')) AS u(id, tag);
  UPDATE public.profiles SET role = 'client_partner' WHERE id IN (cp1, cp2);
  UPDATE public.profiles SET role = 'media_buyer' WHERE id = mb;

  -- Another CP's client, created through the web app (no client_id claim).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cp2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, offer, close_model_id) VALUES ('ZZ connector web', 'ZZ', 'OSS', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_cp2;
  SELECT payload INTO ev FROM public.activity_events WHERE client_id = k_cp2 AND event_type = 'client.created';
  INSERT INTO connector_checks (rule, passed, detail) VALUES
    ('web app event has no source key', ev IS NOT NULL AND NOT (ev ? 'source'), ev::text);
  RESET ROLE;

  -- Connector request as cp1.
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', cp1, 'role', 'authenticated', 'client_id', oauth_client)::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, offer, phase, assigned_am_id, close_model_id)
  VALUES ('ZZ connector new', 'ZZ', 'VSS', 'Onboarding', NULL, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_cp1;
  SELECT payload INTO ev FROM public.activity_events WHERE client_id = k_cp1 AND event_type = 'client.created';
  INSERT INTO connector_checks (rule, passed, detail) VALUES
    ('connector create: client.created tagged source = claude_connector with the OAuth client',
      ev->>'source' = 'claude_connector' AND ev->>'oauth_client_id' = oauth_client, ev::text),
    ('connector create: caller is Client Partner, no Media Buyer, Onboarding, default status',
      (SELECT client_partner_user_id = cp1 AND assigned_am_id IS NULL AND phase = 'Onboarding'
         AND status_id = onboarding_status FROM public.clients WHERE id = k_cp1), k_cp1::text);

  UPDATE public.clients SET business = 'ZZ connector edit', status_id = paused_status WHERE id = k_cp1;
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT payload INTO ev FROM public.activity_events
  WHERE client_id = k_cp1 AND event_type = 'client.updated' ORDER BY created_at DESC LIMIT 1;
  INSERT INTO connector_checks (rule, passed, detail) VALUES
    ('connector update: CP changes details and status of own client, event tagged',
      n = 1 AND ev->>'source' = 'claude_connector' AND ev->'changes' ? 'status_id' AND ev->'changes' ? 'business',
      ev::text);

  UPDATE public.clients SET business = 'ZZ hacked' WHERE id = k_cp2; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO connector_checks (rule, passed, detail) VALUES
    ('connector: another CP''s client is not visible or writable',
      n = 0 AND NOT EXISTS (SELECT 1 FROM public.client_overview WHERE client_id = k_cp2), n::text);

  BEGIN
    UPDATE public.clients SET phase = 'Build' WHERE id = k_cp1;
    INSERT INTO connector_checks (rule, passed, detail) VALUES ('connector: CP cannot change the stage', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO connector_checks (rule, passed, detail) VALUES ('connector: CP cannot change the stage (42501)', SQLSTATE = '42501', SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET assigned_am_id = mb WHERE id = k_cp1;
    INSERT INTO connector_checks (rule, passed, detail) VALUES ('connector: CP cannot set the Media Buyer', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO connector_checks (rule, passed, detail) VALUES ('connector: CP cannot set the Media Buyer (42501)', SQLSTATE = '42501', SQLERRM);
  END;
  BEGIN
    UPDATE public.clients SET client_partner_user_id = cp2 WHERE id = k_cp1;
    INSERT INTO connector_checks (rule, passed, detail) VALUES ('connector: CP cannot hand the client to another CP', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO connector_checks (rule, passed, detail) VALUES ('connector: CP cannot hand the client to another CP (42501)', SQLSTATE = '42501', SQLERRM);
  END;
  RESET ROLE;

  -- Web request after the connector one: no tag.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cp1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO public.clients (name, business, offer, close_model_id) VALUES ('ZZ connector web 2', 'ZZ', 'ISS', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k_web;
  SELECT payload INTO ev FROM public.activity_events WHERE client_id = k_web AND event_type = 'client.created';
  INSERT INTO connector_checks (rule, passed, detail) VALUES
    ('web app event of the same user is not tagged', NOT (ev ? 'source'), ev::text);
  RESET ROLE;

  -- An explicit source written by a function is kept.
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', cp1, 'role', 'authenticated', 'client_id', oauth_client)::text, true);
  INSERT INTO public.activity_events (event_type, actor_id, client_id, subject_type, subject_id, payload)
  VALUES ('client.updated', cp1, k_web, 'client', k_web, '{"source":"import"}') RETURNING payload INTO ev;
  INSERT INTO connector_checks (rule, passed, detail) VALUES
    ('an explicit payload source is not overwritten', ev->>'source' = 'import' AND NOT (ev ? 'oauth_client_id'), ev::text);
END;
$$;

SELECT seq, passed, rule, detail FROM connector_checks ORDER BY seq;

ROLLBACK;
