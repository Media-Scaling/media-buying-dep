-- Unit checks for every canonical rule of client_overview and the report
-- metrics, run against the live database in a transaction that is always
-- rolled back. Fixtures are throwaway clients created inside the transaction;
-- no real row is read for assertions or modified.
--
-- Run with the Supabase SQL editor or the MCP execute_sql tool; the final
-- SELECT lists every check with passed = true/false.

BEGIN;

CREATE TEMP TABLE rule_checks (seq serial, rule text, passed boolean, detail text) ON COMMIT DROP;
GRANT ALL ON rule_checks TO authenticated;
GRANT USAGE ON SEQUENCE rule_checks_seq_seq TO authenticated;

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
  active_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Active' AND is_default);
  paused_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Paused' AND is_default);
  churn_status uuid := (SELECT id FROM public.client_statuses WHERE behavior = 'Churn' AND is_default);
  today date := private.business_today();
  c uuid;
  o public.client_overview%ROWTYPE;
  phase_value public.client_phase;
  expected integer;
  r public.performance_reports%ROWTYPE;
BEGIN
  -- Stage n/7 for every phase; Paused has no stage.
  FOREACH phase_value IN ARRAY enum_range(NULL::public.client_phase) LOOP
    INSERT INTO public.clients (name, business, phase, status_id, next_step, close_model_id)
    VALUES ('Rule stage ' || phase_value, 'Rules', phase_value, active_status, 'Do it', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1))
    RETURNING id INTO c;
    SELECT * INTO o FROM public.client_overview WHERE client_id = c;
    expected := CASE WHEN phase_value = 'Paused' THEN NULL
      ELSE array_position(enum_range(NULL::public.client_phase), phase_value) END;
    INSERT INTO rule_checks (rule, passed, detail) VALUES
      ('stage n/7: ' || phase_value, o.stage_number IS NOT DISTINCT FROM expected AND o.stage_total = 7,
        format('stage=%s pct=%s', o.stage_number, o.stage_pct)),
      ('ads live: ' || phase_value, o.ads_live = (coalesce(expected, 0) >= 5), o.ads_live::text),
      ('pipeline column: ' || phase_value, o.pipeline_column = phase_value, o.pipeline_column::text);
  END LOOP;

  -- Assets approved of 9, percent, VSL recorded.
  INSERT INTO public.clients (name, business, phase, status_id, next_step, close_model_id)
  VALUES ('Rule assets', 'Rules', 'Build', active_status, 'Do it', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c;
  UPDATE public.client_assets SET status = 'Approved'
  WHERE client_id = c AND asset IN ('intro_deck', 'vsl_script', 'vsl_recorded');
  UPDATE public.client_assets SET status = 'Sent' WHERE client_id = c AND asset = 'emails';
  UPDATE public.client_assets SET status = 'Not approved' WHERE client_id = c AND asset = 'ty_video';
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('assets approved of 9', o.assets_done = 3 AND o.assets_total = 9 AND o.assets_pct = 33,
      format('%s/%s %s%%', o.assets_done, o.assets_total, o.assets_pct)),
    ('asset buckets', o.assets_sent = 1 AND o.assets_not_approved = 1 AND o.assets_not_started = 4, ''),
    ('VSL recorded = vsl_recorded asset Approved', o.vsl_recorded, ''),
    ('not approved asset: attention off since 0013 (no reason, risk 0)',
      o.attention_reasons = ARRAY[]::text[] AND NOT o.needs_attention AND o.risk_score = 0,
      format('%s risk=%s', o.attention_reasons, o.risk_score));
  UPDATE public.client_assets SET status = 'Sent' WHERE client_id = c AND asset = 'vsl_recorded';
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('VSL recorded only when Approved', NOT o.vsl_recorded, '');

  -- Stalled: 7+ business days without update (6 is not stalled).
  INSERT INTO public.clients (name, business, phase, status_id, next_step, close_model_id)
  VALUES ('Rule stall', 'Rules', 'Build', active_status, 'Do it', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c;
  UPDATE public.clients SET last_update = now() - interval '6 days' WHERE id = c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('6 days: not stalled', NOT o.is_stalled AND o.days_since_update = 6 AND NOT o.needs_attention, o.days_since_update::text);
  UPDATE public.clients SET last_update = now() - interval '7 days' WHERE id = c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('7 days: stalled, but attention off since 0013 (no reason, risk 0)',
      o.is_stalled AND o.attention_reasons = ARRAY[]::text[] AND NOT o.needs_attention AND o.risk_score = 0,
      format('%s risk=%s', o.attention_reasons, o.risk_score)),
    ('days counted on the business calendar', o.days_since_update = today - private.business_date(now() - interval '7 days'), '');

  -- Needs attention is disabled since 0013 (backlog C9): the inputs of every
  -- previous reason (waiting on client, onboarding, no report, no next step,
  -- next step waiting) yield no reason, needs_attention false and risk 0.
  INSERT INTO public.clients (name, business, phase, status_id, missing_from_client, onboarding_form, next_step, close_model_id)
  VALUES ('Rule reasons', 'Rules', 'Go live', active_status, 'Logo', 'Missing Info', NULL, (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('attention off: missing from client, onboarding Missing Info, no report, no next step',
      o.attention_reasons = ARRAY[]::text[] AND NOT o.needs_attention AND o.risk_score = 0,
      format('%s risk=%s', o.attention_reasons, o.risk_score));
  UPDATE public.clients SET missing_from_client = '  ', onboarding_form = 'Filled',
    next_step = 'Follow up with CP' WHERE id = c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('attention off: follow-up next step',
      o.attention_reasons = ARRAY[]::text[] AND NOT o.needs_attention AND o.risk_score = 0,
      o.attention_reasons::text);

  -- Paused (by status or by phase) and churned: inactive.
  UPDATE public.clients SET status_id = paused_status, phase = 'Scale' WHERE id = c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('status Paused => paused, inactive, Paused column, not live, no attention',
      o.is_paused AND o.is_inactive AND o.in_pipeline AND o.pipeline_column = 'Paused'
      AND NOT o.ads_live AND NOT o.is_building AND NOT o.needs_attention AND o.risk_score = 0
      AND o.status_behavior = 'Paused', '');
  UPDATE public.clients SET status_id = churn_status WHERE id = c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('Churn => out of pipeline', o.is_churned AND o.is_inactive AND NOT o.in_pipeline AND o.pipeline_column IS NULL, '');

  -- Building = in pipeline, not paused, stages 1-4.
  INSERT INTO public.clients (name, business, phase, status_id, next_step, close_model_id)
  VALUES ('Rule building', 'Rules', 'Editing', active_status, 'Do it', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c;
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES ('stage 4 is building', o.is_building AND NOT o.ads_live, '');

  -- Report metrics: generated columns (CTR, CPC, CPL, cost per booked call).
  INSERT INTO public.clients (name, business, phase, status_id, next_step, close_model_id)
  VALUES ('Rule metrics', 'Rules', 'Optimize', active_status, 'Do it', (SELECT m.id FROM public.close_models m WHERE m.archived_at IS NULL ORDER BY m.sort_order, m.name LIMIT 1)) RETURNING id INTO c;
  INSERT INTO public.performance_reports (client_id, period, period_end, spend, impressions, clicks, leads, booked_calls)
  VALUES (c, today, today, 1000, 40000, 600, 30, 7) RETURNING * INTO r;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('CTR/CPC/CPL/cost per booked call (generated)', r.ctr = 1.50 AND r.cpc = 1.67 AND r.cpl = 33.33 AND r.cost_per_booked_call = 142.86,
      format('ctr=%s cpc=%s cpl=%s cpbc=%s', r.ctr, r.cpc, r.cpl, r.cost_per_booked_call));

  -- Month to date: business month, each day counted once (daily report beats a monthly one).
  INSERT INTO public.performance_reports (client_id, period, period_end, spend, leads, booked_calls)
  VALUES (c, date_trunc('month', today)::date, (date_trunc('month', today) + interval '1 month - 1 day')::date, 3000, 60, 10);
  SELECT * INTO o FROM public.client_overview WHERE client_id = c;
  INSERT INTO rule_checks (rule, passed, detail) VALUES
    ('month to date uses the business calendar window',
      (SELECT window_start = date_trunc('month', today)::date AND window_end = today
       FROM public.client_performance_month_to_date WHERE client_id = c), ''),
    ('MTD: report found, no attention reason', o.mtd_report_count = 2 AND o.attention_reasons = ARRAY[]::text[],
      format('reports=%s reasons=%s', o.mtd_report_count, o.attention_reasons)),
    ('MTD CPL = MTD spend / MTD leads', o.mtd_cpl = round(o.mtd_spend / o.mtd_leads, 2),
      format('spend=%s leads=%s cpl=%s', o.mtd_spend, o.mtd_leads, o.mtd_cpl));

  -- Portfolio totals and blended CPL over active clients.
  INSERT INTO rule_checks (rule, passed, detail)
  SELECT 'portfolio CPL = sum spend / sum leads over active clients',
    p.cpl = round(p.spend / nullif(p.leads, 0), 2)
      AND p.active_clients = (SELECT count(*) FROM public.client_overview WHERE NOT is_inactive),
    format('spend=%s leads=%s cpl=%s active=%s', p.spend, p.leads, p.cpl, p.active_clients)
  FROM public.portfolio_performance_month_to_date p;
END;
$$;

RESET ROLE;
SELECT seq, passed, rule, detail FROM rule_checks ORDER BY seq;

ROLLBACK;
