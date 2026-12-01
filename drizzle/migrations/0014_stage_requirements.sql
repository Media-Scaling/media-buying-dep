-- 0014 - Stage requirements: each delivery stage has an admin-managed list of
-- requirements, and a client moves to the next stage when every requirement of its
-- current stage is Approved (backlog C6, C16)
--
-- Applied to Supabase as two entries: 0014_stage_requirements and
-- 0014b_stage_requirements_advance_per_statement (section 5 changed from a row
-- trigger to the statement trigger below). This file is the final state.
--
-- Requires 0013. Non-destructive: nothing is dropped or renamed. The only data
-- written is the seed of the 9 requirements and the backfill of
-- client_requirements from client_assets.
--
-- * public.stage_requirements: catalog per stage (client_phase, never 'Paused'),
--   managed in Settings by admins and managers (private.is_manager()), same rules
--   as crms / close_models (0012): name normalized by trg_00_normalize_*, unique
--   case-insensitively per stage among active rows, sort_order, archived_at
--   (archive instead of delete). legacy_asset maps the 9 seeded rows to the old
--   client_asset enum (internal; not writable through the API).
-- * public.client_requirements: one row per client x requirement (archived
--   requirements keep their rows so client history survives). status uses the
--   same asset_status enum. Rows are created only by triggers:
--     - a new client gets one row per active requirement;
--     - a new (or restored) requirement gets one row per client, status
--       'Not started', including clients already past that stage. It never
--       moves a client back.
--   Users with write access to the client update status, link and notes (same
--   rule as client_assets).
-- * Status, link or notes change: status_changed_at (on status), last_update of
--   the client, and a 'requirement.updated' activity event
--   {requirement_id, requirement, stage, legacy_asset, changes}.
-- * Auto-advance (private.advance_client_stage): when a client's requirement
--   becomes Approved, that requirement is active and belongs to the client's
--   current phase, and every active requirement of that phase is Approved, the
--   client's phase moves to the next stage (one step only). Never from Scale or
--   Paused. A stage with no active requirements never auto-advances (the client
--   is moved by hand, as today). Archiving or adding a requirement never
--   advances anyone retroactively: only status changes do.
--   The move is a plain UPDATE of clients.phase, so it takes the same path as a
--   manual change: last_update moves, client.updated is logged with
--   changes.phase {from, to} and daily snapshots are captured. The event payload
--   also carries "automatic": true and "trigger": {requirement_id, requirement,
--   stage} (read from the transaction-local setting app.auto_phase_change).
-- * client_overview: CREATE OR REPLACE, every existing column keeps its name, type
--   and position. assets_* counts, assets_pct, vsl_recorded and last_asset_update
--   now come from client_requirements of ACTIVE requirements (vsl_recorded = the
--   requirement with legacy_asset 'vsl_recorded' is Approved; false once it is
--   archived). Appended: stage_requirements_total, stage_requirements_done
--   (active requirements of the current phase; 0 / 0 when Paused or the stage has
--   none). am_operation_overview, portfolio_performance_month_to_date,
--   capture_client_snapshots and pipeline_series read client_overview or the
--   snapshots, so they switch with it.
-- * RPCs (managers only, run as the caller so RLS applies too):
--     import_stage_requirements(stage client_phase, names text[])
--       RETURNS TABLE (id uuid, name text, outcome text)  -- created | restored | existing
--     reorder_stage_requirements(stage client_phase, ids uuid[]) RETURNS void
--   Rename and archive are plain UPDATEs under RLS, like the other lists.
-- * Realtime: stage_requirements and client_requirements join supabase_realtime.
--
-- DEPRECATED: public.client_assets (and the client_asset enum). Nothing reads it for
-- indicators any more. Its triggers stay so the app version published before the
-- new screens keeps working; during that window a change made in client_assets is
-- mirrored to the matching legacy requirement (trg_93_mirror_asset_to_requirement).
-- The mirror does not log a second event nor touch last_update again (the asset
-- triggers already did), but it can auto-advance the client. client_assets, its
-- triggers, the mirror and the enum are dropped in the cleanup sprint (C10).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.stage_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage public.client_phase NOT NULL CHECK (stage <> 'Paused'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  archived_at timestamptz,
  legacy_asset public.client_asset UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.stage_requirements IS
  'Requirements of each delivery stage. Managed in Settings; archive instead of delete. See docs/DATA_MODEL.md section 13.';
COMMENT ON COLUMN public.stage_requirements.legacy_asset IS
  'Old client_assets.asset value this requirement replaced (the 9 seeded rows). Internal; dropped with client_assets (C10).';

CREATE UNIQUE INDEX IF NOT EXISTS stage_requirements_active_name_unique
  ON public.stage_requirements (stage, lower(name)) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_stage_requirements_stage
  ON public.stage_requirements (stage, sort_order);

DROP TRIGGER IF EXISTS trg_00_normalize_stage_requirement ON public.stage_requirements;
CREATE TRIGGER trg_00_normalize_stage_requirement
BEFORE INSERT OR UPDATE ON public.stage_requirements
FOR EACH ROW EXECUTE FUNCTION private.normalize_lookup_row();

CREATE TABLE IF NOT EXISTS public.client_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  requirement_id uuid NOT NULL REFERENCES public.stage_requirements(id) ON DELETE RESTRICT,
  status public.asset_status NOT NULL DEFAULT 'Not started',
  link text,
  notes text,
  status_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_requirements_client_requirement_unique UNIQUE (client_id, requirement_id)
);

COMMENT ON TABLE public.client_requirements IS
  'Status of each stage requirement per client (replaces client_assets). Rows are created by triggers only.';

CREATE INDEX IF NOT EXISTS idx_client_requirements_requirement
  ON public.client_requirements (requirement_id);

COMMENT ON TABLE public.client_assets IS
  'DEPRECATED (0014): replaced by client_requirements. Not read by any indicator; changes are mirrored to the legacy requirement. Dropped in C10.';

-- ---------------------------------------------------------------------------
-- 2. Seed the 9 requirements and backfill from client_assets
-- ---------------------------------------------------------------------------
-- Seeded before the row-creation triggers exist, so the backfill below is the
-- only writer and no history is logged (data is unchanged).

INSERT INTO public.stage_requirements (stage, name, sort_order, legacy_asset)
SELECT s.stage::public.client_phase, s.name, s.ord, s.asset::public.client_asset
FROM (VALUES
  ('Onboarding', 'Ad account', 10, 'ad_account'),
  ('Onboarding', 'iClosed', 20, 'iclosed'),
  ('Build', 'Intro deck', 10, 'intro_deck'),
  ('Build', 'Landing + TY page', 20, 'landing_ty_page'),
  ('Build', 'VSL script', 30, 'vsl_script'),
  ('Build', 'Emails', 40, 'emails'),
  ('Editing', 'VSL recorded', 10, 'vsl_recorded'),
  ('Editing', 'TY video', 20, 'ty_video'),
  ('Editing', 'Ad creatives', 30, 'ad_creatives')
) AS s(stage, name, ord, asset)
ON CONFLICT (legacy_asset) DO NOTHING;

INSERT INTO public.client_requirements
  (client_id, requirement_id, status, link, notes, status_changed_at, created_at, updated_at)
SELECT a.client_id, r.id, a.status, a.link, a.notes, a.status_changed_at, a.created_at, a.updated_at
FROM public.client_assets a
JOIN public.stage_requirements r ON r.legacy_asset = a.asset
ON CONFLICT (client_id, requirement_id) DO NOTHING;

-- Any client without an asset row still gets every active requirement.
INSERT INTO public.client_requirements (client_id, requirement_id)
SELECT c.id, r.id
FROM public.clients c
CROSS JOIN public.stage_requirements r
WHERE r.archived_at IS NULL
ON CONFLICT (client_id, requirement_id) DO NOTHING;

DO $$
DECLARE
  expected bigint;
  actual bigint;
  mismatched bigint;
BEGIN
  SELECT count(*) * (SELECT count(*) FROM public.stage_requirements WHERE archived_at IS NULL)
  INTO expected FROM public.clients;
  SELECT count(*) INTO actual FROM public.client_requirements;
  IF actual <> expected THEN
    RAISE EXCEPTION '0014 backfill: % client_requirements rows, expected %.', actual, expected;
  END IF;
  SELECT count(*) INTO mismatched
  FROM public.client_assets a
  JOIN public.stage_requirements r ON r.legacy_asset = a.asset
  JOIN public.client_requirements cr ON cr.client_id = a.client_id AND cr.requirement_id = r.id
  WHERE cr.status IS DISTINCT FROM a.status
     OR cr.link IS DISTINCT FROM a.link
     OR cr.notes IS DISTINCT FROM a.notes
     OR cr.status_changed_at IS DISTINCT FROM a.status_changed_at;
  IF mismatched > 0 THEN
    RAISE EXCEPTION '0014 backfill: % rows differ from client_assets.', mismatched;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Row creation: new client, new or restored requirement
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.create_client_requirements()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.client_requirements (client_id, requirement_id)
  SELECT NEW.id, r.id FROM public.stage_requirements r WHERE r.archived_at IS NULL
  ON CONFLICT (client_id, requirement_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.create_client_requirements() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_create_client_requirements ON public.clients;
CREATE TRIGGER trg_create_client_requirements
AFTER INSERT ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.create_client_requirements();

-- A new requirement reaches every client (status Not started), even clients past
-- that stage. A restored requirement fills in clients created while it was
-- archived. Neither moves any client (auto-advance runs only on status changes).
CREATE OR REPLACE FUNCTION private.spread_stage_requirement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.archived_at IS NULL
     AND (TG_OP = 'INSERT' OR OLD.archived_at IS NOT NULL) THEN
    INSERT INTO public.client_requirements (client_id, requirement_id)
    SELECT c.id, NEW.id FROM public.clients c
    ON CONFLICT (client_id, requirement_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.spread_stage_requirement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_90_spread_stage_requirement ON public.stage_requirements;
CREATE TRIGGER trg_90_spread_stage_requirement
AFTER INSERT OR UPDATE OF archived_at ON public.stage_requirements
FOR EACH ROW EXECUTE FUNCTION private.spread_stage_requirement();

-- ---------------------------------------------------------------------------
-- 4. Requirement changes: normalize, last_update, history
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.normalize_client_requirement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.id := OLD.id;
  NEW.client_id := OLD.client_id;
  NEW.requirement_id := OLD.requirement_id;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.normalize_client_requirement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_10_normalize_client_requirement ON public.client_requirements;
CREATE TRIGGER trg_10_normalize_client_requirement
BEFORE UPDATE ON public.client_requirements
FOR EACH ROW EXECUTE FUNCTION private.normalize_client_requirement();

-- app.requirement_mirror = 'on' while a client_assets change is being mirrored
-- (section 6): the asset triggers already touched the client and logged the
-- change, so these two skip.
CREATE OR REPLACE FUNCTION private.touch_client_from_requirement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF coalesce(current_setting('app.requirement_mirror', true), '') = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.link IS DISTINCT FROM OLD.link
     OR NEW.notes IS DISTINCT FROM OLD.notes THEN
    UPDATE public.clients SET last_update = now() WHERE id = NEW.client_id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.touch_client_from_requirement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_90_touch_client_from_requirement ON public.client_requirements;
CREATE TRIGGER trg_90_touch_client_from_requirement
AFTER UPDATE ON public.client_requirements
FOR EACH ROW EXECUTE FUNCTION private.touch_client_from_requirement();

CREATE OR REPLACE FUNCTION private.capture_client_requirement_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changes jsonb;
  req public.stage_requirements%ROWTYPE;
BEGIN
  IF coalesce(current_setting('app.requirement_mirror', true), '') = 'on' THEN
    RETURN NEW;
  END IF;
  changes := private.jsonb_changes(
    jsonb_build_object('status', OLD.status, 'link', OLD.link, 'notes', OLD.notes),
    jsonb_build_object('status', NEW.status, 'link', NEW.link, 'notes', NEW.notes),
    ARRAY[]::text[]
  );
  IF changes = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  SELECT * INTO req FROM public.stage_requirements r WHERE r.id = NEW.requirement_id;
  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES (
    'requirement.updated',
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    (SELECT c.assigned_am_id FROM public.clients c WHERE c.id = NEW.client_id),
    NEW.client_id, 'client_requirement', NEW.id,
    jsonb_build_object(
      'requirement_id', NEW.requirement_id,
      'requirement', req.name,
      'stage', req.stage,
      'legacy_asset', req.legacy_asset,
      'changes', changes
    )
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.capture_client_requirement_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_91_capture_client_requirement_event ON public.client_requirements;
CREATE TRIGGER trg_91_capture_client_requirement_event
AFTER UPDATE ON public.client_requirements
FOR EACH ROW EXECUTE FUNCTION private.capture_client_requirement_event();

-- ---------------------------------------------------------------------------
-- 5. Auto-advance
-- ---------------------------------------------------------------------------
-- Runs only when a requirement's status becomes Approved. Archiving, restoring or
-- adding a requirement never advances anyone (kept simple on purpose: a stage
-- that becomes complete because a requirement was archived waits for the next
-- approval in that stage or for a manual move).
-- Statement-level on purpose: a client moves at most one stage per UPDATE
-- statement, even when the statement approves the requirements of two
-- consecutive stages at once.

CREATE OR REPLACE FUNCTION private.advance_client_stage()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target uuid;
  req public.stage_requirements%ROWTYPE;
  current_phase public.client_phase;
  phases public.client_phase[] := enum_range(NULL::public.client_phase);
  next_phase public.client_phase;
BEGIN
  FOR target IN
    SELECT DISTINCT n.client_id
    FROM new_rows n
    JOIN old_rows o ON o.id = n.id
    WHERE n.status = 'Approved' AND o.status IS DISTINCT FROM 'Approved'
  LOOP
    SELECT c.phase INTO current_phase FROM public.clients c WHERE c.id = target FOR UPDATE;
    IF current_phase IS NULL OR current_phase IN ('Scale', 'Paused') THEN
      CONTINUE;
    END IF;
    -- The approval must be of an active requirement of the current stage.
    SELECT r.* INTO req
    FROM new_rows n
    JOIN old_rows o ON o.id = n.id
    JOIN public.stage_requirements r ON r.id = n.requirement_id
    WHERE n.client_id = target
      AND n.status = 'Approved' AND o.status IS DISTINCT FROM 'Approved'
      AND r.archived_at IS NULL
      AND r.stage = current_phase
    ORDER BY r.sort_order, r.name
    LIMIT 1;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.client_requirements cr
      JOIN public.stage_requirements r ON r.id = cr.requirement_id
      WHERE cr.client_id = target
        AND r.stage = current_phase
        AND r.archived_at IS NULL
        AND cr.status <> 'Approved'
    ) THEN
      CONTINUE;
    END IF;
    next_phase := phases[array_position(phases, current_phase) + 1];
    IF next_phase IS NULL OR next_phase = 'Paused' THEN
      CONTINUE;
    END IF;
    -- Same path as a manual phase change; capture_client_change_event reads this
    -- setting to mark the client.updated event as automatic.
    PERFORM set_config('app.auto_phase_change', jsonb_build_object(
      'requirement_id', req.id, 'requirement', req.name, 'stage', req.stage
    )::text, true);
    UPDATE public.clients SET phase = next_phase WHERE id = target;
    PERFORM set_config('app.auto_phase_change', '', true);
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.advance_client_stage() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_92_advance_client_stage ON public.client_requirements;
CREATE TRIGGER trg_92_advance_client_stage
AFTER UPDATE ON public.client_requirements
REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.advance_client_stage();

-- History: client.updated gains "automatic": true and "trigger" when the change
-- came from advance_client_stage. Otherwise identical to 0012.
CREATE OR REPLACE FUNCTION private.capture_client_change_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changes jsonb;
  payload jsonb;
  auto_change text := nullif(current_setting('app.auto_phase_change', true), '');
  actor uuid := (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid());
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
    VALUES ('client.created', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id,
      jsonb_build_object(
        'name', NEW.name, 'business', NEW.business, 'phase', NEW.phase,
        'status_id', NEW.status_id,
        'status_name', (SELECT s.name FROM public.client_statuses s WHERE s.id = NEW.status_id)
      ));
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
    VALUES ('client.deleted', actor, OLD.assigned_am_id, OLD.id, 'client', OLD.id,
      jsonb_build_object('name', OLD.name, 'business', OLD.business));
    RETURN OLD;
  END IF;

  -- Ownership changes have their own client.assigned/reassigned events.
  changes := private.jsonb_changes(
    to_jsonb(OLD), to_jsonb(NEW),
    private.client_bookkeeping_fields() || ARRAY['assigned_am_id']
  );
  IF changes = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  IF changes ? 'status_id' THEN
    changes := jsonb_set(changes, '{status_id}', changes->'status_id' || jsonb_build_object(
      'from_label', (SELECT s.name FROM public.client_statuses s WHERE s.id = OLD.status_id),
      'to_label', (SELECT s.name FROM public.client_statuses s WHERE s.id = NEW.status_id)
    ));
  END IF;
  IF changes ? 'client_partner_id' THEN
    changes := jsonb_set(changes, '{client_partner_id}', changes->'client_partner_id' || jsonb_build_object(
      'from_label', (SELECT p.name FROM public.client_partners p WHERE p.id = OLD.client_partner_id),
      'to_label', (SELECT p.name FROM public.client_partners p WHERE p.id = NEW.client_partner_id)
    ));
  END IF;
  IF changes ? 'niche_id' THEN
    changes := jsonb_set(changes, '{niche_id}', changes->'niche_id' || jsonb_build_object(
      'from_label', (SELECT n.name FROM public.niches n WHERE n.id = OLD.niche_id),
      'to_label', (SELECT n.name FROM public.niches n WHERE n.id = NEW.niche_id)
    ));
  END IF;
  IF changes ? 'close_model_id' THEN
    changes := jsonb_set(changes, '{close_model_id}', changes->'close_model_id' || jsonb_build_object(
      'from_label', (SELECT m.name FROM public.close_models m WHERE m.id = OLD.close_model_id),
      'to_label', (SELECT m.name FROM public.close_models m WHERE m.id = NEW.close_model_id)
    ));
  END IF;
  IF changes ? 'crm_id' THEN
    changes := jsonb_set(changes, '{crm_id}', changes->'crm_id' || jsonb_build_object(
      'from_label', (SELECT r.name FROM public.crms r WHERE r.id = OLD.crm_id),
      'to_label', (SELECT r.name FROM public.crms r WHERE r.id = NEW.crm_id)
    ));
  END IF;

  payload := jsonb_build_object('changes', changes);
  IF auto_change IS NOT NULL AND changes ? 'phase' THEN
    payload := payload || jsonb_build_object('automatic', true, 'trigger', auto_change::jsonb);
  END IF;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES ('client.updated', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id, payload);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.capture_client_change_event() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Daily snapshots and the client_assets mirror
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.snapshot_requirements_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    PERFORM private.capture_client_snapshots(
      ARRAY(SELECT DISTINCT n.client_id FROM new_rows n), 'trigger'
    );
  EXCEPTION WHEN others THEN
    RAISE WARNING 'client snapshot skipped: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.snapshot_requirements_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_95_snapshot_requirements_update ON public.client_requirements;
CREATE TRIGGER trg_95_snapshot_requirements_update
AFTER UPDATE ON public.client_requirements
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION private.snapshot_requirements_changed();

-- Transitional (until C10): the published app still writes client_assets.
CREATE OR REPLACE FUNCTION private.mirror_asset_to_requirement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.link IS NOT DISTINCT FROM OLD.link
     AND NEW.notes IS NOT DISTINCT FROM OLD.notes THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('app.requirement_mirror', 'on', true);
  UPDATE public.client_requirements cr
  SET status = NEW.status, link = NEW.link, notes = NEW.notes
  FROM public.stage_requirements r
  WHERE r.legacy_asset = NEW.asset
    AND cr.requirement_id = r.id
    AND cr.client_id = NEW.client_id
    AND (cr.status IS DISTINCT FROM NEW.status
      OR cr.link IS DISTINCT FROM NEW.link
      OR cr.notes IS DISTINCT FROM NEW.notes);
  PERFORM set_config('app.requirement_mirror', '', true);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.mirror_asset_to_requirement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_93_mirror_asset_to_requirement ON public.client_assets;
CREATE TRIGGER trg_93_mirror_asset_to_requirement
AFTER UPDATE ON public.client_assets
FOR EACH ROW EXECUTE FUNCTION private.mirror_asset_to_requirement();

-- ---------------------------------------------------------------------------
-- 7. RLS and grants
-- ---------------------------------------------------------------------------

ALTER TABLE public.stage_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_requirements ENABLE ROW LEVEL SECURITY;

-- stage_requirements: every active user reads; admins and managers write (like crms).
REVOKE ALL ON public.stage_requirements FROM anon, authenticated;
GRANT SELECT ON public.stage_requirements TO authenticated;
GRANT INSERT (stage, name, sort_order, archived_at) ON public.stage_requirements TO authenticated;
GRANT UPDATE (name, sort_order, archived_at) ON public.stage_requirements TO authenticated;
GRANT ALL ON public.stage_requirements TO service_role;

DROP POLICY IF EXISTS stage_requirements_select ON public.stage_requirements;
CREATE POLICY stage_requirements_select ON public.stage_requirements
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
DROP POLICY IF EXISTS stage_requirements_insert ON public.stage_requirements;
CREATE POLICY stage_requirements_insert ON public.stage_requirements
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
DROP POLICY IF EXISTS stage_requirements_update ON public.stage_requirements;
CREATE POLICY stage_requirements_update ON public.stage_requirements
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));

-- client_requirements: same rule as client_assets (read scope / write scope);
-- rows are only created and deleted by triggers and the client cascade.
REVOKE ALL ON public.client_requirements FROM anon, authenticated;
GRANT SELECT ON public.client_requirements TO authenticated;
GRANT UPDATE (status, link, notes) ON public.client_requirements TO authenticated;
GRANT ALL ON public.client_requirements TO service_role;

DROP POLICY IF EXISTS client_requirements_select ON public.client_requirements;
CREATE POLICY client_requirements_select ON public.client_requirements
  FOR SELECT TO authenticated
  USING (client_id IN (SELECT private.accessible_client_ids()));
DROP POLICY IF EXISTS client_requirements_update ON public.client_requirements;
CREATE POLICY client_requirements_update ON public.client_requirements
  FOR UPDATE TO authenticated
  USING (client_id IN (SELECT private.writable_client_ids()))
  WITH CHECK (client_id IN (SELECT private.writable_client_ids()));

-- ---------------------------------------------------------------------------
-- 8. Import and reorder RPCs (run as the caller, so RLS applies too)
-- ---------------------------------------------------------------------------

-- Upserts by case-insensitive name within the stage. Existing active entry ->
-- 'existing'; archived entry with that name in the stage -> restored
-- ('restored'); otherwise 'created'. Blank names are ignored; repeated names
-- count once (first spelling wins).
CREATE OR REPLACE FUNCTION public.import_stage_requirements(stage public.client_phase, names text[])
RETURNS TABLE (id uuid, name text, outcome text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  target public.client_phase := import_stage_requirements.stage;
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage stage requirements.' USING ERRCODE = '42501';
  END IF;
  IF target IS NULL OR target = 'Paused' THEN
    RAISE EXCEPTION 'Choose a delivery stage (Paused has no requirements).' USING ERRCODE = '22023';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(r.sort_order), 0) INTO next_order
  FROM public.stage_requirements r WHERE r.stage = target;
  FOR item IN
    SELECT s.normalized FROM (
      SELECT DISTINCT ON (lower(private.normalize_lookup_name(u.raw)))
        private.normalize_lookup_name(u.raw) AS normalized, u.ord
      FROM unnest(names) WITH ORDINALITY AS u(raw, ord)
      WHERE private.normalize_lookup_name(u.raw) IS NOT NULL
      ORDER BY lower(private.normalize_lookup_name(u.raw)), u.ord
    ) s ORDER BY s.ord
  LOOP
    IF char_length(item) > 120 THEN
      RAISE EXCEPTION 'Name is too long (max 120 characters): %', left(item, 40) || '…' USING ERRCODE = '22001';
    END IF;
    SELECT r.id INTO found_id FROM public.stage_requirements r
    WHERE r.stage = target AND r.archived_at IS NULL AND lower(r.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT r.name INTO name FROM public.stage_requirements r WHERE r.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT r.id INTO found_id FROM public.stage_requirements r
    WHERE r.stage = target AND r.archived_at IS NOT NULL AND lower(r.name) = lower(item)
    ORDER BY r.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.stage_requirements r SET archived_at = NULL WHERE r.id = found_id
      RETURNING r.id, r.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.stage_requirements (stage, name, sort_order) VALUES (target, item, next_order)
    RETURNING stage_requirements.id, stage_requirements.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$$;

-- sort_order = 10, 20, 30... in the order given, within the stage. Ids of other
-- stages are ignored; ids not listed keep their order.
CREATE OR REPLACE FUNCTION public.reorder_stage_requirements(stage public.client_phase, ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  target public.client_phase := reorder_stage_requirements.stage;
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage stage requirements.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.stage_requirements r SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE r.id = o.id AND r.stage = target AND r.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$$;

REVOKE ALL ON FUNCTION public.import_stage_requirements(public.client_phase, text[]),
  public.reorder_stage_requirements(public.client_phase, uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_stage_requirements(public.client_phase, text[]),
  public.reorder_stage_requirements(public.client_phase, uuid[])
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. client_overview: counts from client_requirements, two columns appended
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
  SELECT t.client_id,
    count(*)::int AS ad_tests_total,
    count(*) FILTER (WHERE t.status = 'Live')::int AS ad_tests_live,
    count(*) FILTER (WHERE t.status = 'Winner')::int AS ad_tests_winners
  FROM public.ad_tests t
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
    coalesce(sc.stage_requirements_done, 0) AS stage_requirements_done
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
  stage_requirements_done
FROM reasons;

COMMENT ON VIEW public.client_overview IS
  'Canonical per-client read model. Every screen and report reads indicators from here; see docs/DATA_MODEL.md.';
COMMENT ON COLUMN public.client_overview.assets_total IS
  'Active stage requirements of the client, all stages (since 0014; was the 9 client_assets rows).';
COMMENT ON COLUMN public.client_overview.vsl_recorded IS
  'The requirement with legacy_asset vsl_recorded is Approved (false once it is archived).';
COMMENT ON COLUMN public.client_overview.stage_requirements_total IS
  'Active requirements of the current phase (0 when Paused or the stage has none).';
COMMENT ON COLUMN public.client_overview.stage_requirements_done IS
  'Approved active requirements of the current phase.';

REVOKE ALL ON public.client_overview FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_overview TO authenticated;
GRANT ALL ON public.client_overview TO service_role;

-- ---------------------------------------------------------------------------
-- 10. Realtime
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  table_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH table_name IN ARRAY ARRAY['stage_requirements', 'client_requirements']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = table_name
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
    END IF;
  END LOOP;
END;
$$;

COMMIT;

-- PostgREST reloads its schema cache on DDL; if not: NOTIFY pgrst, 'reload schema';
--
-- Verification (read-only):
-- SELECT stage, name, sort_order, legacy_asset FROM public.stage_requirements ORDER BY stage, sort_order;
-- SELECT count(*) FROM public.client_requirements;  -- 9 x clients
-- SELECT client_id, phase, assets_done, assets_total, stage_requirements_done, stage_requirements_total
--   FROM public.client_overview;
