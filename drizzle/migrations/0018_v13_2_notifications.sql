-- Media Buying Hub V13.2 — in-app assignment notifications
--
-- Notifications are derived from the immutable activity event log. The client
-- never inserts notification content and can update only its own read_at field.

BEGIN;

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL,
  event_id uuid NOT NULL,
  type text NOT NULL,
  client_id uuid,
  title text NOT NULL,
  body text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_type_format
    CHECK (type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  CONSTRAINT notifications_title_size
    CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT notifications_body_size
    CHECK (char_length(body) BETWEEN 1 AND 1000),
  CONSTRAINT notifications_event_recipient_type_unique
    UNIQUE (event_id, recipient_id, type)
);

CREATE INDEX idx_notifications_recipient_created
  ON public.notifications (recipient_id, created_at DESC, id DESC);
CREATE INDEX idx_notifications_recipient_unread
  ON public.notifications (recipient_id, created_at DESC, id DESC)
  WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notifications FROM PUBLIC;
REVOKE ALL ON TABLE public.notifications FROM anon;
REVOKE ALL ON TABLE public.notifications FROM authenticated;
GRANT SELECT ON TABLE public.notifications TO authenticated;
GRANT UPDATE (read_at) ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;

CREATE POLICY "users can read their own notifications" ON public.notifications
  FOR SELECT TO authenticated
  USING (
    public.is_active_user()
    AND recipient_id = auth.uid()
  );

CREATE POLICY "users can update their own notification state" ON public.notifications
  FOR UPDATE TO authenticated
  USING (
    public.is_active_user()
    AND recipient_id = auth.uid()
  )
  WITH CHECK (
    public.is_active_user()
    AND recipient_id = auth.uid()
  );

CREATE OR REPLACE FUNCTION public.protect_notification_content()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Notifications cannot be deleted.'
      USING ERRCODE = '55000';
  END IF;

  IF (to_jsonb(NEW) - 'read_at') IS DISTINCT FROM (to_jsonb(OLD) - 'read_at') THEN
    RAISE EXCEPTION 'Only notification read_at can be updated.'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_notification_content() FROM PUBLIC;

CREATE TRIGGER trg_protect_notification_content
BEFORE UPDATE OR DELETE ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.protect_notification_content();

CREATE OR REPLACE FUNCTION public.create_assignment_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.event_type NOT IN ('client.assigned', 'client.reassigned')
    OR NEW.recipient_id IS NULL
    OR NEW.actor_id IS NOT DISTINCT FROM NEW.recipient_id
  THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    event_id,
    type,
    client_id,
    title,
    body,
    created_at
  ) VALUES (
    NEW.recipient_id,
    NEW.id,
    'client.assignment',
    NEW.client_id,
    CASE
      WHEN NEW.event_type = 'client.reassigned' THEN 'Client reassigned to you'
      ELSE 'New client assigned to you'
    END,
    'A client has entered your portfolio. Open the notification to review the account.',
    NEW.created_at
  )
  ON CONFLICT (event_id, recipient_id, type) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_assignment_notification() FROM PUBLIC;

CREATE TRIGGER trg_create_assignment_notification
AFTER INSERT ON public.activity_events
FOR EACH ROW EXECUTE FUNCTION public.create_assignment_notification();

COMMENT ON TABLE public.notifications IS
  'Persistent in-app inbox generated from trusted operational events.';
COMMENT ON COLUMN public.notifications.body IS
  'Neutral copy: client details are resolved through current RLS access at read time.';

COMMIT;

SELECT
  to_regclass('public.notifications') IS NOT NULL AS notifications_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.activity_events'::regclass
      AND tgname = 'trg_create_assignment_notification'
      AND NOT tgisinternal
  ) AS assignment_trigger_ready,
  EXISTS (
    SELECT 1
    FROM pg_class
    WHERE oid = 'public.notifications'::regclass
      AND relrowsecurity
  ) AS rls_enabled,
  has_table_privilege('authenticated', 'public.notifications', 'SELECT')
    AS authenticated_can_read,
  NOT has_table_privilege('authenticated', 'public.notifications', 'INSERT')
    AS authenticated_cannot_insert,
  NOT has_table_privilege('authenticated', 'public.notifications', 'DELETE')
    AS authenticated_cannot_delete,
  has_column_privilege('authenticated', 'public.notifications', 'read_at', 'UPDATE')
    AS authenticated_can_mark_read,
  NOT has_column_privilege('authenticated', 'public.notifications', 'title', 'UPDATE')
    AS authenticated_cannot_edit_content;
