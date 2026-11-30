-- 0012 — Close Model and CRM become admin-managed lists (backlog C4, C5)
--
-- Requires 0011. Additive only: nothing is dropped or renamed.
--
-- * public.close_models and public.crms: catalogs managed in Settings by admins
--   and managers, same shape and rules as public.niches (0007, minus
--   legacy_value, which 0010 dropped): name (unique case-insensitively among
--   non-archived rows, normalized by trg_00_normalize_*), sort_order,
--   archived_at, created_at, updated_at. Every active user reads; only
--   private.is_manager() writes. Archive instead of delete.
-- * Seeds (sort_order 10, 20, ...):
--     close_models: Application, Webinar, VSL, Challenge, Workshop, DM / Chat
--     crms:         GoHighLevel, HubSpot, Salesforce, Close
-- * clients.close_model_id -> close_models and clients.crm_id -> crms (nullable,
--   indexed). Backfill: a client whose crm text is "hubspot" (any case) gets the
--   HubSpot id. No client has a close_model value, so nothing to backfill there.
--   The backfill does not move last_update or write history (data is unchanged),
--   as in 0007.
-- * trg_01_check_client_lookups / private.check_client_lookups(): an archived
--   close model or CRM stays on the clients that already have it but cannot be
--   newly assigned (error 23514, same message style as CP and niche).
-- * History: close_model_id / crm_id changes carry from_label / to_label, like
--   niche_id. The bookkeeping list is unchanged (the new ids are real changes).
-- * RPCs (managers only, run as the caller so RLS applies too):
--     import_close_models(names text[]) / import_crms(names text[])
--       RETURNS TABLE (id uuid, name text, outcome text)  -- created | restored | existing
--     reorder_close_models(ids uuid[]) / reorder_crms(ids uuid[]) RETURNS void
-- * client_overview: CREATE OR REPLACE appends close_model_id, close_model_name,
--   crm_id, crm_name at the end. Every existing column keeps its name, type and
--   position, so the dependents (am_operation_overview,
--   portfolio_performance_month_to_date) and the grants stay as they are and do
--   not need to be dropped and recreated.
-- * import_clients(jsonb): accepts close_model_id / crm_id per row (uuid, must
--   exist and not be archived), like niche_id. The legacy close_model (enum
--   label) and crm (text) keys are still accepted and still written to the old
--   columns.
-- * Realtime: close_models and crms join the supabase_realtime publication.
--
-- Kept for now: clients.close_model (enum public.close_model) and clients.crm
-- (text) are untouched and not synced with the ids. A later destructive
-- migration drops them, only with Jesiel's OK.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Catalog tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.close_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.close_models IS
  'Client close models (how the client closes sales). Managed in Settings; archive instead of delete.';
COMMENT ON TABLE public.crms IS
  'Client CRMs. Managed in Settings; archive instead of delete.';

CREATE UNIQUE INDEX IF NOT EXISTS close_models_active_name_unique
  ON public.close_models (lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crms_active_name_unique
  ON public.crms (lower(name)) WHERE archived_at IS NULL;

DROP TRIGGER IF EXISTS trg_00_normalize_close_model ON public.close_models;
CREATE TRIGGER trg_00_normalize_close_model
BEFORE INSERT OR UPDATE ON public.close_models
FOR EACH ROW EXECUTE FUNCTION private.normalize_lookup_row();

DROP TRIGGER IF EXISTS trg_00_normalize_crm ON public.crms;
CREATE TRIGGER trg_00_normalize_crm
BEFORE INSERT OR UPDATE ON public.crms
FOR EACH ROW EXECUTE FUNCTION private.normalize_lookup_row();

-- Seeds (skipped when an active entry with the same name already exists).
INSERT INTO public.close_models (name, sort_order)
SELECT s.name, s.ord::int * 10
FROM unnest(ARRAY['Application', 'Webinar', 'VSL', 'Challenge', 'Workshop', 'DM / Chat'])
  WITH ORDINALITY AS s(name, ord)
WHERE NOT EXISTS (
  SELECT 1 FROM public.close_models m WHERE lower(m.name) = lower(s.name) AND m.archived_at IS NULL
);

INSERT INTO public.crms (name, sort_order)
SELECT s.name, s.ord::int * 10
FROM unnest(ARRAY['GoHighLevel', 'HubSpot', 'Salesforce', 'Close'])
  WITH ORDINALITY AS s(name, ord)
WHERE NOT EXISTS (
  SELECT 1 FROM public.crms r WHERE lower(r.name) = lower(s.name) AND r.archived_at IS NULL
);

-- ---------------------------------------------------------------------------
-- 2. Client columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS close_model_id uuid REFERENCES public.close_models(id) ON DELETE RESTRICT;
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS crm_id uuid REFERENCES public.crms(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_clients_close_model_id ON public.clients (close_model_id);
CREATE INDEX IF NOT EXISTS idx_clients_crm_id ON public.clients (crm_id);

COMMENT ON COLUMN public.clients.close_model_id IS 'Close model, canonical (0012).';
COMMENT ON COLUMN public.clients.crm_id IS 'CRM, canonical (0012).';
COMMENT ON COLUMN public.clients.close_model IS
  'DEPRECATED (0012): old enum, not synced with close_model_id. Use close_model_id. To be dropped.';
COMMENT ON COLUMN public.clients.crm IS
  'DEPRECATED (0012): old free text, not synced with crm_id. Use crm_id. To be dropped.';

-- Backfill (does not move last_update or write history: data is unchanged).
ALTER TABLE public.clients DISABLE TRIGGER trg_90_touch_client_update;
ALTER TABLE public.clients DISABLE TRIGGER trg_91_capture_client_change_event;

UPDATE public.clients c
SET crm_id = r.id
FROM public.crms r
WHERE c.crm_id IS NULL
  AND r.archived_at IS NULL
  AND lower(r.name) = 'hubspot'
  AND lower(private.normalize_lookup_name(c.crm)) = 'hubspot';

ALTER TABLE public.clients ENABLE TRIGGER trg_90_touch_client_update;
ALTER TABLE public.clients ENABLE TRIGGER trg_91_capture_client_change_event;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.clients
    WHERE crm_id IS NULL AND lower(private.normalize_lookup_name(crm)) = 'hubspot'
  ) THEN
    RAISE EXCEPTION '0012 backfill left a HubSpot client without crm_id.';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Archived entries cannot be newly assigned
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.check_client_lookups()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  archived_name text;
BEGIN
  IF NEW.client_partner_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.client_partner_id IS DISTINCT FROM OLD.client_partner_id) THEN
    SELECT p.name INTO archived_name FROM public.client_partners p
    WHERE p.id = NEW.client_partner_id AND p.archived_at IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'Client Partner "%" is archived and cannot be newly assigned.', archived_name
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.niche_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.niche_id IS DISTINCT FROM OLD.niche_id) THEN
    SELECT n.name INTO archived_name FROM public.niches n
    WHERE n.id = NEW.niche_id AND n.archived_at IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'Niche "%" is archived and cannot be newly assigned.', archived_name
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.close_model_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.close_model_id IS DISTINCT FROM OLD.close_model_id) THEN
    SELECT m.name INTO archived_name FROM public.close_models m
    WHERE m.id = NEW.close_model_id AND m.archived_at IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'Close model "%" is archived and cannot be newly assigned.', archived_name
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.crm_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.crm_id IS DISTINCT FROM OLD.crm_id) THEN
    SELECT r.name INTO archived_name FROM public.crms r
    WHERE r.id = NEW.crm_id AND r.archived_at IS NOT NULL;
    IF FOUND THEN
      RAISE EXCEPTION 'CRM "%" is archived and cannot be newly assigned.', archived_name
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.check_client_lookups() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_01_check_client_lookups ON public.clients;
CREATE TRIGGER trg_01_check_client_lookups
BEFORE INSERT OR UPDATE OF client_partner_id, niche_id, close_model_id, crm_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.check_client_lookups();

-- ---------------------------------------------------------------------------
-- 4. History: close model and CRM changes carry readable labels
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

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES ('client.updated', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id,
    jsonb_build_object('changes', changes));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.capture_client_change_event() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. RLS: every active user reads; admins and managers write (like niches)
-- ---------------------------------------------------------------------------

ALTER TABLE public.close_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crms ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.close_models, public.crms FROM anon, authenticated;
GRANT SELECT ON public.close_models, public.crms TO authenticated;
GRANT INSERT (name, sort_order, archived_at) ON public.close_models, public.crms TO authenticated;
GRANT UPDATE (name, sort_order, archived_at) ON public.close_models, public.crms TO authenticated;
GRANT ALL ON public.close_models, public.crms TO service_role;

DROP POLICY IF EXISTS close_models_select ON public.close_models;
CREATE POLICY close_models_select ON public.close_models
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
DROP POLICY IF EXISTS close_models_insert ON public.close_models;
CREATE POLICY close_models_insert ON public.close_models
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
DROP POLICY IF EXISTS close_models_update ON public.close_models;
CREATE POLICY close_models_update ON public.close_models
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));

DROP POLICY IF EXISTS crms_select ON public.crms;
CREATE POLICY crms_select ON public.crms
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
DROP POLICY IF EXISTS crms_insert ON public.crms;
CREATE POLICY crms_insert ON public.crms
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
DROP POLICY IF EXISTS crms_update ON public.crms;
CREATE POLICY crms_update ON public.crms
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));

-- ---------------------------------------------------------------------------
-- 6. Bulk import and reorder RPCs (run as the caller, so RLS applies too)
-- ---------------------------------------------------------------------------

-- Upserts by case-insensitive name. Existing active entry -> 'existing';
-- archived entry with that name -> restored ('restored'); otherwise 'created'.
-- Blank names are ignored; repeated names count once (first spelling wins).
CREATE OR REPLACE FUNCTION public.import_close_models(names text[])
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
    RAISE EXCEPTION 'Only admins and managers can manage close models.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(m.sort_order), 0) INTO next_order FROM public.close_models m;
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
    SELECT m.id INTO found_id FROM public.close_models m
    WHERE m.archived_at IS NULL AND lower(m.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT m.name INTO name FROM public.close_models m WHERE m.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT m.id INTO found_id FROM public.close_models m
    WHERE m.archived_at IS NOT NULL AND lower(m.name) = lower(item)
    ORDER BY m.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.close_models m SET archived_at = NULL WHERE m.id = found_id
      RETURNING m.id, m.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.close_models (name, sort_order) VALUES (item, next_order)
    RETURNING close_models.id, close_models.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.import_crms(names text[])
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
    RAISE EXCEPTION 'Only admins and managers can manage CRMs.' USING ERRCODE = '42501';
  END IF;
  IF names IS NULL OR cardinality(names) = 0 OR cardinality(names) > 500 THEN
    RAISE EXCEPTION 'Send between 1 and 500 names.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(max(r.sort_order), 0) INTO next_order FROM public.crms r;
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
    SELECT r.id INTO found_id FROM public.crms r
    WHERE r.archived_at IS NULL AND lower(r.name) = lower(item);
    IF FOUND THEN
      id := found_id; outcome := 'existing';
      SELECT r.name INTO name FROM public.crms r WHERE r.id = found_id;
      RETURN NEXT;
      CONTINUE;
    END IF;
    SELECT r.id INTO found_id FROM public.crms r
    WHERE r.archived_at IS NOT NULL AND lower(r.name) = lower(item)
    ORDER BY r.archived_at DESC LIMIT 1;
    IF FOUND THEN
      UPDATE public.crms r SET archived_at = NULL WHERE r.id = found_id
      RETURNING r.id, r.name INTO id, name;
      outcome := 'restored';
      RETURN NEXT;
      CONTINUE;
    END IF;
    next_order := next_order + 10;
    INSERT INTO public.crms (name, sort_order) VALUES (item, next_order)
    RETURNING crms.id, crms.name INTO id, name;
    outcome := 'created';
    RETURN NEXT;
  END LOOP;
END;
$$;

-- sort_order = 10, 20, 30... in the order given. Ids not listed keep their order.
CREATE OR REPLACE FUNCTION public.reorder_close_models(ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage close models.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.close_models m SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE m.id = o.id AND m.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$$;

CREATE OR REPLACE FUNCTION public.reorder_crms(ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_manager() THEN
    RAISE EXCEPTION 'Only admins and managers can manage CRMs.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.crms r SET sort_order = o.ord::int * 10
  FROM unnest(ids) WITH ORDINALITY AS o(id, ord)
  WHERE r.id = o.id AND r.sort_order IS DISTINCT FROM o.ord::int * 10;
END;
$$;

REVOKE ALL ON FUNCTION public.import_close_models(text[]), public.import_crms(text[]),
  public.reorder_close_models(uuid[]), public.reorder_crms(uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_close_models(text[]), public.import_crms(text[]),
  public.reorder_close_models(uuid[]), public.reorder_crms(uuid[])
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. client_overview: four columns appended (0010 definition otherwise)
-- ---------------------------------------------------------------------------
-- CREATE OR REPLACE keeps every existing column (name, type, position), so the
-- dependent views and the grants are untouched.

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
    cr.name AS crm_name
  FROM public.clients c
  JOIN public.client_statuses s ON s.id = c.status_id
  LEFT JOIN public.client_partners cp ON cp.id = c.client_partner_id
  LEFT JOIN public.niches n ON n.id = c.niche_id
  LEFT JOIN public.close_models cm ON cm.id = c.close_model_id
  LEFT JOIN public.crms cr ON cr.id = c.crm_id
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
  crm_name
FROM reasons;

COMMENT ON VIEW public.client_overview IS
  'Canonical per-client read model. Every screen and report reads indicators from here; see docs/DATA_MODEL.md.';
COMMENT ON COLUMN public.client_overview.client_partner IS 'Name from client_partners (via client_partner_id).';
COMMENT ON COLUMN public.client_overview.niche_name IS 'Name from niches (via niche_id).';
COMMENT ON COLUMN public.client_overview.close_model_name IS 'Name from close_models (via close_model_id).';
COMMENT ON COLUMN public.client_overview.crm_name IS 'Name from crms (via crm_id).';
COMMENT ON COLUMN public.client_overview.close_model IS 'DEPRECATED (0012): old enum; use close_model_id / close_model_name.';
COMMENT ON COLUMN public.client_overview.crm IS 'DEPRECATED (0012): old free text; use crm_id / crm_name.';

-- Same grants as 0010 (CREATE OR REPLACE keeps them; restated for clarity).
REVOKE ALL ON public.client_overview FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_overview TO authenticated;
GRANT ALL ON public.client_overview TO service_role;

-- ---------------------------------------------------------------------------
-- 8. CSV import: close_model_id / crm_id per row
-- ---------------------------------------------------------------------------
-- Row keys (all optional except row_number and name): client_partner_id,
-- niche_id, close_model_id and crm_id (uuid, must exist and not be archived).
-- client_partner or niche text without the id is rejected. The legacy
-- close_model (enum label) and crm (text) keys are still accepted and written to
-- the deprecated columns.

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
    IF nullif(btrim(item->>'client_partner'), '') IS NOT NULL
       AND nullif(btrim(item->>'client_partner_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: send client_partner_id (an id from the Client Partner list), not a name.', row_value
        USING ERRCODE = '22023';
    END IF;
    IF nullif(btrim(item->>'niche'), '') IS NOT NULL
       AND nullif(btrim(item->>'niche_id'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: send niche_id (an id from the niche list), not a name.', row_value
        USING ERRCODE = '22023';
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
    IF nullif(btrim(item->>'close_model_id'), '') IS NOT NULL THEN
      IF btrim(item->>'close_model_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.close_models m
           WHERE m.id = btrim(item->>'close_model_id')::uuid AND m.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: close model is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    IF nullif(btrim(item->>'crm_id'), '') IS NOT NULL THEN
      IF btrim(item->>'crm_id') !~* uuid_pattern
         OR NOT EXISTS (
           SELECT 1 FROM public.crms r
           WHERE r.id = btrim(item->>'crm_id')::uuid AND r.archived_at IS NULL
         ) THEN
        RAISE EXCEPTION 'Row %: CRM is not in the list or is archived.', row_value USING ERRCODE = '23503';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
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
      name, business, assigned_am_id, client_partner_id, niche_id, close_model_id, crm_id, offer,
      status_id, onboarding_form, ticket, close_model, monthly_ad_budget, crm, website_platform,
      ad_account_id, phase, missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner_id'), '')::uuid,
      nullif(btrim(item->>'niche_id'), '')::uuid,
      nullif(btrim(item->>'close_model_id'), '')::uuid,
      nullif(btrim(item->>'crm_id'), '')::uuid,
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
-- 9. Realtime: catalog edits refresh every open tab
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  table_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH table_name IN ARRAY ARRAY['close_models', 'crms']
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
-- SELECT name, sort_order FROM public.close_models ORDER BY sort_order;  -- 6 rows
-- SELECT name, sort_order FROM public.crms ORDER BY sort_order;          -- 4 rows
-- SELECT c.crm, r.name FROM public.clients c LEFT JOIN public.crms r ON r.id = c.crm_id
--   WHERE c.crm IS NOT NULL;                                             -- Hubspot | HubSpot
-- SELECT close_model_id, close_model_name, crm_id, crm_name FROM public.client_overview;
