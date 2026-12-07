-- 0023 - Client Partners change the status of their own clients; tag connector events
--
-- Release "Claude connector for CPs".
--
-- 1. Status for Client Partners. Until now trg_05_protect_managed_client_fields refused any
--    change of clients.status_id by a client_partner (42501 "Client Partners cannot change a
--    client's status."). Decided 2026-12-07: a Client Partner may change the Status of their
--    own clients, in the web app and through the Claude connector. The rest of the rule stays:
--    no stage (phase), Media Buyer (assigned_am_id) or Client Partner change, and a new client
--    still starts in Onboarding with the default Onboarding status. RLS still limits the update
--    to the Client Partner's own clients, and trg_00_sync_client_status_catalog still refuses
--    an unknown or archived status. A status change never moves the stage.
--
-- 2. Connector source on activity events. The Claude connector calls the database with the
--    Client Partner's own OAuth access token. Supabase OAuth tokens carry a client_id claim
--    (the OAuth client that obtained the token); normal web sessions do not. A BEFORE INSERT
--    trigger on activity_events adds two keys to the payload of every event written during
--    such a request (client.created, client.updated, assignment events, ...):
--      source = 'claude_connector', oauth_client_id = <client_id claim>.
--    Web app events are unchanged (no source key). No new column: payload is already a
--    free-form object and the app reads keys by name.
--
-- Non-destructive: replaces one trigger function and adds one function and one trigger.

CREATE OR REPLACE FUNCTION private.protect_managed_client_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  my_role public.user_role;
  linked_partner uuid;
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  my_role := private.current_user_role();

  IF my_role = 'client_partner' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.client_partner_user_id IS NULL THEN
        NEW.client_partner_user_id := auth.uid();
      ELSIF NEW.client_partner_user_id <> auth.uid() THEN
        RAISE EXCEPTION 'You can only create clients with yourself as the Client Partner.'
          USING ERRCODE = '42501';
      END IF;
      SELECT cp.id INTO linked_partner FROM public.client_partners cp WHERE cp.profile_id = auth.uid();
      IF NEW.client_partner_id IS NOT NULL AND NEW.client_partner_id IS DISTINCT FROM linked_partner THEN
        RAISE EXCEPTION 'You can only create clients with yourself as the Client Partner.'
          USING ERRCODE = '42501';
      END IF;
      NEW.client_partner_id := linked_partner;
      IF NEW.assigned_am_id IS NOT NULL THEN
        RAISE EXCEPTION 'Client Partners cannot choose a client''s Media Buyer.' USING ERRCODE = '42501';
      END IF;
      IF NEW.phase IS DISTINCT FROM 'Onboarding'::public.client_phase THEN
        RAISE EXCEPTION 'A new client starts in Onboarding.' USING ERRCODE = '42501';
      END IF;
      -- trg_00_sync_client_status_catalog already filled an empty status with the default.
      IF NOT EXISTS (
        SELECT 1 FROM public.client_statuses s
        WHERE s.id = NEW.status_id AND s.is_default AND s.behavior = 'Onboarding'
      ) THEN
        RAISE EXCEPTION 'A new client starts with the default Onboarding status.' USING ERRCODE = '42501';
      END IF;
    ELSE
      -- Status (status_id) is allowed since 0023.
      IF NEW.phase IS DISTINCT FROM OLD.phase THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s stage.' USING ERRCODE = '42501';
      END IF;
      IF NEW.assigned_am_id IS DISTINCT FROM OLD.assigned_am_id THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s Media Buyer.' USING ERRCODE = '42501';
      END IF;
      IF NEW.client_partner_id IS DISTINCT FROM OLD.client_partner_id
         OR NEW.client_partner_user_id IS DISTINCT FROM OLD.client_partner_user_id THEN
        RAISE EXCEPTION 'Client Partners cannot change a client''s Client Partner.' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NOT private.is_manager()
     AND NEW.assigned_am_id IS DISTINCT FROM OLD.assigned_am_id THEN
    RAISE EXCEPTION 'Only managers can reassign a client.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.protect_managed_client_fields() FROM PUBLIC, anon, authenticated;

-- Tags events written during a request made with an OAuth access token (Claude connector).
CREATE OR REPLACE FUNCTION private.tag_activity_event_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  oauth_client text := nullif(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'client_id', ''
  );
BEGIN
  IF oauth_client IS NOT NULL AND NOT (NEW.payload ? 'source') THEN
    NEW.payload := NEW.payload || jsonb_build_object(
      'source', 'claude_connector',
      'oauth_client_id', oauth_client
    );
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.tag_activity_event_source() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_00_tag_activity_event_source
  BEFORE INSERT ON public.activity_events
  FOR EACH ROW EXECUTE FUNCTION private.tag_activity_event_source();
