-- Checks for migration 0012: Close Model and CRM lists (backlog C4, C5).
-- Runs against the live database in a transaction that always rolls back. Fixtures are
-- throwaway auth users, catalog entries and clients created inside the transaction; no real
-- row is modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final SELECT lists every
-- check with passed = true/false.

BEGIN;

CREATE TEMP TABLE lookup_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON lookup_checks TO authenticated;
GRANT USAGE ON SEQUENCE lookup_checks_seq_seq TO authenticated;

DO $$
DECLARE
  m_id uuid := gen_random_uuid();   -- admin (Settings lists are admin-only since 0021)
  v_id uuid := gen_random_uuid();   -- viewer
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  hubspot uuid := (SELECT id FROM public.crms WHERE name = 'HubSpot' AND archived_at IS NULL);
  ghl uuid := (SELECT id FROM public.crms WHERE name = 'GoHighLevel' AND archived_at IS NULL);
  webinar uuid := (SELECT id FROM public.close_models WHERE name = 'Webinar' AND archived_at IS NULL);
  cm_new uuid;
  crm_new uuid;
  k1 uuid;
  k2 uuid;
  n bigint;
  state text;
  detail text;
  ok boolean;
  ev public.activity_events%ROWTYPE;
  o public.client_overview%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         'zz.lookups.' || u.tag || '@mediascaling.com', jsonb_build_object('full_name', 'ZZ ' || u.tag), now(), now()
  FROM (VALUES (m_id, 'manager'), (v_id, 'viewer')) AS u(id, tag);
  UPDATE public.profiles SET role = 'admin' WHERE id = m_id;

  -- -------------------------------------------------------------------------
  -- Seeds
  -- -------------------------------------------------------------------------
  SELECT string_agg(name, ', ' ORDER BY sort_order) INTO detail
  FROM public.close_models WHERE archived_at IS NULL AND name IN
    ('Application', 'Webinar', 'VSL', 'Challenge', 'Workshop', 'DM / Chat');
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('close_models seeded in order', detail = 'Application, Webinar, VSL, Challenge, Workshop, DM / Chat', detail);
  SELECT string_agg(name, ', ' ORDER BY sort_order) INTO detail
  FROM public.crms WHERE archived_at IS NULL AND name IN ('GoHighLevel', 'HubSpot', 'Salesforce', 'Close');
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('crms seeded in order', detail = 'GoHighLevel, HubSpot, Salesforce, Close', detail),
    ('HubSpot client backfilled', NOT EXISTS (
      SELECT 1 FROM public.clients WHERE lower(btrim(crm)) = 'hubspot' AND crm_id IS DISTINCT FROM hubspot), '');

  -- -------------------------------------------------------------------------
  -- Viewer: reads, cannot write
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO n FROM public.close_models;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer reads close_models', n >= 6, n::text);
  SELECT count(*) INTO n FROM public.crms;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer reads crms', n >= 4, n::text);

  BEGIN
    INSERT INTO public.close_models (name) VALUES ('ZZ viewer close model');
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer INSERT close_models blocked', false, 'inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer INSERT close_models blocked', true, '');
  END;
  BEGIN
    INSERT INTO public.crms (name) VALUES ('ZZ viewer CRM');
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer INSERT crms blocked', false, 'inserted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer INSERT crms blocked', true, '');
  END;
  UPDATE public.close_models SET name = name || ' x' WHERE true;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer UPDATE close_models touches 0 rows', n = 0, n::text);
  UPDATE public.crms SET archived_at = now() WHERE true;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer UPDATE crms touches 0 rows', n = 0, n::text);
  BEGIN
    DELETE FROM public.crms WHERE true;
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer DELETE crms blocked', false, 'deleted');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer DELETE crms blocked', true, '');
  END;
  BEGIN
    PERFORM * FROM public.import_close_models(ARRAY['ZZ viewer']);
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer import_close_models blocked', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer import_close_models blocked', true, '');
  END;
  BEGIN
    PERFORM * FROM public.import_crms(ARRAY['ZZ viewer']);
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer import_crms blocked', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer import_crms blocked', true, '');
  END;
  BEGIN
    PERFORM public.reorder_close_models(ARRAY[webinar]);
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer reorder_close_models blocked', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer reorder_close_models blocked', true, '');
  END;
  BEGIN
    PERFORM public.reorder_crms(ARRAY[ghl]);
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer reorder_crms blocked', false, 'ran');
  EXCEPTION WHEN insufficient_privilege THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('viewer reorder_crms blocked', true, '');
  END;
  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- Manager: create, rename, import, reorder, archive
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.close_models (name, sort_order) VALUES ('  ZZ   Test   Close  ', 900) RETURNING id INTO cm_new;
  INSERT INTO public.crms (name, sort_order) VALUES ('ZZ Test CRM', 900) RETURNING id INTO crm_new;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('admin creates entries (name normalized)',
      (SELECT name FROM public.close_models WHERE id = cm_new) = 'ZZ Test Close' AND crm_new IS NOT NULL,
      (SELECT name FROM public.close_models WHERE id = cm_new));

  BEGIN
    INSERT INTO public.crms (name) VALUES ('zz test crm');
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('duplicate active name rejected', false, 'inserted');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('duplicate active name rejected', true, '');
  END;

  UPDATE public.close_models SET name = 'ZZ Renamed Close' WHERE id = cm_new;
  UPDATE public.crms SET name = 'ZZ Renamed CRM' WHERE id = crm_new;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('admin renames entries',
      (SELECT name FROM public.close_models WHERE id = cm_new) = 'ZZ Renamed Close'
        AND (SELECT name FROM public.crms WHERE id = crm_new) = 'ZZ Renamed CRM', '');

  SELECT string_agg(i.name || '=' || i.outcome, ', ' ORDER BY i.name) INTO detail
  FROM public.import_close_models(ARRAY['webinar', 'ZZ Imported Close', ' zz imported close ', '']) i;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('import_close_models: existing + created, repeats once',
      detail = 'Webinar=existing, ZZ Imported Close=created', detail);
  SELECT string_agg(i.name || '=' || i.outcome, ', ' ORDER BY i.name) INTO detail
  FROM public.import_crms(ARRAY['HUBSPOT', 'ZZ Imported CRM']) i;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('import_crms: existing + created', detail = 'HubSpot=existing, ZZ Imported CRM=created', detail);

  PERFORM public.reorder_close_models(ARRAY[cm_new, webinar]);
  PERFORM public.reorder_crms(ARRAY[crm_new, ghl]);
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('admin reorders',
      (SELECT sort_order FROM public.close_models WHERE id = cm_new) = 10
        AND (SELECT sort_order FROM public.close_models WHERE id = webinar) = 20
        AND (SELECT sort_order FROM public.crms WHERE id = crm_new) = 10
        AND (SELECT sort_order FROM public.crms WHERE id = ghl) = 20, '');
  RESET ROLE;

  -- Throwaway clients owned by the manager: k1 gets the new entries before they are archived.
  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id, crm_id)
  VALUES ('ZZ lookups 1', 'Lookups', 'Build', active_status, m_id, cm_new, hubspot) RETURNING id INTO k1;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', m_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  UPDATE public.close_models SET archived_at = now() WHERE id = cm_new;
  UPDATE public.crms SET archived_at = now() WHERE id = crm_new;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('admin archives entries',
      (SELECT archived_at IS NOT NULL FROM public.close_models WHERE id = cm_new)
        AND (SELECT archived_at IS NOT NULL FROM public.crms WHERE id = crm_new), '');

  SELECT i.outcome INTO detail FROM public.import_close_models(ARRAY['ZZ Renamed Close']) i;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('import restores an archived entry', detail = 'restored'
      AND (SELECT archived_at IS NULL FROM public.close_models WHERE id = cm_new), detail);
  UPDATE public.close_models SET archived_at = now() WHERE id = cm_new;

  -- Archived entries stay on k1 but cannot be newly assigned.
  UPDATE public.clients SET notes = 'zz still fine' WHERE id = k1;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('client keeps an archived close model on other edits', n = 1, n::text);

  BEGIN
    INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
    VALUES ('ZZ lookups 2', 'Lookups', 'Build', active_status, m_id, cm_new);
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('archived close model not assignable on insert', false, 'inserted');
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS detail = MESSAGE_TEXT;
    INSERT INTO lookup_checks (rule, passed, detail) VALUES
      ('archived close model not assignable on insert', detail = 'Close model "ZZ Renamed Close" is archived and cannot be newly assigned.', detail);
  END;

  INSERT INTO public.clients (name, business, phase, status_id, assigned_am_id, close_model_id)
  VALUES ('ZZ lookups 2', 'Lookups', 'Build', active_status, m_id, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO k2;
  BEGIN
    UPDATE public.clients SET crm_id = crm_new WHERE id = k2;
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('archived CRM not assignable on update', false, 'updated');
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS detail = MESSAGE_TEXT;
    INSERT INTO lookup_checks (rule, passed, detail) VALUES
      ('archived CRM not assignable on update', detail = 'CRM "ZZ Renamed CRM" is archived and cannot be newly assigned.', detail);
  END;

  -- History labels.
  UPDATE public.clients SET crm_id = ghl, close_model_id = webinar WHERE id = k1;
  SELECT * INTO ev FROM public.activity_events
  WHERE client_id = k1 AND event_type = 'client.updated' AND payload->'changes' ? 'crm_id'
  ORDER BY created_at DESC, id DESC LIMIT 1;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('history logs crm_id with labels',
      ev.payload->'changes'->'crm_id'->>'from_label' = 'HubSpot'
        AND ev.payload->'changes'->'crm_id'->>'to_label' = 'GoHighLevel', ev.payload::text),
    ('history logs close_model_id with labels',
      ev.payload->'changes'->'close_model_id'->>'from_label' = 'ZZ Renamed Close'
        AND ev.payload->'changes'->'close_model_id'->>'to_label' = 'Webinar', ev.payload::text);

  -- Overview exposes ids and names.
  SELECT * INTO o FROM public.client_overview WHERE client_id = k1;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('overview exposes close_model_id / close_model_name / crm_id / crm_name',
      o.close_model_id = webinar AND o.close_model_name = 'Webinar'
        AND o.crm_id = ghl AND o.crm_name = 'GoHighLevel',
      format('%s %s %s %s', o.close_model_id, o.close_model_name, o.crm_id, o.crm_name));
  SELECT * INTO o FROM public.client_overview WHERE client_id = k2;
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    -- k2 has a close model since 0027 (required on new clients); only the CRM is empty.
    ('overview names are NULL without a value', o.crm_name IS NULL, '');

  -- import_clients takes close_model_id / crm_id.
  SELECT i.outcome INTO detail FROM public.import_clients(jsonb_build_array(jsonb_build_object(
    'row_number', '1', 'name', 'ZZ lookups import', 'business', 'Lookups', 'assigned_am_id', m_id::text,
    'close_model_id', webinar::text, 'crm_id', hubspot::text))) i;
  SELECT * INTO o FROM public.client_overview WHERE name = 'ZZ lookups import';
  INSERT INTO lookup_checks (rule, passed, detail) VALUES
    ('import_clients writes close_model_id / crm_id',
      detail = 'created' AND o.close_model_id = webinar AND o.crm_id = hubspot, detail);
  BEGIN
    PERFORM * FROM public.import_clients(jsonb_build_array(jsonb_build_object(
      'row_number', '1', 'name', 'ZZ lookups import 2', 'assigned_am_id', m_id::text,
      'close_model_id', webinar::text, 'crm_id', crm_new::text)));
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('import_clients rejects archived crm_id', false, 'imported');
  EXCEPTION WHEN foreign_key_violation THEN
    GET STACKED DIAGNOSTICS detail = MESSAGE_TEXT;
    INSERT INTO lookup_checks (rule, passed, detail) VALUES
      ('import_clients rejects archived crm_id', detail = 'Row 1: CRM is not in the list or is archived.', detail);
  END;
  BEGIN
    PERFORM * FROM public.import_clients(jsonb_build_array(jsonb_build_object(
      'row_number', '1', 'name', 'ZZ lookups import 3', 'assigned_am_id', m_id::text,
      'close_model_id', 'not-a-uuid')));
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('import_clients rejects a bad close_model_id', false, 'imported');
  EXCEPTION WHEN foreign_key_violation THEN
    INSERT INTO lookup_checks (rule, passed, detail) VALUES ('import_clients rejects a bad close_model_id', true, '');
  END;
  RESET ROLE;
END;
$$;

SELECT seq, passed, rule, detail FROM lookup_checks ORDER BY seq;

ROLLBACK;
