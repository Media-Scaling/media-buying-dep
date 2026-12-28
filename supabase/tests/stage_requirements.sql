-- Checks for migration 0014: stage requirements and auto-advance (backlog C6, C16).
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users, requirements and clients created inside the transaction, and the
-- requirement list reset to the 9 seeds (see Fixture below); no real row is modified once the
-- transaction rolls back (a requirement added here reaches every real client only inside the
-- transaction).
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE req_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON req_checks TO authenticated;
GRANT USAGE ON SEQUENCE req_checks_seq_seq TO authenticated;

-- Fixture: put the stage requirements back to the 9 seeded in migration 0014, inside this
-- transaction only (rolled back at the end). Admins add, rename and archive requirements in
-- Settings, so the checks below must not depend on the live list. Every active requirement
-- is archived, then the 9 legacy rows get their seeded name, order and active state again.
-- Restoring a legacy row fills in any missing client rows (trg_90_spread_stage_requirement).
-- Since 0027: drop every close model tag too, so every requirement applies to every client.
DELETE FROM public.stage_requirement_close_models;
UPDATE public.stage_requirements SET archived_at = now() WHERE archived_at IS NULL;
UPDATE public.stage_requirements r SET name = s.name, sort_order = s.ord, archived_at = NULL
FROM (VALUES
  ('ad_account', 'Ad account', 10), ('iclosed', 'iClosed', 20),
  ('intro_deck', 'Intro deck', 10), ('landing_ty_page', 'Landing + TY page', 20),
  ('vsl_script', 'VSL script', 30), ('emails', 'Emails', 40),
  ('vsl_recorded', 'VSL recorded', 10), ('ty_video', 'TY video', 20), ('ad_creatives', 'Ad creatives', 30)
) AS s(asset, name, ord)
WHERE r.legacy_asset = s.asset::public.client_asset;

DO $$
DECLARE
  m_id uuid := gen_random_uuid();   -- admin (Settings lists are admin-only since 0021)
  v_id uuid := gen_random_uuid();   -- viewer
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  active_count bigint;
  client_count bigint;
  r_new uuid;
  r_second uuid;
  r_scale uuid;
  c_build uuid;
  c_empty uuid;
  c_paused uuid;
  c_scale uuid;
  c_multi uuid;
  c_new uuid;
  n bigint;
  detail text;
  ok boolean;
  ph public.client_phase;
  ev public.activity_events%ROWTYPE;
  o public.client_overview%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.requirements.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (m_id, 'manager'), (v_id, 'viewer')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id = m_id;

  -- -------------------------------------------------------------------------
  -- Seeds and backfill
  -- -------------------------------------------------------------------------
  -- The live list changes in Settings, so this checks the fixture above: exactly the 9
  -- seeded requirements are active, with the agreed legacy mapping and order.
  SELECT string_agg(stage || ': ' || names, ' | ' ORDER BY stage) INTO detail FROM (
    SELECT stage, string_agg(name || '=' || coalesce(legacy_asset::text, 'none'), ', ' ORDER BY sort_order) AS names
    FROM public.stage_requirements WHERE archived_at IS NULL GROUP BY stage
  ) s;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('fixture: only the 9 seeded requirements active, agreed mapping and order', detail =
      'Onboarding: Ad account=ad_account, iClosed=iclosed | '
      'Build: Intro deck=intro_deck, Landing + TY page=landing_ty_page, VSL script=vsl_script, Emails=emails | '
      'Editing: VSL recorded=vsl_recorded, TY video=ty_video, Ad creatives=ad_creatives', detail);

  SELECT count(*) INTO active_count FROM public.stage_requirements WHERE archived_at IS NULL;
  SELECT count(*) INTO client_count FROM public.clients;
  SELECT count(*) INTO n FROM public.client_requirements cr
  JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('every client has one row per active requirement', n = active_count * client_count,
      format('%s rows, %s x %s', n, active_count, client_count)),
    ('backfill parity: every client_assets row has its requirement row', NOT EXISTS (
      SELECT 1 FROM public.client_assets a
      JOIN public.stage_requirements r ON r.legacy_asset = a.asset
      LEFT JOIN public.client_requirements cr ON cr.client_id = a.client_id AND cr.requirement_id = r.id
      WHERE cr.id IS NULL), ''),
    ('overview counts match client_requirements (active only)', NOT EXISTS (
      SELECT 1 FROM public.client_overview ov
      WHERE ov.assets_total <> (SELECT count(*) FROM public.client_requirements cr
          JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
          WHERE cr.client_id = ov.client_id)
         OR ov.assets_done <> (SELECT count(*) FROM public.client_requirements cr
          JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
          WHERE cr.client_id = ov.client_id AND cr.status = 'Approved')), '');

  -- -------------------------------------------------------------------------
  -- Viewer: reads, cannot write
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO n FROM public.stage_requirements;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer reads stage_requirements', n >= 9, n::text);
  BEGIN
    INSERT INTO public.stage_requirements (stage, name) VALUES ('Build', 'ZZ viewer requirement');
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer INSERT stage_requirements blocked', false, 'inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer INSERT stage_requirements blocked', true, '');
  END;
  UPDATE public.stage_requirements SET name = name || ' x' WHERE true;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer rename touches 0 rows', n = 0, n::text);
  UPDATE public.stage_requirements SET archived_at = now() WHERE true;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer archive touches 0 rows', n = 0, n::text);
  BEGIN
    DELETE FROM public.stage_requirements WHERE true;
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer DELETE stage_requirements blocked', false, 'deleted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer DELETE stage_requirements blocked', true, '');
  END;
  BEGIN
    PERFORM * FROM public.import_stage_requirements('Build', ARRAY['ZZ viewer']);
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer import_stage_requirements blocked', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer import_stage_requirements blocked', true, '');
  END;
  BEGIN
    PERFORM public.reorder_stage_requirements('Build', ARRAY[]::uuid[]);
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer reorder_stage_requirements blocked', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer reorder_stage_requirements blocked', true, '');
  END;
  SELECT count(*) INTO n FROM public.client_requirements;
  UPDATE public.client_requirements SET status = 'Approved' WHERE true;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('viewer UPDATE client_requirements touches 0 rows', n = 0, n::text);
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Manager: auto-advance (run before adding test requirements, so Approval is empty)
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.clients (name, business, phase, status_id, close_model_id) VALUES
    ('ZZ req build', 'ZZ', 'Build', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_build;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id) VALUES
    ('ZZ req empty', 'ZZ', 'Approval', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_empty;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id) VALUES
    ('ZZ req paused', 'ZZ', 'Paused', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_paused;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id) VALUES
    ('ZZ req scale', 'ZZ', 'Scale', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_scale;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id) VALUES
    ('ZZ req multi', 'ZZ', 'Onboarding', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_multi;

  SELECT count(*) INTO n FROM public.client_requirements WHERE client_id = c_build;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('new client gets every active requirement', n = active_count, format('%s of %s', n, active_count));

  SELECT * INTO o FROM public.client_overview WHERE client_id = c_build;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('Build client: stage requirements 0/4, assets 0/9',
      o.stage_requirements_done = 0 AND o.stage_requirements_total = 4 AND o.assets_total = 9,
      format('%s/%s, %s/%s', o.stage_requirements_done, o.stage_requirements_total, o.assets_done, o.assets_total));

  -- Three of four Build requirements, one at a time: no move.
  UPDATE public.client_requirements cr SET status = 'Approved'
  FROM public.stage_requirements r
  WHERE r.id = cr.requirement_id AND cr.client_id = c_build AND r.legacy_asset IN ('intro_deck', 'landing_ty_page', 'vsl_script');
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_build;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('3 of 4 Build approved: stays in Build, 3/4', o.phase = 'Build' AND o.stage_requirements_done = 3
      AND o.stage_requirements_total = 4, format('%s %s/%s', o.phase, o.stage_requirements_done, o.stage_requirements_total));

  UPDATE public.client_requirements cr SET status = 'Approved', link = 'https://example.com/emails'
  FROM public.stage_requirements r
  WHERE r.id = cr.requirement_id AND cr.client_id = c_build AND r.legacy_asset = 'emails';
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_build;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('last Build requirement Approved: Build -> Approval', o.phase = 'Approval', o.phase::text),
    ('Approval has no requirements: 0/0', o.stage_requirements_total = 0 AND o.stage_requirements_done = 0,
      format('%s/%s', o.stage_requirements_done, o.stage_requirements_total)),
    ('requirement change touches last_update', o.last_update = now(), o.last_update::text);

  SELECT * INTO ev FROM public.activity_events
  WHERE client_id = c_build AND event_type = 'client.updated' AND payload->'changes' ? 'phase'
  ORDER BY created_at DESC LIMIT 1;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('auto move logged as client.updated phase Build -> Approval, automatic',
      ev.payload #>> '{changes,phase,from}' = 'Build' AND ev.payload #>> '{changes,phase,to}' = 'Approval'
        AND (ev.payload->>'automatic')::boolean AND ev.payload #>> '{trigger,stage}' = 'Build'
        AND ev.payload #>> '{trigger,requirement}' IS NOT NULL AND ev.actor_id = m_id,
      ev.payload::text);
  SELECT * INTO ev FROM public.activity_events
  WHERE client_id = c_build AND event_type = 'requirement.updated' AND payload->>'requirement' = 'Emails'
  ORDER BY created_at DESC LIMIT 1;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('requirement.updated event with name and changes',
      ev.subject_type = 'client_requirement' AND ev.payload->>'stage' = 'Build'
        AND ev.payload #>> '{changes,status,to}' = 'Approved'
        AND ev.payload #>> '{changes,link,to}' = 'https://example.com/emails' AND ev.actor_id = m_id,
      coalesce(ev.payload::text, 'none')),
    ('daily snapshot records the new phase', EXISTS (
      SELECT 1 FROM public.client_daily_snapshots s
      WHERE s.client_id = c_build AND s.day = private.business_today() AND s.phase = 'Approval'), '');

  -- A manual phase change still works and is not marked automatic.
  UPDATE public.clients SET phase = 'Build' WHERE id = c_build;
  SELECT * INTO ev FROM public.activity_events
  WHERE client_id = c_build AND event_type = 'client.updated' AND payload #>> '{changes,phase,to}' = 'Build'
  ORDER BY created_at DESC LIMIT 1;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('manual phase change: not automatic', ev.id IS NOT NULL AND NOT (ev.payload ? 'automatic'), coalesce(ev.payload::text, 'none'));

  -- Empty stage (Approval): approving anything never moves the client.
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_empty;
  SELECT phase INTO ph FROM public.clients WHERE id = c_empty;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('empty stage never auto-advances', ph = 'Approval', ph::text);

  -- Paused: never advances.
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_paused;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_paused;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('Paused never auto-advances; 0/0', o.phase = 'Paused' AND o.stage_requirements_total = 0, o.phase::text);

  -- One statement approving Onboarding and Build at once: one step only.
  UPDATE public.client_requirements cr SET status = 'Approved'
  FROM public.stage_requirements r
  WHERE r.id = cr.requirement_id AND cr.client_id = c_multi AND r.stage IN ('Onboarding', 'Build');
  SELECT phase INTO ph FROM public.clients WHERE id = c_multi;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('one statement moves one stage only', ph = 'Build', ph::text);

  -- -------------------------------------------------------------------------
  -- Manager: add, rename, import, reorder, archive
  -- -------------------------------------------------------------------------
  INSERT INTO public.stage_requirements (stage, name, sort_order) VALUES ('Approval', '  ZZ   Client   sign-off ', 900)
  RETURNING id INTO r_new;
  SELECT count(*) INTO n FROM public.client_requirements WHERE requirement_id = r_new AND status = 'Not started';
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('admin adds a requirement (name normalized)',
      (SELECT name FROM public.stage_requirements WHERE id = r_new) = 'ZZ Client sign-off',
      (SELECT name FROM public.stage_requirements WHERE id = r_new)),
    ('new requirement reaches every client, Not started', n = (SELECT count(*) FROM public.clients),
      format('%s of %s', n, (SELECT count(*) FROM public.clients)));
  SELECT phase INTO ph FROM public.clients WHERE id = c_build;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('adding a requirement moves nobody', ph = 'Build'
      AND (SELECT phase FROM public.clients WHERE id = c_empty) = 'Approval', ph::text);

  BEGIN
    INSERT INTO public.stage_requirements (stage, name) VALUES ('Approval', 'zz client SIGN-OFF');
    INSERT INTO req_checks (rule, passed, detail) VALUES ('duplicate active name in a stage rejected', false, 'inserted');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO req_checks (rule, passed, detail) VALUES ('duplicate active name in a stage rejected', true, '');
  END;
  BEGIN
    INSERT INTO public.stage_requirements (stage, name) VALUES ('Paused', 'ZZ paused requirement');
    INSERT INTO req_checks (rule, passed, detail) VALUES ('Paused requirement rejected', false, 'inserted');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO req_checks (rule, passed, detail) VALUES ('Paused requirement rejected', true, '');
  END;

  UPDATE public.stage_requirements SET name = 'ZZ Client approval' WHERE id = r_new;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('admin renames', (SELECT name FROM public.stage_requirements WHERE id = r_new) = 'ZZ Client approval', '');

  SELECT string_agg(i.outcome, ',' ORDER BY i.name) INTO detail
  FROM public.import_stage_requirements('Approval', ARRAY['zz client approval', 'ZZ Second check', '']) i;
  SELECT id INTO r_second FROM public.stage_requirements WHERE stage = 'Approval' AND name = 'ZZ Second check';
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('import: existing + created', detail = 'existing,created', detail);

  PERFORM public.reorder_stage_requirements('Approval', ARRAY[r_second, r_new]);
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('admin reorders within the stage',
      (SELECT sort_order FROM public.stage_requirements WHERE id = r_second) = 10
        AND (SELECT sort_order FROM public.stage_requirements WHERE id = r_new) = 20, '');

  -- c_empty is in Approval, now with 2 requirements (both Not started).
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_empty;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('Approval client: 0/2, assets 9/11', o.stage_requirements_total = 2 AND o.stage_requirements_done = 0
      AND o.assets_total = 11 AND o.assets_done = 9,
      format('%s/%s, %s/%s', o.stage_requirements_done, o.stage_requirements_total, o.assets_done, o.assets_total));

  -- Archive one: excluded from counts and does not move the client retroactively.
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_empty AND requirement_id = r_second;
  SELECT phase INTO ph FROM public.clients WHERE id = c_empty;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('1 of 2 Approval approved: stays', ph = 'Approval', ph::text);
  UPDATE public.stage_requirements SET archived_at = now() WHERE id = r_new;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_empty;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('archived requirement excluded from counts', o.stage_requirements_total = 1 AND o.stage_requirements_done = 1
      AND o.assets_total = 10, format('%s/%s, total %s', o.stage_requirements_done, o.stage_requirements_total, o.assets_total)),
    ('archiving never advances retroactively', o.phase = 'Approval', o.phase::text),
    ('archived requirement keeps client rows', (SELECT count(*) FROM public.client_requirements WHERE requirement_id = r_new) > 0, '');

  -- Restore through import: rows come back for clients created meanwhile.
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id) VALUES
    ('ZZ req new', 'ZZ', 'Onboarding', active_status, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c_new;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('client created while archived has no row for it',
      NOT EXISTS (SELECT 1 FROM public.client_requirements WHERE client_id = c_new AND requirement_id = r_new), '');
  SELECT string_agg(i.outcome, ',') INTO detail FROM public.import_stage_requirements('Approval', ARRAY['ZZ client approval']) i;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('import restores an archived match', detail = 'restored', detail),
    ('restore fills the missing client rows',
      EXISTS (SELECT 1 FROM public.client_requirements WHERE client_id = c_new AND requirement_id = r_new), '');

  -- Scale: never advances, even with a Scale requirement approved.
  INSERT INTO public.stage_requirements (stage, name) VALUES ('Scale', 'ZZ scale check') RETURNING id INTO r_scale;
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_scale AND requirement_id = r_scale;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_scale;
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('Scale never auto-advances; 1/1', o.phase = 'Scale' AND o.stage_requirements_done = 1 AND o.stage_requirements_total = 1,
      format('%s %s/%s', o.phase, o.stage_requirements_done, o.stage_requirements_total));

  -- vsl_recorded follows the legacy requirement and goes false when archived.
  UPDATE public.client_requirements cr SET status = 'Approved'
  FROM public.stage_requirements r
  WHERE r.id = cr.requirement_id AND cr.client_id = c_scale AND r.legacy_asset = 'vsl_recorded';
  SELECT vsl_recorded INTO ok FROM public.client_overview WHERE client_id = c_scale;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('vsl_recorded from the VSL recorded requirement', ok, '');
  UPDATE public.stage_requirements SET archived_at = now() WHERE legacy_asset = 'vsl_recorded';
  SELECT vsl_recorded INTO ok FROM public.client_overview WHERE client_id = c_scale;
  INSERT INTO req_checks (rule, passed, detail) VALUES ('vsl_recorded false once archived', NOT ok, '');
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Transitional mirror: the published app writes client_assets
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.activity_events WHERE client_id = c_multi;
  UPDATE public.client_assets SET status = 'Sent', notes = 'ZZ mirrored' WHERE client_id = c_multi AND asset = 'ty_video';
  INSERT INTO req_checks (rule, passed, detail) VALUES
    ('client_assets change mirrored to the requirement', EXISTS (
      SELECT 1 FROM public.client_requirements cr JOIN public.stage_requirements r ON r.id = cr.requirement_id
      WHERE cr.client_id = c_multi AND r.legacy_asset = 'ty_video' AND cr.status = 'Sent' AND cr.notes = 'ZZ mirrored'), ''),
    ('mirror logs one event only (asset.updated)',
      (SELECT count(*) FROM public.activity_events WHERE client_id = c_multi) = n + 1,
      ((SELECT count(*) FROM public.activity_events WHERE client_id = c_multi) - n)::text);
  RESET ROLE;
END;
$$;

SELECT seq, passed, rule, detail FROM req_checks ORDER BY seq;

ROLLBACK;
