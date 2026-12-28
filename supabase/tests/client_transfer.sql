-- Checks for migration 0011: own-profile editing (F8) and client transfer / split offboarding (F9).
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users and clients created inside the transaction; no real row is modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE transfer_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON transfer_checks TO authenticated;
GRANT USAGE ON SEQUENCE transfer_checks_seq_seq TO authenticated;

DO $$
DECLARE
  a_id uuid := gen_random_uuid();   -- admin
  m_id uuid := gen_random_uuid();   -- second admin (actor; Team & access is admin-only since 0021)
  cp1 uuid := gen_random_uuid();    -- media_buyer, offboarded below
  cp2 uuid := gen_random_uuid();    -- media_buyer
  t_id uuid := gen_random_uuid();   -- client_partner (cannot run a client's ads; was tech)
  v_id uuid := gen_random_uuid();   -- viewer
  x_id uuid := gen_random_uuid();   -- inactive media_buyer
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  k1 uuid; k2 uuid; k3 uuid; k4 uuid;
  n bigint;
  moved integer;
  state text;
  msg text;
  p public.profiles%ROWTYPE;
  ev public.activity_events%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.transfer.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (a_id, 'admin'), (m_id, 'manager'), (cp1, 'cp1'), (cp2, 'cp2'), (t_id, 'tech'),
               (v_id, 'viewer'), (x_id, 'inactive')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id = a_id;
  UPDATE public.profiles SET role = 'admin' WHERE id = m_id;
  UPDATE public.profiles SET role = 'media_buyer' WHERE id IN (cp1, cp2, x_id);
  UPDATE public.profiles SET role = 'client_partner' WHERE id = t_id;
  UPDATE public.profiles SET is_active = false, deactivated_at = now() WHERE id = x_id;

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ transfer 1', 'Transfer', 'Build', active_status, cp1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k1;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ transfer 2', 'Transfer', 'Build', active_status, cp1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k2;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ transfer 3', 'Transfer', 'Build', active_status, cp1, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k3;
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ transfer 4', 'Transfer', 'Build', active_status, cp2, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k4;

  -- -------------------------------------------------------------------------
  -- F8: a viewer edits its own profile
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.profiles
  SET full_name = '  ZZ   Viewer  ', job_title = ' Media  Buyer ', phone = ' +1 (555) 010-0199 ',
      avatar_url = 'https://example.supabase.co/storage/v1/object/public/avatars/' || v_id || '/a.png'
  WHERE id = v_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT * INTO p FROM public.profiles WHERE id = v_id;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES
    ('viewer updates own profile fields', n = 1, n::text),
    ('profile fields are trimmed', p.full_name = 'ZZ Viewer' AND p.job_title = 'Media Buyer'
      AND p.phone = '+1 (555) 010-0199', format('%s | %s | %s', p.full_name, p.job_title, p.phone));

  UPDATE public.profiles SET job_title = '   ', phone = '' WHERE id = v_id;
  SELECT * INTO p FROM public.profiles WHERE id = v_id;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES
    ('blank job title / phone become NULL', p.job_title IS NULL AND p.phone IS NULL, '');

  UPDATE public.profiles SET job_title = 'Hacked' WHERE id = cp2;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES ('cannot edit another profile', n = 0, n::text);

  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('cannot change own role', false, 'updated');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('cannot change own role', true, SQLERRM);
  END;

  BEGIN
    UPDATE public.profiles SET phone = 'call me' WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('invalid phone rejected', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('invalid phone rejected', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    UPDATE public.profiles SET phone = repeat('1', 33) WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('phone over 32 rejected', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('phone over 32 rejected', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    UPDATE public.profiles SET full_name = '   ' WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('blank name rejected', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('blank name rejected', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    UPDATE public.profiles SET full_name = NULL WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('clearing name rejected', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('clearing name rejected', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    UPDATE public.profiles SET job_title = repeat('x', 81) WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('job title over 80 rejected', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('job title over 80 rejected', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    UPDATE public.profiles SET avatar_url = 'http://example.com/a.png' WHERE id = v_id;
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('non-https avatar rejected', false, 'updated');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('non-https avatar rejected', SQLSTATE = '23514', SQLERRM);
  END;

  -- Avatars bucket: own folder only.
  BEGIN
    INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('avatars', v_id || '/avatar.png', v_id::text);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('upload to own avatar folder', true, '');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('upload to own avatar folder', false, SQLSTATE || ' ' || SQLERRM);
  END;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('avatars', cp2 || '/avatar.png', v_id::text);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('upload to another folder blocked', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('upload to another folder blocked', SQLSTATE = '42501', SQLERRM);
  END;
  SELECT count(*) INTO n FROM storage.objects WHERE bucket_id = 'avatars' AND name = v_id || '/avatar.png';
  INSERT INTO transfer_checks (rule, passed, detail) VALUES ('reads own avatar object', n = 1, n::text);
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', cp2, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE v_id || '/%';
  RESET ROLE;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES ('cannot list another user''s avatar folder', n = 0, n::text);

  -- Inactive users change nothing.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', x_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.profiles SET job_title = 'Gone' WHERE id = x_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES ('inactive user cannot edit own profile', n = 0, n::text);
  BEGIN
    INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('avatars', x_id || '/avatar.png', x_id::text);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('inactive user cannot upload', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('inactive user cannot upload', SQLSTATE = '42501', SQLERRM);
  END;
  RESET ROLE;

  INSERT INTO transfer_checks (rule, passed, detail)
  SELECT 'avatars bucket: public, 2 MB, png/jpeg/webp',
    b.public AND b.file_size_limit = 2097152
      AND b.allowed_mime_types @> ARRAY['image/png', 'image/jpeg', 'image/webp']
      AND cardinality(b.allowed_mime_types) = 3,
    row_to_json(b)::text
  FROM storage.buckets b WHERE b.id = 'avatars';

  -- -------------------------------------------------------------------------
  -- F9: transfer_clients
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', cp1, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k1, 'to_profile_id', cp2)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('media buyer cannot transfer', false, 'moved');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('media buyer cannot transfer', SQLSTATE = '42501', SQLERRM);
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k1, 'to_profile_id', cp2)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('viewer cannot transfer', false, 'moved');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('viewer cannot transfer', SQLSTATE = '42501', SQLERRM);
  END;
  BEGIN
    PERFORM private.apply_client_assignments(jsonb_build_array(jsonb_build_object('client_id', k1, 'to_profile_id', cp2)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('private helper not callable by API roles', false, 'moved');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('private helper not callable by API roles', SQLSTATE = '42501', SQLERRM);
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    PERFORM public.transfer_clients('[]'::jsonb);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('empty transfer rejected', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('empty transfer rejected', SQLSTATE = '22023', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients('{"client_id": "x"}'::jsonb);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('non-array rejected', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('non-array rejected', SQLSTATE = '22023', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', 'nope', 'to_profile_id', cp2)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('invalid client id rejected', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('invalid client id rejected', SQLSTATE = '22023', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', gen_random_uuid(), 'to_profile_id', cp2)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('unknown client rejected', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('unknown client rejected', SQLSTATE = 'P0002', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(
      jsonb_build_object('client_id', k1, 'to_profile_id', cp2),
      jsonb_build_object('client_id', upper(k1::text), 'to_profile_id', m_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('duplicate client rejected', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('duplicate client rejected', SQLSTATE = '22023', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k1, 'to_profile_id', v_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('viewer cannot receive clients', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('viewer cannot receive clients', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k1, 'to_profile_id', t_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('client_partner cannot receive clients', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('client_partner cannot receive clients', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(jsonb_build_object('client_id', k1, 'to_profile_id', x_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('inactive user cannot receive clients', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('inactive user cannot receive clients', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.transfer_clients(jsonb_build_array(
      jsonb_build_object('client_id', k1, 'to_profile_id', cp2),
      jsonb_build_object('client_id', k2, 'to_profile_id', v_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('transfer is all or nothing', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail)
    VALUES ('transfer is all or nothing',
      SQLSTATE = '23514' AND (SELECT assigned_am_id FROM public.clients WHERE id = k1) = cp1, SQLERRM);
  END;

  moved := public.transfer_clients(jsonb_build_array(
    jsonb_build_object('client_id', k1, 'to_profile_id', cp2),
    jsonb_build_object('client_id', k4, 'to_profile_id', cp2)));
  RESET ROLE;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES
    ('transfer counts only changed owners', moved = 1, moved::text),
    ('transferred client has new owner', (SELECT assigned_am_id FROM public.clients WHERE id = k1) = cp2, ''),
    ('one client.reassigned event per moved client, by the actor',
      (SELECT count(*) FROM public.activity_events
       WHERE client_id = k1 AND event_type = 'client.reassigned' AND actor_id = m_id
         AND payload->>'previous_assigned_am_id' = cp1::text AND payload->>'assigned_am_id' = cp2::text) = 1, ''),
    ('no duplicate client.updated event for the move',
      (SELECT count(*) FROM public.activity_events WHERE client_id = k1 AND event_type = 'client.updated') = 0, ''),
    ('unchanged client not logged',
      (SELECT count(*) FROM public.activity_events WHERE client_id = k4 AND event_type = 'client.reassigned') = 0, '');

  -- -------------------------------------------------------------------------
  -- F9: offboard_team_member with a split portfolio (cp1 now owns k2, k3)
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.offboard_team_member(cp1, v_id);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: viewer cannot receive portfolio', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: viewer cannot receive portfolio', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.offboard_team_member(cp1);
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: portfolio needs an owner', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: portfolio needs an owner', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.offboard_team_member(cp1, NULL,
      jsonb_build_array(jsonb_build_object('client_id', k2, 'to_profile_id', cp2)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: every client must be covered', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: every client must be covered', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.offboard_team_member(cp1, cp2,
      jsonb_build_array(jsonb_build_object('client_id', k4, 'to_profile_id', m_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: only the person''s clients', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: only the person''s clients', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.offboard_team_member(cp1, cp2,
      jsonb_build_array(jsonb_build_object('client_id', k2, 'to_profile_id', cp1)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: cannot assign back to the person leaving', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: cannot assign back to the person leaving', SQLSTATE = '23514', SQLERRM);
  END;
  BEGIN
    PERFORM public.offboard_team_member(cp1, cp2,
      jsonb_build_array(jsonb_build_object('client_id', k2, 'to_profile_id', t_id)));
    INSERT INTO transfer_checks (rule, passed, detail) VALUES ('offboard: split rejects client_partner owner, nothing changes', false, 'ok');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO transfer_checks (rule, passed, detail)
    VALUES ('offboard: split rejects client_partner owner, nothing changes',
      SQLSTATE = '23514' AND (SELECT is_active FROM public.profiles WHERE id = cp1)
        AND (SELECT count(*) FROM public.clients WHERE assigned_am_id = cp1) = 2, SQLERRM);
  END;

  moved := public.offboard_team_member(cp1, cp2,
    jsonb_build_array(jsonb_build_object('client_id', k2, 'to_profile_id', m_id)));
  RESET ROLE;
  SELECT * INTO ev FROM public.activity_events
  WHERE event_type = 'user.offboarded' AND subject_id = cp1 ORDER BY created_at DESC LIMIT 1;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES
    ('offboard split: returns moved count', moved = 2, moved::text),
    ('offboard split: listed client to its owner, rest to default',
      (SELECT assigned_am_id FROM public.clients WHERE id = k2) = m_id
        AND (SELECT assigned_am_id FROM public.clients WHERE id = k3) = cp2, ''),
    ('offboard split: person deactivated with zero clients',
      NOT (SELECT is_active FROM public.profiles WHERE id = cp1)
        AND NOT EXISTS (SELECT 1 FROM public.clients WHERE assigned_am_id = cp1), ''),
    ('offboard split: event payload has assignments by owner',
      (ev.payload->>'moved_clients')::int = 2 AND jsonb_array_length(ev.payload->'assignments') = 2
        AND ev.payload->'assignments' @> jsonb_build_array(jsonb_build_object('to_profile_id', m_id::text, 'clients', 1,
          'client_ids', jsonb_build_array(k2::text))), ev.payload::text);

  -- Old two-argument call still works (default owner for everything).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  moved := public.offboard_team_member(target_user_id => cp2, reassign_to_id => m_id);
  -- Nothing to move: no recipient needed.
  n := public.offboard_team_member(t_id);
  RESET ROLE;
  INSERT INTO transfer_checks (rule, passed, detail) VALUES
    ('offboard default owner: whole portfolio moves', moved = 3
      AND NOT EXISTS (SELECT 1 FROM public.clients WHERE assigned_am_id = cp2), moved::text),
    ('offboard without clients needs no recipient', n = 0
      AND NOT (SELECT is_active FROM public.profiles WHERE id = t_id), n::text);
END;
$$;

SELECT seq, passed, rule, detail FROM transfer_checks ORDER BY seq;

ROLLBACK;
