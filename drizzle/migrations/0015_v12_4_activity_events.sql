-- Media Buying Hub V12.4 — immutable operational activity events
--
-- Apply after 0014_v11_3_client_import.sql. The client trigger covers manual
-- creation, CSV import and every real assignment change through one atomic path.
-- Existing clients are intentionally not backfilled: an audit log must not invent
-- events or timestamps for actions that happened before the log existed.

BEGIN;

CREATE TABLE public.activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  actor_id uuid,
  recipient_id uuid,
  client_id uuid,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT activity_events_event_type_format
    CHECK (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  CONSTRAINT activity_events_subject_type_format
    CHECK (subject_type ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT activity_events_payload_object
    CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT activity_events_payload_size
    CHECK (octet_length(payload::text) <= 16384)
);

-- Audit identifiers deliberately have no foreign keys. Deleting a user or client
-- must not rewrite or delete historical events; future readers can still use the
-- stored UUID and payload even when the source row no longer exists.
CREATE INDEX idx_activity_events_created_at
  ON public.activity_events (created_at DESC, id DESC);
CREATE INDEX idx_activity_events_client
  ON public.activity_events (client_id, created_at DESC)
  WHERE client_id IS NOT NULL;
CREATE INDEX idx_activity_events_recipient
  ON public.activity_events (recipient_id, created_at DESC)
  WHERE recipient_id IS NOT NULL;
CREATE INDEX idx_activity_events_type
  ON public.activity_events (event_type, created_at DESC);

ALTER TABLE public.activity_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.activity_events FROM PUBLIC;
REVOKE ALL ON TABLE public.activity_events FROM anon;
REVOKE ALL ON TABLE public.activity_events FROM authenticated;
GRANT SELECT ON TABLE public.activity_events TO authenticated;
GRANT ALL ON TABLE public.activity_events TO service_role;

-- Managers see the company timeline. An AM sees events for the current portfolio
-- and events explicitly directed to them. recipient_id preserves the latter even
-- after the client is reassigned to someone else.
CREATE POLICY "authorized users can read activity events" ON public.activity_events
  FOR SELECT TO authenticated
  USING (
    public.is_active_user()
    AND (
      public.is_manager()
      OR recipient_id = auth.uid()
      OR (client_id IS NOT NULL AND public.can_access_client(client_id))
    )
  );

CREATE OR REPLACE FUNCTION public.prevent_activity_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Activity events are immutable.'
    USING ERRCODE = '55000';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_activity_event_mutation() FROM PUBLIC;

CREATE TRIGGER trg_prevent_activity_event_mutation
BEFORE UPDATE OR DELETE ON public.activity_events
FOR EACH ROW EXECUTE FUNCTION public.prevent_activity_event_mutation();

CREATE OR REPLACE FUNCTION public.capture_client_assignment_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  event_name text;
  event_actor_id uuid;
  previous_assigned_am_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_am_id IS NULL THEN
      RETURN NEW;
    END IF;
    event_name := 'client.assigned';
    previous_assigned_am_id := NULL;
  ELSE
    IF OLD.assigned_am_id IS NOT DISTINCT FROM NEW.assigned_am_id THEN
      RETURN NEW;
    END IF;

    previous_assigned_am_id := OLD.assigned_am_id;
    event_name := CASE
      WHEN OLD.assigned_am_id IS NULL THEN 'client.assigned'
      WHEN NEW.assigned_am_id IS NULL THEN 'client.unassigned'
      ELSE 'client.reassigned'
    END;
  END IF;

  -- service_role maintenance has no authenticated profile and is recorded with a
  -- null actor rather than fabricating an identity.
  SELECT p.id
  INTO event_actor_id
  FROM public.profiles p
  WHERE p.id = auth.uid();

  INSERT INTO public.activity_events (
    event_type,
    actor_id,
    recipient_id,
    client_id,
    subject_type,
    subject_id,
    payload
  ) VALUES (
    event_name,
    event_actor_id,
    coalesce(NEW.assigned_am_id, previous_assigned_am_id),
    NEW.id,
    'client',
    NEW.id,
    jsonb_build_object(
      'previous_assigned_am_id', previous_assigned_am_id,
      'assigned_am_id', NEW.assigned_am_id
    )
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_client_assignment_event() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_capture_client_assignment_event ON public.clients;
CREATE TRIGGER trg_capture_client_assignment_event
AFTER INSERT OR UPDATE OF assigned_am_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.capture_client_assignment_event();

COMMENT ON TABLE public.activity_events IS
  'Immutable operational event log. Writes are performed only by controlled triggers or service-role processes.';
COMMENT ON COLUMN public.activity_events.recipient_id IS
  'User directly concerned by the event; preserves their access after portfolio reassignment.';

COMMIT;

SELECT
  to_regclass('public.activity_events') IS NOT NULL AS activity_events_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.clients'::regclass
      AND tgname = 'trg_capture_client_assignment_event'
      AND NOT tgisinternal
  ) AS assignment_trigger_ready,
  has_table_privilege('authenticated', 'public.activity_events', 'SELECT')
    AS authenticated_can_read,
  NOT has_table_privilege('authenticated', 'public.activity_events', 'INSERT')
    AS authenticated_cannot_insert,
  NOT has_table_privilege('authenticated', 'public.activity_events', 'UPDATE')
    AS authenticated_cannot_update,
  NOT has_table_privilege('authenticated', 'public.activity_events', 'DELETE')
    AS authenticated_cannot_delete;
