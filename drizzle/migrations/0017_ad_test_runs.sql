-- 0017 — Reusable ad tests with per-client runs (backlog C17)
--
-- Decided by Jesiel on 2026-12-01:
--   * A test is reusable. Each execution (run) belongs to exactly one client and
--     references public.clients; no client data is copied.
--   * A test has at most one open run at a time. Once that run finishes (Winner or
--     Loser) the test can be started again for any client; every run and its
--     results stay as history.
--   * A test can be created from a client's profile (test + first run in one call).
--
-- 1. public.ad_tests keeps only the idea: angle (required), hook, awareness_level,
--    format, creative_link, notes, plus created_by, created_at, updated_at and
--    archived_at (new). Dropped from ad_tests (the table had 0 rows in production
--    when this ran): client_id, status, campaign, ad_set, start_date, end_date,
--    spend, impressions, clicks, leads, booked_calls, ctr, cpc, cpl,
--    cost_per_booked_call, the ad_tests_date_order check and the indexes
--    idx_ad_tests_client and idx_ad_tests_status. Text fields are stored trimmed
--    (blank -> NULL). "Idea" is no longer stored: a test with no open run is an Idea
--    (see ad_test_overview.status).
--
-- 2. public.ad_test_runs: one execution of a test for one client (execution fields,
--    funnel totals and generated ratios: ctr, cpc, cpl, cost_per_booked_call,
--    cost_per_sale, roas, same formulas as performance_reports).
--      * status uses ad_test_status without 'Idea' (check constraint), default
--        'Briefed'. Open run = status not in (Winner, Loser).
--      * One open run per test: partial unique index ad_test_runs_one_open_per_test.
--        The trigger raises a readable 23505 before the index does.
--      * finished_at is written only by trigger: now() when the run becomes Winner or
--        Loser, kept while it stays finished (Winner <-> Loser keeps it), cleared if
--        the run is reopened.
--      * Reopening a finished run (back to Briefed .. Paused) is allowed only while no
--        other run of the same test is open (23505 otherwise).
--      * test_id and client_id are fixed after insert (start a new run instead).
--      * created_by is the caller (set by trigger).
--      * A run cannot be started on an archived test, and a test with an open run
--        cannot be archived.
--      * Deleting a client deletes its runs (as ad_tests did). Deleting a test that
--        still has runs is refused (FK RESTRICT, 23503): archive it instead.
--
-- 3. RLS. ad_tests is a shared library: every active user reads; writers
--    (can_write) insert and update; the creator or a manager deletes. ad_test_runs
--    keeps the old ad_tests scope: read accessible_client_ids(), write
--    writable_client_ids().
--
-- 4. RPCs: start_ad_test_run(test_id, client_id) and
--    create_ad_test_for_client(client_id, angle, ...). Both SECURITY INVOKER (RLS
--    applies) with readable errors.
--
-- 5. History: ad_test_run.started, ad_test_run.updated (status changes) and
--    ad_test_run.deleted in activity_events, labelled with the test angle and the
--    client name.
--
-- 6. Views: ad_test_overview (one row per test, current open run, counts, last
--    result). client_overview's ad_tests_total / ad_tests_live / ad_tests_winners
--    now count the client's runs (same column names and types).
--
-- 7. Realtime: ad_test_runs joins supabase_realtime (ad_tests already is in it).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. ad_tests: the idea
-- ---------------------------------------------------------------------------

ALTER TABLE public.ad_tests
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. ad_test_runs
-- ---------------------------------------------------------------------------

CREATE TABLE public.ad_test_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid NOT NULL REFERENCES public.ad_tests(id) ON DELETE RESTRICT,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  status public.ad_test_status NOT NULL DEFAULT 'Briefed',
  campaign text,
  ad_set text,
  start_date date,
  end_date date,
  spend numeric(12, 2) CHECK (spend IS NULL OR spend >= 0),
  impressions bigint CHECK (impressions IS NULL OR impressions >= 0),
  clicks bigint CHECK (clicks IS NULL OR clicks >= 0),
  leads integer CHECK (leads IS NULL OR leads >= 0),
  booked_calls integer CHECK (booked_calls IS NULL OR booked_calls >= 0),
  sales integer CHECK (sales IS NULL OR sales >= 0),
  revenue numeric(14, 2) CHECK (revenue IS NULL OR revenue >= 0),
  ctr numeric GENERATED ALWAYS AS (
    CASE WHEN impressions > 0 THEN round(clicks::numeric * 100 / impressions, 2) END
  ) STORED,
  cpc numeric GENERATED ALWAYS AS (
    CASE WHEN clicks > 0 THEN round(spend / clicks, 2) END
  ) STORED,
  cpl numeric GENERATED ALWAYS AS (
    CASE WHEN leads > 0 THEN round(spend / leads, 2) END
  ) STORED,
  cost_per_booked_call numeric GENERATED ALWAYS AS (
    CASE WHEN booked_calls > 0 THEN round(spend / booked_calls, 2) END
  ) STORED,
  cost_per_sale numeric GENERATED ALWAYS AS (
    CASE WHEN sales > 0 THEN round(spend / sales, 2) END
  ) STORED,
  roas numeric GENERATED ALWAYS AS (
    CASE WHEN spend > 0 THEN round(revenue / spend, 2) END
  ) STORED,
  notes text,
  finished_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_test_runs_status_not_idea CHECK (status <> 'Idea'),
  CONSTRAINT ad_test_runs_date_order CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CONSTRAINT ad_test_runs_finished_at CHECK (
    (status IN ('Winner', 'Loser')) = (finished_at IS NOT NULL)
  )
);

COMMENT ON TABLE public.ad_test_runs IS
  'One execution of an ad test for one client. Open while status is not Winner or Loser; at most one open run per test.';
COMMENT ON COLUMN public.ad_test_runs.finished_at IS
  'Written by trigger: set when the run becomes Winner or Loser, cleared if it is reopened.';
COMMENT ON COLUMN public.ad_test_runs.roas IS 'revenue / spend (ratio, 3.25 = 3.25x).';

CREATE UNIQUE INDEX ad_test_runs_one_open_per_test
  ON public.ad_test_runs (test_id)
  WHERE status NOT IN ('Winner', 'Loser');
CREATE INDEX idx_ad_test_runs_test ON public.ad_test_runs (test_id, created_at DESC);
CREATE INDEX idx_ad_test_runs_client ON public.ad_test_runs (client_id, created_at DESC);
CREATE INDEX idx_ad_test_runs_created_by ON public.ad_test_runs (created_by);
CREATE INDEX IF NOT EXISTS idx_ad_tests_created_by ON public.ad_tests (created_by);

CREATE TRIGGER trg_ad_test_runs_updated
BEFORE UPDATE ON public.ad_test_runs
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. client_overview: run counts per client (0016 definition otherwise unchanged)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
WITH active_requirements AS (
  -- Archived requirements are out of every count.
  SELECT cr.client_id, r.stage, r.legacy_asset, cr.status, cr.status_changed_at
  FROM public.client_requirements cr
  JOIN public.stage_requirements r ON r.id = cr.requirement_id AND r.archived_at IS NULL
),
asset_counts AS (
  SELECT a.client_id,
    count(*)::int AS assets_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS assets_done,
    count(*) FILTER (WHERE a.status = 'In progress')::int AS assets_in_progress,
    count(*) FILTER (WHERE a.status = 'Sent')::int AS assets_sent,
    count(*) FILTER (WHERE a.status = 'Not approved')::int AS assets_not_approved,
    count(*) FILTER (WHERE a.status = 'Not started')::int AS assets_not_started,
    coalesce(bool_or(a.legacy_asset = 'vsl_recorded' AND a.status = 'Approved'), false) AS vsl_recorded,
    max(a.status_changed_at) AS last_asset_update
  FROM active_requirements a
  GROUP BY a.client_id
),
stage_counts AS (
  -- Active requirements of the client's current phase (none for Paused).
  SELECT a.client_id,
    count(*)::int AS stage_requirements_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS stage_requirements_done
  FROM active_requirements a
  JOIN public.clients c ON c.id = a.client_id AND c.phase = a.stage
  GROUP BY a.client_id
),
tests AS (
  -- Since 0017: runs of ad tests for this client (a test run for two clients counts once on each).
  SELECT t.client_id,
    count(*)::int AS ad_tests_total,
    count(*) FILTER (WHERE t.status = 'Live')::int AS ad_tests_live,
    count(*) FILTER (WHERE t.status = 'Winner')::int AS ad_tests_winners
  FROM public.ad_test_runs t
  GROUP BY t.client_id
),
base AS (
  SELECT
    c.id AS client_id,
    c.name,
    c.business,
    cp.name AS client_partner,
    c.assigned_am_id,
    c.status_id,
    s.key AS status_key,
    s.name AS status_name,
    s.color AS status_color,
    s.behavior AS status_behavior,
    c.offer,
    c.onboarding_form,
    c.ticket,
    c.close_model,
    c.monthly_ad_budget,
    c.crm,
    c.website_platform,
    c.ad_account_id,
    c.phase,
    c.missing_from_client,
    c.next_step,
    c.links,
    c.notes,
    c.last_update,
    c.created_at,
    c.updated_at,
    CASE WHEN c.phase = 'Paused' THEN NULL
      ELSE array_position(enum_range(NULL::public.client_phase), c.phase)
    END AS stage_number,
    coalesce(ac.assets_total, 0) AS assets_total,
    coalesce(ac.assets_done, 0) AS assets_done,
    coalesce(ac.assets_in_progress, 0) AS assets_in_progress,
    coalesce(ac.assets_sent, 0) AS assets_sent,
    coalesce(ac.assets_not_approved, 0) AS assets_not_approved,
    coalesce(ac.assets_not_started, 0) AS assets_not_started,
    coalesce(ac.vsl_recorded, false) AS vsl_recorded,
    ac.last_asset_update,
    coalesce(t.ad_tests_total, 0) AS ad_tests_total,
    coalesce(t.ad_tests_live, 0) AS ad_tests_live,
    coalesce(t.ad_tests_winners, 0) AS ad_tests_winners,
    (c.phase = 'Paused' OR s.behavior = 'Paused') AS is_paused,
    (s.behavior = 'Churn') AS is_churned,
    (private.business_today() - private.business_date(c.last_update))::int AS days_since_update,
    coalesce(m.report_count, 0) AS mtd_report_count,
    m.covered_from AS mtd_covered_from,
    m.covered_to AS mtd_covered_to,
    coalesce(m.covered_days, 0) AS mtd_covered_days,
    m.spend AS mtd_spend,
    m.impressions AS mtd_impressions,
    m.clicks AS mtd_clicks,
    m.leads AS mtd_leads,
    m.booked_calls AS mtd_booked_calls,
    m.ctr AS mtd_ctr,
    m.cpc AS mtd_cpc,
    m.cpl AS mtd_cpl,
    m.cost_per_booked_call AS mtd_cost_per_booked_call,
    c.client_partner_id,
    c.niche_id,
    n.name AS niche_name,
    m.page_views AS mtd_page_views,
    m.sales AS mtd_sales,
    m.revenue AS mtd_revenue,
    m.connect_rate AS mtd_connect_rate,
    m.cost_per_sale AS mtd_cost_per_sale,
    m.roas AS mtd_roas,
    m.opt_in_rate AS mtd_opt_in_rate,
    m.booking_rate AS mtd_booking_rate,
    m.close_rate AS mtd_close_rate,
    c.close_model_id,
    cm.name AS close_model_name,
    c.crm_id,
    cr.name AS crm_name,
    coalesce(sc.stage_requirements_total, 0) AS stage_requirements_total,
    coalesce(sc.stage_requirements_done, 0) AS stage_requirements_done,
    c.onboarding_started_at,
    c.stage_entered_at,
    (private.business_today() - private.business_date(c.stage_entered_at))::int AS days_in_stage
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.niches n ON n.id = c.niche_id
  LEFT JOIN public.close_models cm ON cm.id = c.close_model_id
  LEFT JOIN public.crms cr ON cr.id = c.crm_id
  LEFT JOIN asset_counts ac ON ac.client_id = c.id
  LEFT JOIN stage_counts sc ON sc.client_id = c.id
  LEFT JOIN tests t ON t.client_id = c.id
  LEFT JOIN public.client_performance_month_to_date m ON m.client_id = c.id
),
flags AS (
  SELECT base.*,
    (base.is_paused OR base.is_churned) AS is_inactive,
    NOT base.is_churned AS in_pipeline,
    (NOT (base.is_paused OR base.is_churned) AND coalesce(base.stage_number, 0) >= 5) AS ads_live,
    (NOT (base.is_paused OR base.is_churned)
      AND base.days_since_update >= private.stall_days()) AS is_stalled
  FROM base
),
reasons AS (
  -- Needs attention is disabled since 0013 (backlog C9): no reason is computed.
  -- The previous rules are kept in docs/DATA_MODEL.md for the redesign.
  SELECT flags.*,
    ARRAY[]::text[] AS attention_reasons
  FROM flags
)
SELECT
  client_id,
  name,
  business,
  client_partner,
  assigned_am_id,
  status_id,
  status_key,
  status_name,
  status_color,
  status_behavior,
  offer,
  onboarding_form,
  ticket,
  close_model,
  monthly_ad_budget,
  crm,
  website_platform,
  ad_account_id,
  phase,
  missing_from_client,
  next_step,
  links,
  notes,
  last_update,
  created_at,
  updated_at,
  stage_number,
  7 AS stage_total,
  CASE WHEN stage_number IS NULL THEN NULL ELSE round(stage_number * 100.0 / 7)::int END AS stage_pct,
  assets_total,
  assets_done,
  assets_in_progress,
  assets_sent,
  assets_not_approved,
  assets_not_started,
  CASE WHEN assets_total > 0 THEN round(assets_done * 100.0 / assets_total)::int ELSE 0 END AS assets_pct,
  vsl_recorded,
  last_asset_update,
  ad_tests_total,
  ad_tests_live,
  ad_tests_winners,
  is_paused,
  is_churned,
  is_inactive,
  in_pipeline,
  CASE WHEN is_churned THEN NULL
    WHEN is_paused THEN 'Paused'::public.client_phase
    ELSE phase
  END AS pipeline_column,
  ads_live,
  (in_pipeline AND NOT is_paused AND NOT ads_live) AS is_building,
  days_since_update,
  is_stalled,
  attention_reasons,
  false AS needs_attention,
  0 AS risk_score,
  mtd_report_count,
  mtd_covered_from,
  mtd_covered_to,
  mtd_covered_days,
  mtd_spend,
  mtd_impressions,
  mtd_clicks,
  mtd_leads,
  mtd_booked_calls,
  mtd_ctr,
  mtd_cpc,
  mtd_cpl,
  mtd_cost_per_booked_call,
  client_partner_id,
  niche_id,
  niche_name,
  mtd_page_views,
  mtd_sales,
  mtd_revenue,
  mtd_connect_rate,
  mtd_cost_per_sale,
  mtd_roas,
  mtd_opt_in_rate,
  mtd_booking_rate,
  mtd_close_rate,
  close_model_id,
  close_model_name,
  crm_id,
  crm_name,
  stage_requirements_total,
  stage_requirements_done,
  onboarding_started_at,
  stage_entered_at,
  days_in_stage
FROM reasons;

COMMENT ON COLUMN public.client_overview.ad_tests_total IS
  'Ad test runs for this client (any status). Since 0017.';
COMMENT ON COLUMN public.client_overview.ad_tests_live IS
  'Ad test runs for this client with status Live. Since 0017.';
COMMENT ON COLUMN public.client_overview.ad_tests_winners IS
  'Ad test runs for this client with status Winner. Since 0017.';

-- ---------------------------------------------------------------------------
-- 4. Drop the run fields from ad_tests (0 rows in production)
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS ad_tests_select ON public.ad_tests;
DROP POLICY IF EXISTS ad_tests_insert ON public.ad_tests;
DROP POLICY IF EXISTS ad_tests_update ON public.ad_tests;
DROP POLICY IF EXISTS ad_tests_delete ON public.ad_tests;

ALTER TABLE public.ad_tests DROP CONSTRAINT IF EXISTS ad_tests_date_order;
DROP INDEX IF EXISTS public.idx_ad_tests_client;
DROP INDEX IF EXISTS public.idx_ad_tests_status;

ALTER TABLE public.ad_tests
  DROP COLUMN IF EXISTS ctr,
  DROP COLUMN IF EXISTS cpc,
  DROP COLUMN IF EXISTS cpl,
  DROP COLUMN IF EXISTS cost_per_booked_call;

ALTER TABLE public.ad_tests
  DROP COLUMN IF EXISTS client_id,
  DROP COLUMN IF EXISTS status,
  DROP COLUMN IF EXISTS campaign,
  DROP COLUMN IF EXISTS ad_set,
  DROP COLUMN IF EXISTS start_date,
  DROP COLUMN IF EXISTS end_date,
  DROP COLUMN IF EXISTS spend,
  DROP COLUMN IF EXISTS impressions,
  DROP COLUMN IF EXISTS clicks,
  DROP COLUMN IF EXISTS leads,
  DROP COLUMN IF EXISTS booked_calls;

ALTER TABLE public.ad_tests ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.ad_tests ALTER COLUMN angle SET NOT NULL;
ALTER TABLE public.ad_tests
  ADD CONSTRAINT ad_tests_angle_not_blank CHECK (btrim(angle) <> '');

COMMENT ON TABLE public.ad_tests IS
  'Reusable ad test idea (shared library). Executions live in ad_test_runs, one client each.';
COMMENT ON COLUMN public.ad_tests.angle IS 'Angle / hypothesis being tested. Required; the test''s name in lists and history.';
COMMENT ON COLUMN public.ad_tests.archived_at IS
  'Set to hide the test from the active library. A test with an open run cannot be archived.';

-- ---------------------------------------------------------------------------
-- 5. Triggers
-- ---------------------------------------------------------------------------

-- Tests with an open run, for every active user. Lets ad_test_overview tell a
-- Client Partner that a test is busy on a client they cannot see.
CREATE OR REPLACE FUNCTION private.ad_test_open_run_test_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.test_id FROM public.ad_test_runs r
  WHERE private.is_active_user() AND r.status NOT IN ('Winner', 'Loser');
$$;

-- ad_tests: trimmed text, fixed creator, no archive while a run is open.
CREATE OR REPLACE FUNCTION private.ad_test_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.angle := nullif(btrim(NEW.angle), '');
  NEW.hook := nullif(btrim(NEW.hook), '');
  NEW.creative_link := nullif(btrim(NEW.creative_link), '');
  NEW.notes := nullif(btrim(NEW.notes), '');
  IF NEW.angle IS NULL THEN
    RAISE EXCEPTION 'Angle cannot be blank.' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.created_by := (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid());
    END IF;
    IF NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'A new ad test cannot start archived.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  NEW.created_by := OLD.created_by;
  IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.ad_test_runs r
       WHERE r.test_id = NEW.id AND r.status NOT IN ('Winner', 'Loser')
     ) THEN
    RAISE EXCEPTION 'This ad test has an open run. Finish it (Winner or Loser) before archiving the test.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_01_ad_test_before_write ON public.ad_tests;
CREATE TRIGGER trg_01_ad_test_before_write
BEFORE INSERT OR UPDATE ON public.ad_tests
FOR EACH ROW EXECUTE FUNCTION private.ad_test_before_write();

-- ad_test_runs: fixed test/client/creator, finished_at, one open run with a clear error.
CREATE OR REPLACE FUNCTION private.ad_test_run_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  is_finished boolean := NEW.status IN ('Winner', 'Loser');
  was_finished boolean := TG_OP = 'UPDATE' AND OLD.status IN ('Winner', 'Loser');
  busy_client uuid;
BEGIN
  NEW.campaign := nullif(btrim(NEW.campaign), '');
  NEW.ad_set := nullif(btrim(NEW.ad_set), '');
  NEW.notes := nullif(btrim(NEW.notes), '');

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.created_by := (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid());
    END IF;
    IF EXISTS (SELECT 1 FROM public.ad_tests t WHERE t.id = NEW.test_id AND t.archived_at IS NOT NULL) THEN
      RAISE EXCEPTION 'This ad test is archived. Restore it before starting it again.'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW.test_id IS DISTINCT FROM OLD.test_id OR NEW.client_id IS DISTINCT FROM OLD.client_id THEN
      RAISE EXCEPTION 'A run cannot move to another test or client. Start a new run instead.'
        USING ERRCODE = '23514';
    END IF;
    NEW.created_by := OLD.created_by;
  END IF;

  -- finished_at is owned by this trigger.
  NEW.finished_at := CASE
    WHEN NOT is_finished THEN NULL
    WHEN was_finished THEN OLD.finished_at
    ELSE now()
  END;

  -- One open run per test (the partial unique index is the final guard).
  IF NOT is_finished AND (TG_OP = 'INSERT' OR was_finished) THEN
    SELECT r.client_id INTO busy_client
    FROM public.ad_test_runs r
    WHERE r.test_id = NEW.test_id
      AND r.status NOT IN ('Winner', 'Loser')
      AND r.id <> NEW.id
    LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION '%', CASE
        WHEN busy_client IN (SELECT private.accessible_client_ids()) THEN
          format('This ad test already has an open run for "%s". Finish it (Winner or Loser) first.',
            (SELECT c.name FROM public.clients c WHERE c.id = busy_client))
        ELSE 'This ad test already has an open run for another client. Finish it (Winner or Loser) first.'
      END
      USING ERRCODE = '23505', CONSTRAINT = 'ad_test_runs_one_open_per_test';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_01_ad_test_run_before_write ON public.ad_test_runs;
CREATE TRIGGER trg_01_ad_test_run_before_write
BEFORE INSERT OR UPDATE ON public.ad_test_runs
FOR EACH ROW EXECUTE FUNCTION private.ad_test_run_before_write();

-- History: started, status changes, deleted.
CREATE OR REPLACE FUNCTION private.capture_ad_test_run_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  run public.ad_test_runs%ROWTYPE;
  actor uuid := (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid());
  owner_id uuid;
  client_name text;
  test_angle text;
  event text;
  payload jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    run := OLD;
  ELSE
    run := NEW;
  END IF;

  SELECT c.assigned_am_id, c.name INTO owner_id, client_name FROM public.clients c WHERE c.id = run.client_id;
  -- A client being deleted takes its runs with it; client.deleted already records that.
  IF TG_OP = 'DELETE' AND NOT FOUND THEN
    RETURN OLD;
  END IF;
  SELECT t.angle INTO test_angle FROM public.ad_tests t WHERE t.id = run.test_id;

  payload := jsonb_build_object(
    'test_id', run.test_id,
    'angle', private.audit_value(to_jsonb(test_angle)),
    'client_name', client_name
  );

  IF TG_OP = 'INSERT' THEN
    event := 'ad_test_run.started';
    payload := payload || jsonb_build_object('status', run.status);
  ELSIF TG_OP = 'DELETE' THEN
    event := 'ad_test_run.deleted';
    payload := payload || jsonb_build_object('status', run.status);
  ELSE
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    event := 'ad_test_run.updated';
    payload := payload || jsonb_build_object(
      'changes', jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status))
    );
  END IF;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES (event, actor, owner_id, run.client_id, 'ad_test_run', run.id, payload);

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_91_capture_ad_test_run_event ON public.ad_test_runs;
CREATE TRIGGER trg_91_capture_ad_test_run_event
AFTER INSERT OR UPDATE OF status OR DELETE ON public.ad_test_runs
FOR EACH ROW EXECUTE FUNCTION private.capture_ad_test_run_event();

REVOKE ALL ON FUNCTION private.ad_test_before_write(), private.ad_test_run_before_write(),
  private.capture_ad_test_run_event()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.ad_test_open_run_test_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.ad_test_open_run_test_ids() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. RLS and grants
-- ---------------------------------------------------------------------------

ALTER TABLE public.ad_test_runs ENABLE ROW LEVEL SECURITY;

-- ad_tests: shared library.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ad_tests TO authenticated;
CREATE POLICY ad_tests_select ON public.ad_tests FOR SELECT TO authenticated
  USING ((SELECT private.is_active_user()));
CREATE POLICY ad_tests_insert ON public.ad_tests FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.can_write()));
CREATE POLICY ad_tests_update ON public.ad_tests FOR UPDATE TO authenticated
  USING ((SELECT private.can_write()))
  WITH CHECK ((SELECT private.can_write()));
CREATE POLICY ad_tests_delete ON public.ad_tests FOR DELETE TO authenticated
  USING (
    (SELECT private.can_write())
    AND ((SELECT private.is_manager()) OR created_by = (SELECT auth.uid()))
  );

-- ad_test_runs: the old ad_tests scope, per client.
REVOKE ALL ON public.ad_test_runs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ad_test_runs TO authenticated;
GRANT ALL ON public.ad_test_runs TO service_role;
CREATE POLICY ad_test_runs_select ON public.ad_test_runs FOR SELECT TO authenticated
  USING (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY ad_test_runs_insert ON public.ad_test_runs FOR INSERT TO authenticated
  WITH CHECK (client_id IN (SELECT private.writable_client_ids()));
CREATE POLICY ad_test_runs_update ON public.ad_test_runs FOR UPDATE TO authenticated
  USING (client_id IN (SELECT private.writable_client_ids()))
  WITH CHECK (client_id IN (SELECT private.writable_client_ids()));
CREATE POLICY ad_test_runs_delete ON public.ad_test_runs FOR DELETE TO authenticated
  USING (client_id IN (SELECT private.writable_client_ids()));

-- ---------------------------------------------------------------------------
-- 7. RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.start_ad_test_run(test_id uuid, client_id uuid)
RETURNS public.ad_test_runs
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_test uuid := test_id;
  v_client uuid := client_id;
  result public.ad_test_runs%ROWTYPE;
BEGIN
  IF NOT (SELECT private.can_write()) THEN
    RAISE EXCEPTION 'You do not have permission to start ad tests.' USING ERRCODE = '42501';
  END IF;
  IF v_test IS NULL OR NOT EXISTS (SELECT 1 FROM public.ad_tests t WHERE t.id = v_test) THEN
    RAISE EXCEPTION 'Ad test not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_client IS NULL OR NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.id = v_client) THEN
    RAISE EXCEPTION 'Client not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_client NOT IN (SELECT private.writable_client_ids()) THEN
    RAISE EXCEPTION 'You cannot start ad tests for this client.' USING ERRCODE = '42501';
  END IF;

  -- Archived test and open-run checks: trg_01_ad_test_run_before_write.
  INSERT INTO public.ad_test_runs (test_id, client_id)
  VALUES (v_test, v_client)
  RETURNING * INTO result;
  RETURN result;
END;
$$;

COMMENT ON FUNCTION public.start_ad_test_run(uuid, uuid) IS
  'Starts a new run (status Briefed) of an ad test for one client. Fails with 23505 while the test has an open run.';

CREATE OR REPLACE FUNCTION public.create_ad_test_for_client(
  client_id uuid,
  angle text,
  hook text DEFAULT NULL,
  awareness_level public.awareness_level DEFAULT NULL,
  format public.ad_format DEFAULT NULL,
  creative_link text DEFAULT NULL,
  notes text DEFAULT NULL
)
RETURNS TABLE (test_id uuid, run_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_client uuid := create_ad_test_for_client.client_id;
  v_test uuid;
  v_run public.ad_test_runs%ROWTYPE;
BEGIN
  IF NOT (SELECT private.can_write()) THEN
    RAISE EXCEPTION 'You do not have permission to create ad tests.' USING ERRCODE = '42501';
  END IF;
  IF v_client IS NULL OR NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.id = v_client) THEN
    RAISE EXCEPTION 'Client not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_client NOT IN (SELECT private.writable_client_ids()) THEN
    RAISE EXCEPTION 'You cannot start ad tests for this client.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ad_tests AS t (angle, hook, awareness_level, format, creative_link, notes)
  VALUES (
    create_ad_test_for_client.angle,
    create_ad_test_for_client.hook,
    create_ad_test_for_client.awareness_level,
    create_ad_test_for_client.format,
    create_ad_test_for_client.creative_link,
    create_ad_test_for_client.notes
  )
  RETURNING t.id INTO v_test;

  v_run := public.start_ad_test_run(v_test, v_client);

  test_id := v_test;
  run_id := v_run.id;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.create_ad_test_for_client(uuid, text, text, public.awareness_level, public.ad_format, text, text) IS
  'Client profile flow: creates an ad test and its first run (Briefed) for this client in one transaction.';

REVOKE ALL ON FUNCTION public.start_ad_test_run(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_ad_test_for_client(uuid, text, text, public.awareness_level, public.ad_format, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_ad_test_run(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_ad_test_for_client(uuid, text, text, public.awareness_level, public.ad_format, text, text)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. ad_test_overview
-- ---------------------------------------------------------------------------

-- One row per test (archived ones included; filter on archived_at). Run data comes
-- only from runs the caller can read (RLS); is_running also covers open runs on
-- clients the caller cannot see.
CREATE OR REPLACE VIEW public.ad_test_overview WITH (security_invoker = true) AS
WITH open_runs AS (
  SELECT r.* FROM public.ad_test_runs r WHERE r.status NOT IN ('Winner', 'Loser')
),
run_counts AS (
  SELECT r.test_id,
    count(*)::int AS run_count,
    count(*) FILTER (WHERE r.status IN ('Winner', 'Loser'))::int AS finished_run_count,
    count(*) FILTER (WHERE r.status = 'Winner')::int AS winner_count,
    count(*) FILTER (WHERE r.status = 'Loser')::int AS loser_count,
    count(DISTINCT r.client_id)::int AS client_count
  FROM public.ad_test_runs r
  GROUP BY r.test_id
),
last_finished AS (
  SELECT DISTINCT ON (r.test_id)
    r.test_id, r.id, r.client_id, r.status, r.finished_at,
    r.spend, r.leads, r.booked_calls, r.sales, r.revenue,
    r.cpl, r.cost_per_booked_call, r.cost_per_sale, r.roas
  FROM public.ad_test_runs r
  WHERE r.status IN ('Winner', 'Loser')
  ORDER BY r.test_id, r.finished_at DESC, r.created_at DESC
),
busy AS (
  SELECT DISTINCT b.test_id FROM private.ad_test_open_run_test_ids() AS b(test_id)
)
SELECT
  t.id AS test_id,
  t.angle,
  t.hook,
  t.awareness_level,
  t.format,
  t.creative_link,
  t.notes,
  t.created_by,
  t.created_at,
  t.updated_at,
  t.archived_at,
  (t.archived_at IS NOT NULL) AS is_archived,
  (busy.test_id IS NOT NULL) AS is_running,
  CASE
    WHEN o.id IS NOT NULL THEN o.status
    WHEN busy.test_id IS NULL THEN 'Idea'::public.ad_test_status
  END AS status,
  o.id AS open_run_id,
  o.client_id AS open_run_client_id,
  oc.name AS open_run_client_name,
  o.status AS open_run_status,
  o.campaign AS open_run_campaign,
  o.ad_set AS open_run_ad_set,
  o.start_date AS open_run_start_date,
  o.end_date AS open_run_end_date,
  o.spend AS open_run_spend,
  o.impressions AS open_run_impressions,
  o.clicks AS open_run_clicks,
  o.leads AS open_run_leads,
  o.booked_calls AS open_run_booked_calls,
  o.sales AS open_run_sales,
  o.revenue AS open_run_revenue,
  o.ctr AS open_run_ctr,
  o.cpc AS open_run_cpc,
  o.cpl AS open_run_cpl,
  o.cost_per_booked_call AS open_run_cost_per_booked_call,
  o.cost_per_sale AS open_run_cost_per_sale,
  o.roas AS open_run_roas,
  o.notes AS open_run_notes,
  o.created_at AS open_run_started_at,
  o.updated_at AS open_run_updated_at,
  coalesce(rc.run_count, 0) AS run_count,
  coalesce(rc.finished_run_count, 0) AS finished_run_count,
  coalesce(rc.winner_count, 0) AS winner_count,
  coalesce(rc.loser_count, 0) AS loser_count,
  coalesce(rc.client_count, 0) AS client_count,
  lf.id AS last_finished_run_id,
  lf.client_id AS last_finished_client_id,
  lc.name AS last_finished_client_name,
  lf.status AS last_result,
  lf.finished_at AS last_finished_at,
  lf.spend AS last_spend,
  lf.leads AS last_leads,
  lf.booked_calls AS last_booked_calls,
  lf.sales AS last_sales,
  lf.revenue AS last_revenue,
  lf.cpl AS last_cpl,
  lf.cost_per_booked_call AS last_cost_per_booked_call,
  lf.cost_per_sale AS last_cost_per_sale,
  lf.roas AS last_roas
FROM public.ad_tests t
LEFT JOIN open_runs o ON o.test_id = t.id
LEFT JOIN public.clients oc ON oc.id = o.client_id
LEFT JOIN run_counts rc ON rc.test_id = t.id
LEFT JOIN last_finished lf ON lf.test_id = t.id
LEFT JOIN public.clients lc ON lc.id = lf.client_id
LEFT JOIN busy ON busy.test_id = t.id;

COMMENT ON VIEW public.ad_test_overview IS
  'One row per ad test: the open run (if the caller can see its client), run counts and the last finished result. status = open run status, Idea when no run is open, NULL when the open run is on a client the caller cannot see (is_running = true).';

REVOKE ALL ON public.ad_test_overview FROM anon, authenticated;
GRANT SELECT ON public.ad_test_overview TO authenticated;
GRANT ALL ON public.ad_test_overview TO service_role;

-- ---------------------------------------------------------------------------
-- 9. Realtime
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'ad_test_runs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ad_test_runs;
  END IF;
END;
$$;

COMMIT;

-- Verification (read-only):
-- SELECT * FROM public.ad_test_overview ORDER BY created_at DESC;
-- SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';
