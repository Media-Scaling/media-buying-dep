-- 0022 - Unlink a Client Partner user when their role stops being client_partner
--
-- Release "Roles and access" (follow-up to 0021).
--
-- Gap in 0021: set_user_role and offboard_team_member did not touch
-- client_partners.profile_id. A linked Client Partner moved to another role (viewer,
-- media_buyer, manager, admin) or offboarded kept their list entry linked to them, so the
-- entry could not be linked to anyone else (link_client_partner: 23505), and
-- clients.client_partner_user_id kept pointing to them.
--
-- Fix: an AFTER UPDATE OF role trigger on profiles. Whenever a profile's role changes away
-- from client_partner (set_user_role, offboard_team_member, a direct update, any path):
--   * clients.client_partner_user_id = NULL on that user's clients;
--   * client_partners.profile_id = NULL on that user's list entry.
-- clients.client_partner_id stays as is, so those clients keep the Client Partner name
-- from the list. trg_06_sync_client_partner_user leaves client_partner_id alone when only
-- client_partner_user_id is cleared. client_partner_user_id is a bookkeeping field
-- (private.client_bookkeeping_fields), so clearing it neither moves last_update nor writes
-- an activity event. The function is SECURITY DEFINER, so RLS and
-- trg_05_protect_managed_client_fields (API users only) do not block it.
--
-- Data: before this migration prod had no linked list entry (checked 2026-12-07), so the
-- backfill at the end changes no row there. It stays for any other database.

CREATE OR REPLACE FUNCTION private.unlink_client_partner_on_role_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.clients c
  SET client_partner_user_id = NULL
  WHERE c.client_partner_user_id = NEW.id;

  UPDATE public.client_partners cp
  SET profile_id = NULL
  WHERE cp.profile_id = NEW.id;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.unlink_client_partner_on_role_change() FROM PUBLIC, anon, authenticated;
COMMENT ON FUNCTION private.unlink_client_partner_on_role_change() IS
  'Trigger on profiles: when a role changes away from client_partner, clears clients.client_partner_user_id and client_partners.profile_id for that user. client_partner_id on clients stays. Since 0022.';

DROP TRIGGER IF EXISTS trg_30_unlink_client_partner_on_role_change ON public.profiles;
CREATE TRIGGER trg_30_unlink_client_partner_on_role_change
  AFTER UPDATE OF role ON public.profiles
  FOR EACH ROW
  WHEN (OLD.role = 'client_partner'::public.user_role AND NEW.role IS DISTINCT FROM 'client_partner'::public.user_role)
  EXECUTE FUNCTION private.unlink_client_partner_on_role_change();

-- Backfill: links left by role changes made between 0021 and this migration.
UPDATE public.clients c
SET client_partner_user_id = NULL
FROM public.profiles p
WHERE p.id = c.client_partner_user_id
  AND p.role <> 'client_partner'::public.user_role;

UPDATE public.client_partners cp
SET profile_id = NULL
FROM public.profiles p
WHERE p.id = cp.profile_id
  AND p.role <> 'client_partner'::public.user_role;
