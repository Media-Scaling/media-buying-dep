-- Media Buying Hub V17.5 — transactional team offboarding
--
-- Database-owned state changes happen in one transaction. Authentication is
-- still blocked through the Supabase Admin API by the server function, but that
-- ban is rolled back when this RPC fails.

BEGIN;

-- Role and security changes are administrator-only. Managers may manage the
-- team's daily operation, invitations and AM/Tech offboarding, but cannot grant
-- or remove elevated access through a direct RPC call.
CREATE OR REPLACE FUNCTION public.set_user_role(
  target_user_id uuid,
  requested_role public.user_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  IF requested_role IS NULL THEN
    RAISE EXCEPTION 'Choose a valid role.' USING ERRCODE = '22004';
  END IF;

  SELECT *
  INTO actor
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT FOUND OR NOT actor.is_active OR actor.role <> 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Only active administrators can change roles.'
      USING ERRCODE = '42501';
  END IF;

  IF target_user_id = actor.id THEN
    RAISE EXCEPTION 'You cannot change your own role.' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO target
  FROM public.profiles
  WHERE id = target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT target.is_active THEN
    RAISE EXCEPTION 'Restore this account before changing its role.'
      USING ERRCODE = '23514';
  END IF;

  IF target.role = requested_role THEN
    RETURN;
  END IF;

  IF requested_role = 'tech'::public.user_role
     AND EXISTS (
       SELECT 1
       FROM public.clients c
       WHERE c.assigned_am_id = target_user_id
     ) THEN
    RAISE EXCEPTION 'Reassign this person''s clients before changing the role to Tech.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.profiles
  SET role = requested_role
  WHERE id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_role(uuid, public.user_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.user_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.user_role) TO service_role;

CREATE OR REPLACE FUNCTION public.offboard_team_member(
  target_user_id uuid,
  reassign_to_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
  recipient public.profiles%ROWTYPE;
  moved_clients integer := 0;
BEGIN
  SELECT *
  INTO actor
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can offboard team members.'
      USING ERRCODE = '42501';
  END IF;

  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot deactivate your own access.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO target
  FROM public.profiles
  WHERE id = target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NOT target.is_active THEN
    RAISE EXCEPTION 'This account is already deactivated.' USING ERRCODE = '23514';
  END IF;

  IF target.role IN ('admin'::public.user_role, 'manager'::public.user_role)
     AND actor.role <> 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Only an administrator can offboard managers or administrators.'
      USING ERRCODE = '42501';
  END IF;

  IF target.role = 'admin'::public.user_role
     AND NOT EXISTS (
       SELECT 1
       FROM public.profiles p
       WHERE p.id <> target.id
         AND p.role = 'admin'::public.user_role
         AND p.is_active
     ) THEN
    RAISE EXCEPTION 'The last active administrator cannot be deactivated.'
      USING ERRCODE = '23514';
  END IF;

  IF target.is_manager
     AND NOT EXISTS (
       SELECT 1
       FROM public.profiles p
       WHERE p.id <> target.id
         AND p.is_manager
         AND p.is_active
     ) THEN
    RAISE EXCEPTION 'The last active manager cannot be deactivated.'
      USING ERRCODE = '23514';
  END IF;

  IF reassign_to_id IS NOT NULL THEN
    IF reassign_to_id = target_user_id THEN
      RAISE EXCEPTION 'The portfolio must be assigned to someone else.'
        USING ERRCODE = '23514';
    END IF;

    SELECT *
    INTO recipient
    FROM public.profiles
    WHERE id = reassign_to_id;

    IF NOT FOUND OR NOT recipient.is_active THEN
      RAISE EXCEPTION 'Choose an active account manager for the portfolio.'
        USING ERRCODE = '23514';
    END IF;

    IF recipient.role = 'tech'::public.user_role THEN
      RAISE EXCEPTION 'A technical user cannot own an account-manager portfolio.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (
    SELECT 1
    FROM public.clients c
    WHERE c.assigned_am_id = target_user_id
  ) THEN
    RAISE EXCEPTION 'Choose an active account manager to receive this portfolio.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.clients
  SET assigned_am_id = reassign_to_id
  WHERE assigned_am_id = target_user_id;
  GET DIAGNOSTICS moved_clients = ROW_COUNT;

  -- Memberships are operational access, not historical authorship. Deleting
  -- them also clears group leadership through the existing database trigger.
  DELETE FROM public.operational_group_memberships
  WHERE profile_id = target_user_id;

  UPDATE public.profiles
  SET
    role = 'account_manager'::public.user_role,
    is_active = false,
    deactivated_at = now()
  WHERE id = target_user_id;

  INSERT INTO public.activity_events (
    event_type,
    actor_id,
    recipient_id,
    subject_type,
    subject_id,
    payload
  ) VALUES (
    'user.offboarded',
    auth.uid(),
    target_user_id,
    'profile',
    target_user_id,
    jsonb_build_object(
      'previous_role', target.role,
      'reassigned_to', reassign_to_id,
      'moved_clients', moved_clients
    )
  );

  RETURN moved_clients;
END;
$$;

REVOKE ALL ON FUNCTION public.offboard_team_member(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offboard_team_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.offboard_team_member(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reactivate_team_member(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  SELECT *
  INTO actor
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can reactivate team members.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO target
  FROM public.profiles
  WHERE id = target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;

  IF target.is_active THEN
    RAISE EXCEPTION 'This account is already active.' USING ERRCODE = '23514';
  END IF;

  IF target.role IN ('admin'::public.user_role, 'manager'::public.user_role)
     AND actor.role <> 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Only an administrator can reactivate managers or administrators.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
  SET
    role = 'account_manager'::public.user_role,
    is_active = true,
    deactivated_at = NULL
  WHERE id = target_user_id;

  INSERT INTO public.activity_events (
    event_type,
    actor_id,
    recipient_id,
    subject_type,
    subject_id,
    payload
  ) VALUES (
    'user.reactivated',
    auth.uid(),
    target_user_id,
    'profile',
    target_user_id,
    jsonb_build_object('role', 'account_manager')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reactivate_team_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reactivate_team_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_team_member(uuid) TO service_role;

COMMENT ON FUNCTION public.offboard_team_member(uuid, uuid) IS
  'Atomically transfers the portfolio, removes operational memberships, normalizes the role and deactivates a team member.';
COMMENT ON FUNCTION public.reactivate_team_member(uuid) IS
  'Reactivates an offboarded profile as an account manager without restoring portfolios, groups or elevated roles.';

COMMIT;

-- Verification: every boolean should be true.
SELECT
  to_regprocedure('public.offboard_team_member(uuid,uuid)') IS NOT NULL
    AS offboard_function_ready,
  to_regprocedure('public.reactivate_team_member(uuid)') IS NOT NULL
    AS reactivate_function_ready,
  has_function_privilege(
    'authenticated',
    'public.offboard_team_member(uuid,uuid)',
    'EXECUTE'
  ) AS authenticated_can_offboard_through_rpc,
  has_function_privilege(
    'authenticated',
    'public.reactivate_team_member(uuid)',
    'EXECUTE'
  ) AS authenticated_can_reactivate_through_rpc;
