-- 0007 — Client Partner and Niche become admin-managed lists
--
-- * public.client_partners and public.niches: catalogs managed in Settings by
--   the same people who manage client_statuses (private.is_manager(): active
--   admin or manager). Every active user, viewers included, can read them.
--   Rows are archived (archived_at), never deleted: clients keep pointing at
--   an archived entry, but an archived entry cannot be newly assigned.
--   Names are unique case-insensitively among non-archived rows.
-- * clients.client_partner_id -> client_partners and clients.niche_id -> niches
--   are the canonical columns from now on.
-- * DEPRECATED, kept only so the published app keeps working:
--     clients.client_partner (free text) and clients.niche (enum client_niche).
--   They are mirrors maintained by trg_01_sync_client_lookups (both directions):
--     - writing client_partner_id / niche_id sets the legacy column
--       (client_partner = the CP name; niche = niches.legacy_value, NULL for a
--       niche that has no enum equivalent);
--     - writing only the legacy column (published app form, old import payload)
--       resolves it to the id; an unknown or archived name is rejected.
--   Renaming a CP rewrites clients.client_partner. A niche keeps its enum
--   mapping in niches.legacy_value, so renaming a niche needs no rewrite.
--   The legacy columns never count as a change by themselves (no last_update,
--   no history); the change is logged on client_partner_id / niche_id with
--   from_label / to_label, like status_id.
-- * Views: client_overview.client_partner now comes from client_partners;
--   client_overview gains client_partner_id, niche_id, niche_name (niche keeps
--   its enum type: it is the legacy mirror). am_operation_overview gains
--   client_partner_ids; operational_group_portfolio gains client_partner_id.
-- * RPCs (managers only): import_client_partners(names text[]),
--   import_niches(names text[]) upsert by case-insensitive name and restore
--   archived matches; reorder_client_partners(ids uuid[]),
--   reorder_niches(ids uuid[]) set sort_order in the given order.
--   import_clients accepts client_partner_id / niche_id per row.
--
-- Additive: nothing is dropped. Idempotent where practical (IF NOT EXISTS,
-- backfill only fills NULL ids).

BEGIN;

-- ---------------------------------------------------------------------------
-- Catalog tables
-- ---------------------------------------------------------------------------

-- One spelling for every catalog name: trimmed, inner whitespace collapsed.
CREATE OR REPLACE FUNCTION private.normalize_lookup_name(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT nullif(regexp_replace(btrim(value), '\s+', ' ', 'g'), '') $$;

CREATE TABLE IF NOT EXISTS public.client_partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.niches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  archived_at timestamptz,
  -- The client_niche enum value this niche maps to, for the deprecated
  -- clients.niche mirror. NULL for niches created after 0007.
  legacy_value public.client_niche UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.client_partners IS
  'Client Partners (CPs). Not app users. Managed in Settings; archive instead of delete.';
COMMENT ON TABLE public.niches IS
  'Client niches. Managed in Settings; archive instead of delete.';
COMMENT ON COLUMN public.niches.legacy_value IS
  'Enum value mirrored into the deprecated clients.niche. Internal; not editable from the app.';

CREATE UNIQUE INDEX IF NOT EXISTS client_partners_active_name_unique
  ON public.client_partners (lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS niches_active_name_unique
  ON public.niches (lower(name)) WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION private.normalize_lookup_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.name := private.normalize_lookup_name(NEW.name);
  IF NEW.name IS NULL THEN
    RAISE EXCEPTION 'Name is required.' USING ERRCODE = '23502';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_00_normalize_client_partner ON public.client_partners;
CREATE TRIGGER trg_00_normalize_client_partner
BEFORE INSERT OR UPDATE ON public.client_partners
FOR EACH ROW EXECUTE FUNCTION private.normalize_lookup_row();

DROP TRIGGER IF EXISTS trg_00_normalize_niche ON public.niches;
CREATE TRIGGER trg_00_normalize_niche
BEFORE INSERT OR UPDATE ON public.niches
FOR EACH ROW EXECUTE FUNCTION private.normalize_lookup_row();

-- ---------------------------------------------------------------------------
-- Client columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS client_partner_id uuid REFERENCES public.client_partners(id) ON DELETE RESTRICT;
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS niche_id uuid REFERENCES public.niches(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_clients_client_partner_id ON public.clients (client_partner_id);
CREATE INDEX IF NOT EXISTS idx_clients_niche_id ON public.clients (niche_id);

COMMENT ON COLUMN public.clients.client_partner_id IS
  'Client Partner (CP), canonical. CPs are not app users.';
COMMENT ON COLUMN public.clients.niche_id IS 'Niche, canonical.';
COMMENT ON COLUMN public.clients.client_partner IS
  'DEPRECATED (0007): mirror of client_partners.name for client_partner_id, kept for the published app. Use client_partner_id.';
COMMENT ON COLUMN public.clients.niche IS
  'DEPRECATED (0007): mirror of niches.legacy_value for niche_id, kept for the published app. Use niche_id.';

-- The legacy mirrors never count as a change by themselves (last_update,
-- history); the change is recorded on client_partner_id / niche_id.
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update', 'client_partner', 'niche']::text[] $$;

-- ---------------------------------------------------------------------------
-- Backfill (does not move last_update or write history: data is unchanged)
-- ---------------------------------------------------------------------------

INSERT INTO public.client_partners (name, sort_order)
SELECT s.name, (row_number() OVER (ORDER BY lower(s.name)))::int * 10
FROM (
  SELECT DISTINCT ON (lower(private.normalize_lookup_name(c.client_partner)))
    private.normalize_lookup_name(c.client_partner) AS name
  FROM public.clients c
  WHERE private.normalize_lookup_name(c.client_partner) IS NOT NULL
  ORDER BY lower(private.normalize_lookup_name(c.client_partner)),
    private.normalize_lookup_name(c.client_partner)
) s
WHERE NOT EXISTS (
  SELECT 1 FROM public.client_partners p
  WHERE lower(p.name) = lower(s.name) AND p.archived_at IS NULL
);

INSERT INTO public.niches (name, legacy_value, sort_order)
SELECT e.value::text, e.value, e.ord::int * 10
FROM unnest(enum_range(NULL::public.client_niche)) WITH ORDINALITY AS e(value, ord)
WHERE NOT EXISTS (SELECT 1 FROM public.niches n WHERE n.legacy_value = e.value)
  AND NOT EXISTS (
    SELECT 1 FROM public.niches n WHERE lower(n.name) = lower(e.value::text) AND n.archived_at IS NULL
  );

ALTER TABLE public.clients DISABLE TRIGGER trg_90_touch_client_update;
ALTER TABLE public.clients DISABLE TRIGGER trg_91_capture_client_change_event;

UPDATE public.clients c
SET client_partner_id = p.id,
  client_partner = p.name
FROM public.client_partners p
WHERE c.client_partner_id IS NULL
  AND p.archived_at IS NULL
  AND lower(p.name) = lower(private.normalize_lookup_name(c.client_partner));

UPDATE public.clients c
SET niche_id = n.id
FROM public.niches n
WHERE c.niche_id IS NULL
  AND c.niche IS NOT NULL
  AND n.legacy_value = c.niche;

ALTER TABLE public.clients ENABLE TRIGGER trg_90_touch_client_update;
ALTER TABLE public.clients ENABLE TRIGGER trg_91_capture_client_change_event;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.clients
    WHERE (client_partner_id IS NULL AND private.normalize_lookup_name(client_partner) IS NOT NULL)
       OR (niche_id IS NULL AND niche IS NOT NULL)
  ) THEN
    RAISE EXCEPTION '0007 backfill left clients without client_partner_id / niche_id.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Keep the deprecated columns in sync with the ids (both directions)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.sync_client_lookups()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  partner public.client_partners%ROWTYPE;
  selected_niche public.niches%ROWTYPE;
  wanted text;
  options text;
BEGIN
  -- Client Partner -----------------------------------------------------------
  IF NEW.client_partner_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.client_partner_id IS DISTINCT FROM OLD.client_partner_id) THEN
    SELECT * INTO partner FROM public.client_partners WHERE id = NEW.client_partner_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Client Partner not found.' USING ERRCODE = '23503';
    END IF;
    IF partner.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Client Partner "%" is archived and cannot be newly assigned.', partner.name
        USING ERRCODE = '23514';
    END IF;
    NEW.client_partner := partner.name;
  ELSIF TG_OP = 'UPDATE' AND NEW.client_partner_id IS NULL AND OLD.client_partner_id IS NOT NULL THEN
    NEW.client_partner := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.client_partner IS DISTINCT FROM OLD.client_partner THEN
    -- Legacy path: only the text was written.
    wanted := private.normalize_lookup_name(NEW.client_partner);
    IF wanted IS NULL THEN
      NEW.client_partner_id := NULL;
      NEW.client_partner := NULL;
    ELSE
      -- Same CP as now (e.g. a rename being propagated): keep it even if archived.
      SELECT * INTO partner FROM public.client_partners
      WHERE id = NEW.client_partner_id AND lower(name) = lower(wanted);
      IF NOT FOUND THEN
        SELECT * INTO partner FROM public.client_partners
        WHERE archived_at IS NULL AND lower(name) = lower(wanted);
      END IF;
      IF NOT FOUND THEN
        SELECT string_agg(p.name, ', ' ORDER BY p.sort_order, p.name) INTO options
        FROM public.client_partners p WHERE p.archived_at IS NULL;
        RAISE EXCEPTION 'Client Partner "%" is not in the list. Valid options: %.',
          wanted, coalesce(options, 'none')
          USING ERRCODE = '23503', HINT = 'An admin or manager can add it in Settings.';
      END IF;
      NEW.client_partner_id := partner.id;
      NEW.client_partner := partner.name;
    END IF;
  END IF;

  -- Niche --------------------------------------------------------------------
  IF NEW.niche_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.niche_id IS DISTINCT FROM OLD.niche_id) THEN
    SELECT * INTO selected_niche FROM public.niches WHERE id = NEW.niche_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Niche not found.' USING ERRCODE = '23503';
    END IF;
    IF selected_niche.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Niche "%" is archived and cannot be newly assigned.', selected_niche.name
        USING ERRCODE = '23514';
    END IF;
    NEW.niche := selected_niche.legacy_value;
  ELSIF TG_OP = 'UPDATE' AND NEW.niche_id IS NULL AND OLD.niche_id IS NOT NULL THEN
    NEW.niche := NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.niche IS DISTINCT FROM OLD.niche THEN
    -- Legacy path: only the enum was written.
    IF NEW.niche IS NULL THEN
      NEW.niche_id := NULL;
    ELSE
      SELECT * INTO selected_niche FROM public.niches WHERE legacy_value = NEW.niche;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Niche "%" is not in the list.', NEW.niche USING ERRCODE = '23503';
      END IF;
      IF selected_niche.archived_at IS NOT NULL
         AND selected_niche.id IS DISTINCT FROM NEW.niche_id THEN
        RAISE EXCEPTION 'Niche "%" is archived and cannot be newly assigned.', selected_niche.name
          USING ERRCODE = '23514';
      END IF;
      NEW.niche_id := selected_niche.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_01_sync_client_lookups ON public.clients;
CREATE TRIGGER trg_01_sync_client_lookups
BEFORE INSERT OR UPDATE OF client_partner, client_partner_id, niche, niche_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.sync_client_lookups();

-- Renaming a CP rewrites the deprecated text mirror (no last_update, no history:
-- client_partner is a bookkeeping field).
CREATE OR REPLACE FUNCTION private.propagate_client_partner_name()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.clients SET client_partner = NEW.name
    WHERE client_partner_id = NEW.id AND client_partner IS DISTINCT FROM NEW.name;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_20_propagate_client_partner_name ON public.client_partners;
CREATE TRIGGER trg_20_propagate_client_partner_name
AFTER UPDATE OF name ON public.client_partners
FOR EACH ROW EXECUTE FUNCTION private.propagate_client_partner_name();

-- ---------------------------------------------------------------------------
-- History: CP and niche changes carry readable labels, like status_id
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.capture_client_change_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changes jsonb;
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

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES ('client.updated', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id,
    jsonb_build_object('changes', changes));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_client_lookups(), private.propagate_client_partner_name(),
  private.capture_client_change_event(), private.normalize_lookup_row()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.normalize_lookup_name(text) FROM PUBLIC, anon;
-- normalize_lookup_row runs as the caller and calls normalize_lookup_name.
GRANT EXECUTE ON FUNCTION private.normalize_lookup_name(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS: every active user reads; admins and managers write (like client_statuses)
-- ---------------------------------------------------------------------------

ALTER TABLE public.client_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.niches ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.client_partners, public.niches FROM anon, authenticated;
GRANT SELECT ON public.client_partners, public.niches TO authenticated;
GRANT INSERT (name, sort_order, archived_at) ON public.client_partners, public.niches TO authenticated;
GRANT UPDATE (name, sort_order, archived_at) ON public.client_partners, public.niches TO authenticated;
GRANT ALL ON public.client_partners, public.niches TO service_role;

DROP POLICY IF EXISTS client_partners_select ON public.client_partners;
CREATE POLICY client_partners_select ON public.client_partners
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
DROP POLICY IF EXISTS client_partners_insert ON public.client_partners;
CREATE POLICY client_partners_insert ON public.client_partners
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
DROP POLICY IF EXISTS client_partners_update ON public.client_partners;
CREATE POLICY client_partners_update ON public.client_partners
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));

DROP POLICY IF EXISTS niches_select ON public.niches;
CREATE POLICY niches_select ON public.niches
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
DROP POLICY IF EXISTS niches_insert ON public.niches;
CREATE POLICY niches_insert ON public.niches
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
DROP POLICY IF EXISTS niches_update ON public.niches;
CREATE POLICY niches_update ON public.niches
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));

-- ---------------------------------------------------------------------------
-- Bulk import and reorder RPCs (run as the caller, so RLS applies too)
-- ---------------------------------------------------------------------------

-- Upserts by case-insensitive name. Existing active entry -> 'existing';
-- archived entry with that name -> restored ('restored'); otherwise 'created'.
-- Blank names are ignored; repeated names count once (first spelling wins).
CREATE OR REPLACE FUNCTION public.import_client_partners(names text[])
RETURNS TABLE (id uuid, name text, outcome text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage Client Partners.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(p.sort_order), 0) INTO next_order FROM public.client_partners p;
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
    SELECT p.id INTO found_id FROM public.client_partners p
    WHERE p.archived_at IS NULL AND lower(p.name) = lower(item);
    IF FOUND THEN
      id := found_id; name := item; outcome := 'existing';
      SELECT p.name INTO name FROM public.client_partners p WHERE p.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT p.id INTO found_id FROM public.client_partners p
    WHERE p.archived_at IS NOT NULL AND lower(p.name) = lower(item)
    ORDER BY p.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.client_partners p SET archived_at = NULL WHERE p.id = found_id
      RETURNING p.id, p.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.client_partners (name, sort_order) VALUES (item, next_order)
    RETURNING client_partners.id, client_partners.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.import_niches(names text[])
RETURNS TABLE (id uuid, name text, outcome text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  item text;
  found_id uuid;
  next_order integer;
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage niches.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(n.sort_order), 0) INTO next_order FROM public.niches n;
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
    SELECT n.id INTO found_id FROM public.niches n
    WHERE n.archived_at IS NULL AND lower(n.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT n.name INTO name FROM public.niches n WHERE n.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT n.id INTO found_id FROM public.niches n
    WHERE n.archived_at IS NOT NULL AND lower(n.name) = lower(item)
    ORDER BY n.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.niches n SET archived_at = NULL WHERE n.id = found_id
      RETURNING n.id, n.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.niches (name, sort_order) VALUES (item, next_order)
    RETURNING niches.id, niches.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$$;

-- sort_order = 10, 20, 30... in the order given. Ids not listed keep their order.
CREATE OR REPLACE FUNCTION public.reorder_client_partners(ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage Client Partners.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.client_partners p SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE p.id = o.id AND p.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$$;

CREATE OR REPLACE FUNCTION public.reorder_niches(ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage niches.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.niches n SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE n.id = o.id AND n.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$$;

REVOKE ALL ON FUNCTION public.import_client_partners(text[]), public.import_niches(text[]),
  public.reorder_client_partners(uuid[]), public.reorder_niches(uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_client_partners(text[]), public.import_niches(text[]),
  public.reorder_client_partners(uuid[]), public.reorder_niches(uuid[])
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Views (CREATE OR REPLACE: existing columns keep name and type; new ones appended)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_overview WITH (security_invoker = true) AS
WITH asset_counts AS (
  SELECT a.client_id,
    count(*)::int AS assets_total,
    count(*) FILTER (WHERE a.status = 'Approved')::int AS assets_done,
    count(*) FILTER (WHERE a.status = 'In progress')::int AS assets_in_progress,
    count(*) FILTER (WHERE a.status = 'Sent')::int AS assets_sent,
    count(*) FILTER (WHERE a.status = 'Not approved')::int AS assets_not_approved,
    count(*) FILTER (WHERE a.status = 'Not started')::int AS assets_not_started,
    coalesce(bool_or(a.asset = 'vsl_recorded' AND a.status = 'Approved'), false) AS vsl_recorded,
    max(a.status_changed_at) AS last_asset_update
  FROM public.client_assets a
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
    c.niche,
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
    n.name AS niche_name
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.niches n ON n.id = c.niche_id
  LEFT JOIN asset_counts ac ON ac.client_id = c.id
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
  -- Ordered by urgency. Inactive clients (paused or churned) never need attention.
  SELECT flags.*,
    CASE WHEN flags.is_inactive THEN ARRAY[]::text[] ELSE array_remove(ARRAY[
      CASE WHEN flags.assets_not_approved > 0 THEN 'not_approved' END,
      CASE WHEN coalesce(btrim(flags.missing_from_client), '') <> '' THEN 'waiting_on_client' END,
      CASE WHEN flags.onboarding_form = 'Missing Info' THEN 'onboarding_incomplete' END,
      CASE WHEN flags.ads_live AND flags.mtd_report_count = 0 THEN 'no_report' END,
      CASE WHEN coalesce(btrim(flags.next_step), '') = '' THEN 'no_next_step' END,
      CASE WHEN flags.next_step ~* '\y(wait|waiting|awaiting|pending|blocked|chase|follow[- ]?up)\y'
        THEN 'next_step_waiting' END,
      CASE WHEN flags.is_stalled THEN 'stalled' END
    ], NULL) END AS attention_reasons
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
  niche,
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
  cardinality(attention_reasons) > 0 AS needs_attention,
  (
    CASE WHEN 'not_approved' = ANY (attention_reasons) THEN 2 * assets_not_approved ELSE 0 END
    + CASE WHEN 'waiting_on_client' = ANY (attention_reasons) THEN 2 ELSE 0 END
    + CASE WHEN 'onboarding_incomplete' = ANY (attention_reasons) THEN 1 ELSE 0 END
    + CASE WHEN 'no_report' = ANY (attention_reasons) THEN 2 ELSE 0 END
    + CASE WHEN 'no_next_step' = ANY (attention_reasons) THEN 1 ELSE 0 END
    + CASE WHEN 'next_step_waiting' = ANY (attention_reasons) THEN 1 ELSE 0 END
    + CASE WHEN 'stalled' = ANY (attention_reasons) THEN 2 ELSE 0 END
  )::int AS risk_score,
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
  niche_name
FROM reasons;

COMMENT ON VIEW public.client_overview IS
  'Canonical per-client read model. Every screen and report reads indicators from here; see docs/DATA_MODEL.md.';
COMMENT ON COLUMN public.client_overview.client_partner IS 'Name from client_partners (via client_partner_id).';
COMMENT ON COLUMN public.client_overview.niche IS 'DEPRECATED legacy enum mirror; use niche_id / niche_name.';
COMMENT ON COLUMN public.client_overview.niche_name IS 'Name from niches (via niche_id).';

CREATE OR REPLACE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT o.assigned_am_id AS am_id,
  count(*)::integer AS clients,
  count(*) FILTER (WHERE o.status_behavior = 'Active')::integer AS clients_active,
  count(*) FILTER (WHERE o.status_behavior = 'Onboarding')::integer AS clients_onboarding,
  count(*) FILTER (WHERE o.is_paused AND NOT o.is_churned)::integer AS clients_paused,
  count(*) FILTER (WHERE o.is_churned)::integer AS clients_churn,
  count(*) FILTER (WHERE o.is_building)::integer AS clients_building,
  count(*) FILTER (WHERE o.ads_live)::integer AS clients_live,
  coalesce(sum(o.assets_done) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_done,
  coalesce(sum(o.assets_total) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_total,
  coalesce(sum(o.assets_sent) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_awaiting_approval,
  coalesce(sum(o.assets_not_approved) FILTER (WHERE NOT o.is_inactive), 0)::integer AS assets_not_approved,
  count(*) FILTER (WHERE 'waiting_on_client' = ANY (o.attention_reasons))::integer AS clients_missing_info,
  count(*) FILTER (WHERE o.is_stalled)::integer AS clients_stale,
  count(*) FILTER (WHERE 'no_report' = ANY (o.attention_reasons))::integer AS clients_no_report,
  coalesce(sum(o.ad_tests_live), 0)::integer AS ad_tests_live,
  coalesce(sum(o.mtd_spend) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS spend,
  coalesce(sum(o.mtd_leads) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS leads,
  coalesce(sum(o.mtd_booked_calls) FILTER (WHERE NOT o.is_inactive), 0::numeric) AS booked_calls,
  coalesce(
    array_agg(DISTINCT btrim(o.client_partner) ORDER BY btrim(o.client_partner))
      FILTER (WHERE coalesce(btrim(o.client_partner), '') <> ''),
    ARRAY[]::text[]
  ) AS client_partners,
  coalesce(
    array_agg(DISTINCT o.client_partner_id) FILTER (WHERE o.client_partner_id IS NOT NULL),
    ARRAY[]::uuid[]
  ) AS client_partner_ids
FROM public.client_overview o
WHERE (SELECT private.can_read_all())
GROUP BY o.assigned_am_id;

CREATE OR REPLACE VIEW public.operational_group_portfolio WITH (security_invoker = true) AS
SELECT g.id AS group_id,
  g.name AS group_name,
  g.parent_group_id,
  g.leader_id,
  m.profile_id AS member_id,
  c.id AS client_id,
  cp.name AS client_partner,
  c.client_partner_id
FROM public.operational_groups g
JOIN public.operational_group_memberships m ON m.group_id = g.id
JOIN public.profiles p ON p.id = m.profile_id AND p.is_active
JOIN public.clients c ON c.assigned_am_id = m.profile_id
LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
WHERE g.is_active;

-- ---------------------------------------------------------------------------
-- CSV import: accepts client_partner_id / niche_id per row
-- ---------------------------------------------------------------------------
-- Row keys (all optional except row_number and name): client_partner_id and
-- niche_id (uuid, must exist and not be archived). The legacy keys
-- client_partner (text) and niche (enum label) are still accepted for the
-- published app; trg_01_sync_client_lookups resolves them and rejects unknown
-- names. When both are sent, the id wins.

CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
RETURNS TABLE (source_row integer, client_id uuid, client_name text, business text, outcome text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  actor public.profiles%ROWTYPE;
  item jsonb;
  item_index integer := 0;
  row_value integer;
  assigned_value uuid;
  created_id uuid;
  name_value text;
  business_value text;
  status_value uuid;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF jsonb_typeof(batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The import payload must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(batch) = 0 OR jsonb_array_length(batch) > 500 THEN
    RAISE EXCEPTION 'An import must contain between 1 and 500 clients.' USING ERRCODE = '22023';
  END IF;
  IF octet_length(batch::text) > 5 * 1024 * 1024 THEN
    RAISE EXCEPTION 'The import payload must be 5 MB or smaller.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active THEN
    RAISE EXCEPTION 'Only active users can import clients.' USING ERRCODE = '42501';
  END IF;
  IF actor.role = 'viewer' THEN
    RAISE EXCEPTION 'Viewers have read-only access and cannot import clients.' USING ERRCODE = '42501';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    item_index := item_index + 1;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Import item % must be a JSON object.', item_index USING ERRCODE = '22023';
    END IF;
    IF coalesce(item->>'row_number', '') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Import item % has an invalid row number.', item_index USING ERRCODE = '22023';
    END IF;
    row_value := (item->>'row_number')::integer;
    IF nullif(btrim(item->>'name'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: client name is required.', row_value USING ERRCODE = '23502';
    END IF;
    IF nullif(btrim(item->>'assigned_am_id'), '') IS NULL THEN
      IF NOT actor.is_manager THEN
        RAISE EXCEPTION 'Row %: owner is required.', row_value USING ERRCODE = '23502';
      END IF;
    ELSE
      IF btrim(item->>'assigned_am_id') !~* uuid_pattern THEN
        RAISE EXCEPTION 'Row %: owner is invalid.', row_value USING ERRCODE = '22023';
      END IF;
      assigned_value := btrim(item->>'assigned_am_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role NOT IN ('tech', 'viewer')) THEN
        RAISE EXCEPTION 'Row %: owner is not active.', row_value USING ERRCODE = '23514';
      END IF;
      IF NOT actor.is_manager AND assigned_value <> actor.id THEN
        RAISE EXCEPTION 'You can import clients only into your own portfolio.' USING ERRCODE = '42501';
      END IF;
    END IF;
    IF nullif(btrim(item->>'client_partner_id'), '') IS NOT NULL THEN
      IF btrim(item->>'client_partner_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.client_partners p
           WHERE p.id = btrim(item->>'client_partner_id')::uuid AND p.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: Client Partner is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'niche_id'), '') IS NOT NULL THEN
      IF btrim(item->>'niche_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.niches n
           WHERE n.id = btrim(item->>'niche_id')::uuid AND n.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: niche is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
        nullif(btrim(item->>'niche'), '')::public.client_niche,
        nullif(btrim(item->>'status'), '')::public.client_status,
        nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
        nullif(btrim(item->>'close_model'), '')::public.close_model,
        nullif(btrim(item->>'phase'), '')::public.client_phase,
        nullif(btrim(item->>'ticket'), '')::numeric,
        nullif(btrim(item->>'monthly_ad_budget'), '')::numeric;
    EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
      RAISE EXCEPTION 'Row %: invalid value (%).', row_value, SQLERRM USING ERRCODE = '22023';
    END;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(batch) AS e(item) GROUP BY (e.item->>'row_number')::integer HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'The import payload contains repeated row numbers.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(batch) AS e(item)
    GROUP BY lower(btrim(e.item->>'name')), lower(btrim(coalesce(e.item->>'business', '')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload repeats the same client and business.' USING ERRCODE = '23505';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch) ORDER BY (value->>'row_number')::integer
  LOOP
    row_value := (item->>'row_number')::integer;
    name_value := btrim(item->>'name');
    business_value := nullif(btrim(item->>'business'), '');
    created_id := NULL;
    -- The CSV carries a status behavior; it maps to that behavior's default catalog status.
    SELECT s.id INTO status_value FROM public.client_statuses s
    WHERE s.is_default
      AND s.behavior = coalesce(nullif(btrim(item->>'status'), '')::public.client_status, 'Onboarding');
    IF status_value IS NULL THEN
      RAISE EXCEPTION 'Row %: no default catalog status for this status.', row_value USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.clients (
      name, business, assigned_am_id, client_partner_id, client_partner, niche_id, niche, offer,
      status_id, onboarding_form, ticket, close_model, monthly_ad_budget, crm, website_platform,
      ad_account_id, phase, missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner_id'), '')::uuid,
      nullif(btrim(item->>'client_partner'), ''),
      nullif(btrim(item->>'niche_id'), '')::uuid,
      CASE WHEN nullif(btrim(item->>'niche_id'), '') IS NULL
        THEN nullif(btrim(item->>'niche'), '')::public.client_niche END,
      nullif(btrim(item->>'offer'), '')::public.client_offer,
      status_value,
      nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
      nullif(btrim(item->>'ticket'), '')::numeric,
      nullif(btrim(item->>'close_model'), '')::public.close_model,
      nullif(btrim(item->>'monthly_ad_budget'), '')::numeric,
      nullif(btrim(item->>'crm'), ''),
      nullif(btrim(item->>'website_platform'), ''),
      nullif(btrim(item->>'ad_account_id'), ''),
      coalesce(nullif(btrim(item->>'phase'), '')::public.client_phase, 'Onboarding'),
      nullif(btrim(item->>'missing_from_client'), ''),
      nullif(btrim(item->>'next_step'), ''),
      nullif(btrim(item->>'links'), ''),
      nullif(btrim(item->>'notes'), '')
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO created_id;
    source_row := row_value;
    client_id := created_id;
    client_name := name_value;
    business := business_value;
    outcome := CASE WHEN created_id IS NULL THEN 'skipped_duplicate' ELSE 'created' END;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.import_clients(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Realtime: catalog edits refresh every open tab
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  table_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH table_name IN ARRAY ARRAY['client_partners', 'niches']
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

-- Verification (read-only):
-- SELECT name, sort_order, archived_at FROM public.client_partners ORDER BY sort_order;  -- 4 rows
-- SELECT name, legacy_value, sort_order FROM public.niches ORDER BY sort_order;          -- 6 rows
-- SELECT c.client_partner, p.name, c.niche, n.name
--   FROM public.clients c
--   LEFT JOIN public.client_partners p ON p.id = c.client_partner_id
--   LEFT JOIN public.niches n ON n.id = c.niche_id;   -- names equal; ids set on every non-null value
-- SELECT client_partner, client_partner_id, niche, niche_id, niche_name FROM public.client_overview;
-- SELECT count(*) FROM public.activity_events WHERE created_at > now() - interval '5 minutes';  -- 0 from the backfill
