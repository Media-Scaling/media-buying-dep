-- End-to-end check against the live database, always rolled back.
--
-- Runs as an active admin through RLS (role authenticated + JWT claims),
-- creates a throwaway client inside the transaction, changes one asset status
-- and verifies that every view behind Overview, Pipeline, Assets, the client
-- page and the manager aggregate reflects it, that clients.last_update moved
-- and that activity_events recorded who/what/old -> new.
--
-- Run it with the Supabase SQL editor or the MCP execute_sql tool. The last
-- SELECT lists every check; ROLLBACK leaves no trace (no real row is touched).

BEGIN;

CREATE TEMP TABLE e2e_checks (seq serial, check_name text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON e2e_checks TO authenticated;
GRANT USAGE ON SEQUENCE e2e_checks_seq_seq TO authenticated;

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

SELECT set_config(
  'request.jwt.claims',
  json_build_object(
    'sub', (SELECT id FROM public.profiles WHERE role = 'admin' AND is_active ORDER BY created_at LIMIT 1),
    'role', 'authenticated'
  )::text,
  true
);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  test_id uuid;
  actor uuid := auth.uid();
  o public.client_overview%ROWTYPE;
  assets_before integer;
  assets_after integer;
  events_before integer;
  ev public.activity_events%ROWTYPE;
  lu timestamptz;
  grid_status public.asset_status;

BEGIN
  -- 1. Throwaway client (9 assets created by trigger)
  INSERT INTO public.clients (name, business, phase, status_id, next_step, close_model_id)
  VALUES ('E2E throwaway ' || gen_random_uuid(), 'E2E business', 'Build',
    (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default), 'Write VSL', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
  RETURNING id INTO test_id;

  SELECT * INTO o FROM public.client_overview WHERE client_id = test_id;
  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('created: 9 assets, stage 2/7, Build column', o.assets_total = 9 AND o.stage_number = 2 AND o.pipeline_column = 'Build' AND o.is_building,
      format('assets_total=%s stage=%s column=%s', o.assets_total, o.stage_number, o.pipeline_column)),
    ('created: client.created event', EXISTS (SELECT 1 FROM public.activity_events WHERE client_id = test_id AND event_type = 'client.created' AND actor_id = actor), '');

  -- 2. Make it stalled (10 days without update)
  UPDATE public.clients SET last_update = now() - interval '10 days' WHERE id = test_id;
  SELECT * INTO o FROM public.client_overview WHERE client_id = test_id;
  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('stalled after 10 days, attention off since 0013', o.is_stalled AND o.attention_reasons = ARRAY[]::text[] AND NOT o.needs_attention,
      format('days=%s reasons=%s', o.days_since_update, o.attention_reasons)),
    ('bookkeeping-only change logs nothing', NOT EXISTS (SELECT 1 FROM public.activity_events WHERE client_id = test_id AND event_type = 'client.updated'), '');

  SELECT coalesce(sum(assets_done), 0) INTO assets_before FROM public.am_operation_overview;
  SELECT count(*) INTO events_before FROM public.activity_events WHERE client_id = test_id;

  -- 3. The change under test: VSL recorded -> Approved
  UPDATE public.client_assets SET status = 'Approved' WHERE client_id = test_id AND asset = 'vsl_recorded';

  SELECT last_update INTO lu FROM public.clients WHERE id = test_id;
  SELECT * INTO o FROM public.client_overview WHERE client_id = test_id;
  SELECT status INTO grid_status FROM public.client_assets WHERE client_id = test_id AND asset = 'vsl_recorded';
  SELECT coalesce(sum(assets_done), 0) INTO assets_after FROM public.am_operation_overview;
  SELECT * INTO ev FROM public.activity_events
    WHERE client_id = test_id AND event_type = 'asset.updated' ORDER BY created_at DESC LIMIT 1;

  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('last_update moved to now()', lu = now(), lu::text),
    ('Overview/Pipeline/client page (client_overview): 1/9 approved, VSL recorded, 11%', o.assets_done = 1 AND o.vsl_recorded AND o.assets_pct = 11,
      format('done=%s vsl=%s pct=%s', o.assets_done, o.vsl_recorded, o.assets_pct)),
    ('no longer stalled', NOT o.is_stalled AND o.days_since_update = 0 AND o.attention_reasons = ARRAY[]::text[],
      format('days=%s reasons=%s', o.days_since_update, o.attention_reasons)),
    ('Assets grid cell (client_assets)', grid_status = 'Approved', grid_status::text),
    ('manager aggregate (am_operation_overview) +1', assets_after = assets_before + 1, format('%s -> %s', assets_before, assets_after)),
    ('asset.updated event: who / what / old -> new', ev.actor_id = actor
       AND ev.payload->>'asset' = 'vsl_recorded'
       AND ev.payload #>> '{changes,status,from}' = 'Not started'
       AND ev.payload #>> '{changes,status,to}' = 'Approved', ev.payload::text),
    ('exactly one event for the asset change', (SELECT count(*) FROM public.activity_events WHERE client_id = test_id) = events_before + 1, '');

  -- 4. Asset link change also touches last_update and is logged
  UPDATE public.clients SET last_update = now() - interval '3 days' WHERE id = test_id;
  UPDATE public.client_assets SET link = 'https://example.com/vsl' WHERE client_id = test_id AND asset = 'vsl_recorded';
  SELECT last_update INTO lu FROM public.clients WHERE id = test_id;
  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('asset link change touches last_update', lu = now(), lu::text),
    ('asset link change logged', EXISTS (SELECT 1 FROM public.activity_events WHERE client_id = test_id AND event_type = 'asset.updated' AND payload #>> '{changes,link,to}' = 'https://example.com/vsl'), '');

  -- 5. Client field change: next step, phase -> Go live
  UPDATE public.clients SET last_update = now() - interval '3 days' WHERE id = test_id;
  UPDATE public.clients SET next_step = 'Waiting on CP for ad account', phase = 'Go live' WHERE id = test_id;
  SELECT last_update INTO lu FROM public.clients WHERE id = test_id;
  SELECT * INTO o FROM public.client_overview WHERE client_id = test_id;
  SELECT * INTO ev FROM public.activity_events
    WHERE client_id = test_id AND event_type = 'client.updated' ORDER BY created_at DESC LIMIT 1;
  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('client field change touches last_update', lu = now(), lu::text),
    ('client.updated event with from/to', ev.payload #>> '{changes,phase,from}' = 'Build'
       AND ev.payload #>> '{changes,phase,to}' = 'Go live'
       AND ev.payload #>> '{changes,next_step,to}' = 'Waiting on CP for ad account', ev.payload::text),
    ('Go live: ads live, stage 5/7, no report and waiting next step raise no attention (0013)',
       o.ads_live AND o.stage_number = 5 AND o.pipeline_column = 'Go live'
       AND o.attention_reasons = ARRAY[]::text[] AND NOT o.needs_attention AND o.risk_score = 0,
       format('reasons=%s', o.attention_reasons));

  -- 6. Paused by phase with an Active status: paused everywhere, no attention
  UPDATE public.clients SET phase = 'Paused' WHERE id = test_id;
  SELECT * INTO o FROM public.client_overview WHERE client_id = test_id;
  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('phase Paused => paused, inactive, Paused column, not live, no attention',
      o.is_paused AND o.is_inactive AND o.pipeline_column = 'Paused' AND NOT o.ads_live
      AND NOT o.needs_attention AND o.stage_number IS NULL, format('reasons=%s', o.attention_reasons));

  -- 7. Status change records labels
  UPDATE public.clients SET phase = 'Build', status_id = (SELECT id FROM public.client_statuses WHERE behavior = 'Churn' AND is_default) WHERE id = test_id;
  SELECT * INTO o FROM public.client_overview WHERE client_id = test_id;
  SELECT * INTO ev FROM public.activity_events
    WHERE client_id = test_id AND event_type = 'client.updated' ORDER BY created_at DESC, id LIMIT 1;
  INSERT INTO e2e_checks (check_name, passed, detail) VALUES
    ('Churn => out of pipeline', o.is_churned AND NOT o.in_pipeline AND o.pipeline_column IS NULL, ''),
    ('status change logged with labels', EXISTS (SELECT 1 FROM public.activity_events WHERE client_id = test_id
       AND payload #>> '{changes,status_id,to_label}' = 'Churn'), '');

  -- 8. Portfolio totals view answers
  INSERT INTO e2e_checks (check_name, passed, detail)
  SELECT 'portfolio_performance_month_to_date answers', count(*) = 1, max(window_start)::text || '..' || max(window_end)::text
  FROM public.portfolio_performance_month_to_date;
END;
$$;

RESET ROLE;
SELECT seq, passed, check_name, detail FROM e2e_checks ORDER BY seq;

ROLLBACK;
