-- Checks for migration 0027: requirements by close model (release v1.5.0).
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users, close models and clients created inside the transaction, and the
-- requirement list reset to the 9 seeds of 0014 with no close model tags; no real row is
-- modified once the transaction rolls back.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE cm_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON cm_checks TO authenticated;
GRANT USAGE ON SEQUENCE cm_checks_seq_seq TO authenticated;

-- Fixture: the 9 requirements seeded in 0014 (same as stage_requirements.sql), no tags.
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
  a_id uuid := gen_random_uuid();   -- admin (Settings is admin-only since 0021)
  g_id uuid := gen_random_uuid();   -- manager (not admin)
  v_id uuid := gen_random_uuid();   -- viewer
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  r_ad uuid := (SELECT id FROM public.stage_requirements WHERE legacy_asset = 'ad_account');
  r_ic uuid := (SELECT id FROM public.stage_requirements WHERE legacy_asset = 'iclosed');
  r_deck uuid := (SELECT id FROM public.stage_requirements WHERE legacy_asset = 'intro_deck');
  r_arch uuid;
  cm_lead uuid;
  cm_ecom uuid;
  cm_new uuid;
  cm_old uuid;
  c_lead uuid;
  c_ecom uuid;
  c_hidden uuid;
  c_switch uuid;
  c_none uuid;
  c_zero uuid;
  n bigint;
  added integer;
  state text;
  detail text;
  ph public.client_phase;
  o public.client_overview%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.cmreq.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (a_id, 'admin'), (g_id, 'manager'), (v_id, 'viewer')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id = a_id;
  UPDATE public.profiles SET role = 'manager' WHERE id = g_id;

  INSERT INTO public.close_models (name, sort_order) VALUES ('ZZ Lead', 901) RETURNING id INTO cm_lead;
  INSERT INTO public.close_models (name, sort_order) VALUES ('ZZ Ecom', 902) RETURNING id INTO cm_ecom;
  INSERT INTO public.close_models (name, sort_order) VALUES ('ZZ New', 903) RETURNING id INTO cm_new;
  INSERT INTO public.close_models (name, sort_order) VALUES ('ZZ Old', 904) RETURNING id INTO cm_old;
  INSERT INTO public.stage_requirements (stage, name, sort_order) VALUES ('Build', 'ZZ archived req', 900)
  RETURNING id INTO r_arch;

  -- -------------------------------------------------------------------------
  -- Schema: realtime, grants, no direct writes
  -- -------------------------------------------------------------------------
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('tag table is in supabase_realtime', EXISTS (
      SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public' AND tablename = 'stage_requirement_close_models'), ''),
    ('views are security_invoker', (
      SELECT bool_and('security_invoker=true' = ANY (c.reloptions)) FROM pg_class c
      WHERE c.oid IN ('public.client_requirements_scoped'::regclass, 'public.close_model_checklists'::regclass)), ''),
    ('fixture: no tags, so every requirement applies to every client', NOT EXISTS (
      SELECT 1 FROM public.client_requirements_scoped WHERE NOT applies), '');

  -- -------------------------------------------------------------------------
  -- Viewer and manager: read only, RPCs refused
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.stage_requirement_close_models;
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer reads the tag table', n = 0, n::text);
  SELECT count(*) INTO n FROM public.close_model_checklists;
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer reads close_model_checklists', n >= 4, n::text);
  BEGIN
    INSERT INTO public.stage_requirement_close_models (requirement_id, close_model_id) VALUES (r_ad, cm_lead);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer direct INSERT on tags blocked', false, 'inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer direct INSERT on tags blocked', true, '');
  END;
  BEGIN
    PERFORM public.set_requirement_close_models(r_ad, ARRAY[cm_lead]);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer set_requirement_close_models refused (42501)', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer set_requirement_close_models refused (42501)', true, '');
  END;
  BEGIN
    PERFORM public.copy_close_model_requirements(cm_new, cm_lead);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer copy_close_model_requirements refused (42501)', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('viewer copy_close_model_requirements refused (42501)', true, '');
  END;
  RESET ROLE;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', g_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_requirement_close_models(r_ad, ARRAY[cm_lead]);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('manager (not admin) set_requirement_close_models refused', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    GET STACKED DIAGNOSTICS detail = MESSAGE_TEXT;
    INSERT INTO cm_checks (rule, passed, detail) VALUES
      ('manager (not admin) set_requirement_close_models refused', detail = 'Only admins can manage stage requirements.', detail);
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Admin: clients, close model required, tags
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  BEGIN
    INSERT INTO public.stage_requirement_close_models (requirement_id, close_model_id) VALUES (r_ad, cm_lead);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('admin direct INSERT on tags blocked', false, 'inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('admin direct INSERT on tags blocked', true, '');
  END;

  BEGIN
    INSERT INTO public.clients (name, business, phase, status_id) VALUES ('ZZ cm none api', 'ZZ', 'Onboarding', active_status);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('insert without close model refused', false, 'inserted');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('insert without close model refused',
      state = '23502' AND detail = 'Choose a close model. It decides the client''s checklist.', state || ' ' || detail);
  END;

  INSERT INTO public.clients (name, business, phase, status_id, close_model_id)
  VALUES ('ZZ cm lead', 'ZZ', 'Onboarding', active_status, cm_lead) RETURNING id INTO c_lead;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id)
  VALUES ('ZZ cm ecom', 'ZZ', 'Onboarding', active_status, cm_ecom) RETURNING id INTO c_ecom;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id)
  VALUES ('ZZ cm hidden', 'ZZ', 'Onboarding', active_status, cm_ecom) RETURNING id INTO c_hidden;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id)
  VALUES ('ZZ cm switch', 'ZZ', 'Onboarding', active_status, cm_lead) RETURNING id INTO c_switch;
  INSERT INTO public.clients (name, business, phase, status_id, close_model_id)
  VALUES ('ZZ cm zero', 'ZZ', 'Onboarding', active_status, cm_ecom) RETURNING id INTO c_zero;

  BEGIN
    UPDATE public.clients SET close_model_id = NULL WHERE id = c_lead;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('close model cannot be cleared', false, 'cleared');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('close model cannot be cleared',
      state = '23502' AND detail = 'The close model can''t be cleared.', state || ' ' || detail);
  END;

  BEGIN
    PERFORM * FROM public.import_clients(jsonb_build_array(jsonb_build_object(
      'row_number', '3', 'name', 'ZZ cm import', 'business', 'ZZ', 'assigned_am_id', a_id::text)));
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('import row without close model refused', false, 'imported');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('import row without close model refused',
      state = '23502' AND detail = 'Row 3: choose a close model. It decides the client''s checklist.', state || ' ' || detail);
  END;

  -- RPC errors.
  BEGIN
    PERFORM public.set_requirement_close_models(r_ad, ARRAY[gen_random_uuid()]);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('unknown close model refused (22023)', false, 'ran');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('unknown close model refused (22023)',
      state = '22023' AND detail = 'Close model is not in the list or is archived.', state || ' ' || detail);
  END;
  UPDATE public.close_models SET archived_at = now() WHERE id = cm_old;
  BEGIN
    PERFORM public.set_requirement_close_models(r_ad, ARRAY[cm_lead, cm_old]);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('archived close model refused (22023)', false, 'ran');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE, detail = MESSAGE_TEXT;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('archived close model refused (22023)',
      state = '22023' AND detail = 'Close model is not in the list or is archived.', state || ' ' || detail);
  END;
  UPDATE public.stage_requirements SET archived_at = now() WHERE id = r_arch;
  BEGIN
    PERFORM public.set_requirement_close_models(r_arch, ARRAY[cm_lead]);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('archived requirement refused (22023)', false, 'ran');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('archived requirement refused (22023)', state = '22023', state);
  END;
  BEGIN
    PERFORM public.set_requirement_close_models(gen_random_uuid(), ARRAY[cm_lead]);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('unknown requirement refused (22023)', false, 'ran');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('unknown requirement refused (22023)', state = '22023', state);
  END;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('a refused call leaves no tags', NOT EXISTS (SELECT 1 FROM public.stage_requirement_close_models), '');

  -- Approve iClosed for c_hidden and c_switch while Ad account still applies to everyone:
  -- Ad account is not Approved, so neither client moves.
  UPDATE public.client_requirements SET status = 'Approved'
  WHERE client_id IN (c_hidden, c_switch) AND requirement_id = r_ic;
  SELECT count(*) INTO n FROM public.clients WHERE id IN (c_hidden, c_switch) AND phase = 'Onboarding';
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('untagged requirement still blocks the move', n = 2, n::text);

  -- Tag Ad account with ZZ Lead only (repeats count once).
  SELECT count(*) INTO n FROM public.client_requirements;
  PERFORM public.set_requirement_close_models(r_ad, ARRAY[cm_lead, cm_lead]);
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('set_requirement_close_models stores the tag set', (
      SELECT array_agg(close_model_id) FROM public.stage_requirement_close_models WHERE requirement_id = r_ad) = ARRAY[cm_lead], ''),
    ('tagging never creates or deletes client rows', (SELECT count(*) FROM public.client_requirements) = n, ''),
    ('tag change never moves a client (all applicable now Approved, still Onboarding)', (
      SELECT phase FROM public.clients WHERE id = c_hidden) = 'Onboarding', '');

  -- requirement_applies
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('applies: untagged -> every close model and NULL',
      private.requirement_applies(r_ic, cm_lead) AND private.requirement_applies(r_ic, cm_ecom)
        AND private.requirement_applies(r_ic, NULL), ''),
    ('applies: tagged -> only the tagged close model',
      private.requirement_applies(r_ad, cm_lead) AND NOT private.requirement_applies(r_ad, cm_ecom)
        AND NOT private.requirement_applies(r_ad, NULL), '');

  -- Scoped view and counts.
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('scoped view: Ad account hidden for ecom, shown for lead',
      (SELECT applies FROM public.client_requirements_scoped WHERE client_id = c_ecom AND requirement_id = r_ad) = false
        AND (SELECT applies FROM public.client_requirements_scoped WHERE client_id = c_lead AND requirement_id = r_ad) = true, ''),
    ('scoped view keeps every row (one per client x requirement)', (
      SELECT count(*) FROM public.client_requirements_scoped WHERE client_id = c_ecom) = (
      SELECT count(*) FROM public.client_requirements WHERE client_id = c_ecom), '');
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_ecom;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('overview ecom: stage 0/1, assets 0/8', o.stage_requirements_total = 1 AND o.stage_requirements_done = 0
      AND o.assets_total = 8 AND o.assets_not_started = 8,
      format('%s/%s %s/%s', o.stage_requirements_done, o.stage_requirements_total, o.assets_done, o.assets_total));
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_lead;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('overview lead: stage 0/2, assets 0/9', o.stage_requirements_total = 2 AND o.assets_total = 9,
      format('%s/%s %s/%s', o.stage_requirements_done, o.stage_requirements_total, o.assets_done, o.assets_total));
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_hidden;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('overview: hidden requirement out of done and total (1/1)', o.stage_requirements_total = 1
      AND o.stage_requirements_done = 1 AND o.assets_done = 1 AND o.assets_total = 8,
      format('%s/%s %s/%s', o.stage_requirements_done, o.stage_requirements_total, o.assets_done, o.assets_total));

  -- Approving the hidden requirement never moves the client.
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_hidden AND requirement_id = r_ad;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('approving a hidden requirement never advances', (SELECT phase FROM public.clients WHERE id = c_hidden) = 'Onboarding',
      (SELECT phase::text FROM public.clients WHERE id = c_hidden));

  -- Close model change never moves a client: c_switch (lead) has iClosed Approved, Ad account
  -- not; switching to ecom hides Ad account but does not advance.
  UPDATE public.clients SET close_model_id = cm_ecom WHERE id = c_switch;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_switch;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('close model change never moves a client', o.phase = 'Onboarding' AND o.stage_requirements_done = 1
      AND o.stage_requirements_total = 1, format('%s %s/%s', o.phase, o.stage_requirements_done, o.stage_requirements_total)),
    ('close model change keeps the hidden row and its status', (
      SELECT status FROM public.client_requirements WHERE client_id = c_switch AND requirement_id = r_ic) = 'Approved'
        AND EXISTS (SELECT 1 FROM public.client_requirements WHERE client_id = c_switch AND requirement_id = r_ad), '');

  -- Hidden requirements never block: ecom approves iClosed (its only Onboarding requirement).
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_ecom AND requirement_id = r_ic;
  SELECT phase INTO ph FROM public.clients WHERE id = c_ecom;
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('hidden requirement does not block the move', ph = 'Build', ph::text);

  -- Lead still needs both.
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_lead AND requirement_id = r_ic;
  SELECT phase INTO ph FROM public.clients WHERE id = c_lead;
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('applicable requirement still blocks (lead)', ph = 'Onboarding', ph::text);
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_lead AND requirement_id = r_ad;
  SELECT phase INTO ph FROM public.clients WHERE id = c_lead;
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('all applicable Approved -> lead advances', ph = 'Build', ph::text);

  -- A phase with zero applicable requirements never auto-advances.
  PERFORM public.set_requirement_close_models(r_ic, ARRAY[cm_lead]);
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_zero;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('ecom Onboarding has zero applicable requirements', o.stage_requirements_total = 0, o.stage_requirements_total::text);
  UPDATE public.client_requirements SET status = 'Approved' WHERE client_id = c_zero AND requirement_id IN (r_ad, r_ic);
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('phase with zero applicable requirements never auto-advances', (
      SELECT phase FROM public.clients WHERE id = c_zero) = 'Onboarding', '');

  -- Empty array and NULL = applies to all again.
  PERFORM public.set_requirement_close_models(r_ic, ARRAY[]::uuid[]);
  PERFORM public.set_requirement_close_models(r_deck, ARRAY[cm_ecom]);
  PERFORM public.set_requirement_close_models(r_deck, NULL);
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('empty array and NULL remove every tag', NOT EXISTS (
      SELECT 1 FROM public.stage_requirement_close_models WHERE requirement_id IN (r_ic, r_deck)), '');

  -- Archived close model tags survive a save of a non-empty list.
  UPDATE public.close_models SET archived_at = NULL WHERE id = cm_old;
  PERFORM public.set_requirement_close_models(r_deck, ARRAY[cm_lead, cm_old]);
  UPDATE public.close_models SET archived_at = now() WHERE id = cm_old;
  PERFORM public.set_requirement_close_models(r_deck, ARRAY[cm_ecom]);
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('non-empty save replaces active tags and keeps archived ones', (
      SELECT array_agg(close_model_id ORDER BY close_model_id) FROM public.stage_requirement_close_models
      WHERE requirement_id = r_deck) = (SELECT array_agg(x ORDER BY x) FROM unnest(ARRAY[cm_ecom, cm_old]) x), '');
  PERFORM public.set_requirement_close_models(r_deck, ARRAY[]::uuid[]);
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('empty save removes archived tags too', NOT EXISTS (
      SELECT 1 FROM public.stage_requirement_close_models WHERE requirement_id = r_deck), '');

  -- copy_close_model_requirements: Ad account is tagged lead; tag the archived requirement
  -- with lead directly (as postgres below) to check it is not copied.
  RESET ROLE;
  INSERT INTO public.stage_requirement_close_models (requirement_id, close_model_id) VALUES (r_arch, cm_lead);
  SET LOCAL ROLE authenticated;
  added := public.copy_close_model_requirements(cm_new, cm_lead);
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('copy tags the target on active requirements of the source', added = 1 AND private.requirement_applies(r_ad, cm_new)
      AND NOT EXISTS (SELECT 1 FROM public.stage_requirement_close_models WHERE requirement_id = r_arch AND close_model_id = cm_new),
      added::text);
  added := public.copy_close_model_requirements(cm_new, cm_lead);
  INSERT INTO cm_checks (rule, passed, detail) VALUES ('copy is idempotent (second call adds 0)', added = 0, added::text);
  BEGIN
    PERFORM public.copy_close_model_requirements(cm_new, cm_old);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('copy from an archived close model refused (22023)', false, 'ran');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('copy from an archived close model refused (22023)', state = '22023', state);
  END;
  BEGIN
    PERFORM public.copy_close_model_requirements(gen_random_uuid(), cm_lead);
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('copy to an unknown close model refused (22023)', false, 'ran');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS state = RETURNED_SQLSTATE;
    INSERT INTO cm_checks (rule, passed, detail) VALUES ('copy to an unknown close model refused (22023)', state = '22023', state);
  END;

  -- close_model_checklists: 9 active requirements; Ad account only for lead and new.
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('checklists: requirement_count per close model', (
      SELECT requirement_count FROM public.close_model_checklists WHERE close_model_id = cm_lead) = 9
        AND (SELECT requirement_count FROM public.close_model_checklists WHERE close_model_id = cm_ecom) = 8
        AND (SELECT requirement_count FROM public.close_model_checklists WHERE close_model_id = cm_new) = 9,
      (SELECT string_agg(requirement_count::text, ',') FROM public.close_model_checklists
       WHERE close_model_id IN (cm_lead, cm_ecom, cm_new))),
    ('checklists: client_count per close model', (
      SELECT client_count FROM public.close_model_checklists WHERE close_model_id = cm_lead) = 1
        AND (SELECT client_count FROM public.close_model_checklists WHERE close_model_id = cm_ecom) = 4, ''),
    ('checklists: archived close models left out', NOT EXISTS (
      SELECT 1 FROM public.close_model_checklists WHERE close_model_id = cm_old), '');
  RESET ROLE;

  -- Writes without a signed-in user (maintenance, fixtures) may still create a client without
  -- a close model; it sees only untagged requirements.
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.clients (name, business, phase, status_id) VALUES ('ZZ cm legacy', 'ZZ', 'Onboarding', active_status)
  RETURNING id INTO c_none;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c_none;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('no close model: only untagged requirements apply', o.stage_requirements_total = 1 AND o.assets_total = 8
      AND (SELECT applies FROM public.client_requirements_scoped WHERE client_id = c_none AND requirement_id = r_ad) = false,
      format('%s %s', o.stage_requirements_total, o.assets_total));

  -- A legacy client without close model still saves other fields and can get one.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.clients SET business = 'ZZ legacy edited' WHERE id = c_none;
  UPDATE public.clients SET close_model_id = cm_lead WHERE id = c_none;
  INSERT INTO cm_checks (rule, passed, detail) VALUES
    ('legacy client edits other fields and gets a close model', (
      SELECT business = 'ZZ legacy edited' AND close_model_id = cm_lead FROM public.clients WHERE id = c_none), '');
  RESET ROLE;
END;
$$;

SELECT seq, passed, rule, detail FROM cm_checks ORDER BY seq;

ROLLBACK;
