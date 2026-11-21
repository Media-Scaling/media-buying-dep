-- 0003 — last_update on every change, full change history, realtime
--
-- * clients.last_update moves whenever any client field changes (except the
--   bookkeeping columns) or any asset of the client changes status, link or
--   notes.
-- * Every change is written to activity_events with who (actor_id), what
--   (event type, field) and old -> new:
--     client.created, client.updated {changes: {field: {from, to}}},
--     client.deleted, asset.updated {asset, changes: {...}}.
--   client.updated replaces the old client.phase_changed event (phase is now
--   one of the changed fields). Assignment events are unchanged.
-- * clients, client_assets, ad_tests, performance_reports and client_statuses
--   join the supabase_realtime publication so every open tab refreshes. RLS
--   still decides which rows each subscriber receives.

BEGIN;

-- Fields that never count as a change by themselves.
CREATE OR REPLACE FUNCTION private.client_bookkeeping_fields()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$ SELECT ARRAY['id', 'created_at', 'updated_at', 'last_update', 'status']::text[] $$;
-- clients.status is the catalog behavior mirrored from status_id until 0004
-- drops it; the change is recorded on status_id.

-- Shortens long text values so one event stays far below the payload limit.
CREATE OR REPLACE FUNCTION private.audit_value(value jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN jsonb_typeof(value) = 'string' AND char_length(value #>> '{}') > 400
      THEN to_jsonb(left(value #>> '{}', 400) || '…')
    ELSE value
  END
$$;

-- { field: {from, to} } for every field that differs, minus the excluded ones.
CREATE OR REPLACE FUNCTION private.jsonb_changes(old_row jsonb, new_row jsonb, excluded text[])
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT coalesce(
    jsonb_object_agg(
      n.key,
      jsonb_build_object('from', private.audit_value(o.value), 'to', private.audit_value(n.value))
    ),
    '{}'::jsonb
  )
  FROM jsonb_each(new_row) n
  JOIN jsonb_each(old_row) o ON o.key = n.key
  WHERE n.key <> ALL (excluded)
    AND n.value IS DISTINCT FROM o.value
$$;

-- ---------------------------------------------------------------------------
-- last_update
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.touch_client_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.last_update IS NOT DISTINCT FROM OLD.last_update
     AND private.jsonb_changes(to_jsonb(OLD), to_jsonb(NEW), private.client_bookkeeping_fields()) <> '{}'::jsonb THEN
    NEW.last_update := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.touch_client_from_asset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.link IS DISTINCT FROM OLD.link
     OR NEW.notes IS DISTINCT FROM OLD.notes THEN
    UPDATE public.clients SET last_update = now() WHERE id = NEW.client_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_90_touch_client_from_asset ON public.client_assets;
CREATE TRIGGER trg_90_touch_client_from_asset
AFTER UPDATE OF status, link, notes ON public.client_assets
FOR EACH ROW EXECUTE FUNCTION private.touch_client_from_asset();

-- ---------------------------------------------------------------------------
-- History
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

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES ('client.updated', actor, NEW.assigned_am_id, NEW.id, 'client', NEW.id,
    jsonb_build_object('changes', changes));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.capture_client_asset_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  changes jsonb;
BEGIN
  changes := private.jsonb_changes(
    jsonb_build_object('status', OLD.status, 'link', OLD.link, 'notes', OLD.notes),
    jsonb_build_object('status', NEW.status, 'link', NEW.link, 'notes', NEW.notes),
    ARRAY[]::text[]
  );
  IF changes = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload)
  VALUES (
    'asset.updated',
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    (SELECT c.assigned_am_id FROM public.clients c WHERE c.id = NEW.client_id),
    NEW.client_id, 'client_asset', NEW.id,
    jsonb_build_object('asset', NEW.asset, 'changes', changes)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_capture_client_phase_event ON public.clients;
DROP FUNCTION IF EXISTS private.capture_client_phase_event();

DROP TRIGGER IF EXISTS trg_91_capture_client_change_event ON public.clients;
CREATE TRIGGER trg_91_capture_client_change_event
AFTER INSERT OR UPDATE OR DELETE ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.capture_client_change_event();

DROP TRIGGER IF EXISTS trg_91_capture_client_asset_event ON public.client_assets;
CREATE TRIGGER trg_91_capture_client_asset_event
AFTER UPDATE OF status, link, notes ON public.client_assets
FOR EACH ROW EXECUTE FUNCTION private.capture_client_asset_event();

REVOKE ALL ON FUNCTION private.client_bookkeeping_fields(), private.audit_value(jsonb),
  private.jsonb_changes(jsonb, jsonb, text[]), private.capture_client_change_event(),
  private.capture_client_asset_event(), private.touch_client_update(),
  private.touch_client_from_asset()
  FROM PUBLIC, anon, authenticated;
-- touch_client_update runs as the caller (it only edits NEW), so the pure
-- helpers it calls must stay executable by authenticated users.
GRANT EXECUTE ON FUNCTION private.client_bookkeeping_fields(), private.audit_value(jsonb),
  private.jsonb_changes(jsonb, jsonb, text[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  table_name text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH table_name IN ARRAY ARRAY['clients', 'client_assets', 'ad_tests', 'performance_reports', 'client_statuses']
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

COMMENT ON COLUMN public.clients.last_update IS
  'Touched automatically when any client field or any of its assets (status, link, notes) changes.';

COMMIT;

-- Verification (read-only):
-- SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';
-- SELECT tgname FROM pg_trigger WHERE tgrelid IN ('public.clients'::regclass, 'public.client_assets'::regclass) AND NOT tgisinternal;
