-- Media Buying Hub V14.1 — stable user roles
--
-- Additive transition from profiles.is_manager to profiles.role. Existing code and
-- RLS continue using is_manager while the new role becomes the source of truth.
-- New users default to account_manager through the column default.
--
-- Apply after 0018_v13_2_notifications.sql, then run the verification query at
-- the end of this file before publishing code that reads profiles.role.

BEGIN;

DO $$
BEGIN
  CREATE TYPE public.user_role AS ENUM (
    'admin',
    'manager',
    'account_manager',
    'tech'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

REVOKE ALL ON TYPE public.user_role FROM PUBLIC;
GRANT USAGE ON TYPE public.user_role TO authenticated;
GRANT USAGE ON TYPE public.user_role TO service_role;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS role public.user_role;

-- Preserve every existing manager during the transition. Profiles created after
-- this migration receive account_manager without depending on client metadata.
UPDATE public.profiles
SET role = CASE
  WHEN is_manager THEN 'manager'::public.user_role
  ELSE 'account_manager'::public.user_role
END
WHERE role IS NULL;

ALTER TABLE public.profiles
  ALTER COLUMN role SET DEFAULT 'account_manager'::public.user_role,
  ALTER COLUMN role SET NOT NULL;

-- Bootstrap exactly one administrator when the old boolean model has none. The
-- earliest active manager is deterministic and preserves all current permissions.
-- If production has no active manager, the earliest active profile is used so the
-- system is not left without an eligible administrator.
DO $$
DECLARE
  initial_admin_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE role = 'admin'::public.user_role
      AND is_active
  ) THEN
    SELECT id
    INTO initial_admin_id
    FROM public.profiles
    WHERE is_active
    ORDER BY
      CASE WHEN role = 'manager'::public.user_role THEN 0 ELSE 1 END,
      created_at,
      id
    LIMIT 1;

    IF initial_admin_id IS NULL THEN
      RAISE EXCEPTION 'V14.1 requires at least one active profile to bootstrap an administrator.'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.profiles
    SET role = 'admin'::public.user_role,
        is_manager = true
    WHERE id = initial_admin_id;
  END IF;
END;
$$;

-- During the additive transition, role is authoritative. The compatibility branch
-- also translates writes made by the currently published application, which still
-- changes is_manager when offboarding or using the legacy manager toggle.
CREATE OR REPLACE FUNCTION public.sync_profile_role_compatibility()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.role := coalesce(NEW.role, 'account_manager'::public.user_role);
    NEW.is_manager := NEW.role IN (
      'admin'::public.user_role,
      'manager'::public.user_role
    );
  ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.is_manager := NEW.role IN (
      'admin'::public.user_role,
      'manager'::public.user_role
    );
  ELSIF NEW.is_manager IS DISTINCT FROM OLD.is_manager THEN
    NEW.role := CASE
      WHEN NEW.is_manager THEN 'manager'::public.user_role
      ELSE 'account_manager'::public.user_role
    END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_00_sync_profile_role ON public.profiles;
CREATE TRIGGER trg_00_sync_profile_role
BEFORE INSERT OR UPDATE OF role, is_manager ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.sync_profile_role_compatibility();

-- Replace the old boolean-only invariant. The operation must always retain one
-- active administrator, including during concurrent demotions/deactivations.
DROP TRIGGER IF EXISTS trg_protect_last_active_manager ON public.profiles;
DROP TRIGGER IF EXISTS trg_10_protect_last_active_admin ON public.profiles;

CREATE OR REPLACE FUNCTION public.protect_last_active_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.role = 'admin'::public.user_role
     AND OLD.is_active
     AND (
       NEW.role <> 'admin'::public.user_role
       OR NOT NEW.is_active
     ) THEN
    PERFORM pg_advisory_xact_lock(91401);

    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id <> OLD.id
        AND p.role = 'admin'::public.user_role
        AND p.is_active
    ) THEN
      RAISE EXCEPTION 'The last active administrator cannot be demoted or deactivated.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.protect_last_active_manager();

CREATE TRIGGER trg_10_protect_last_active_admin
BEFORE UPDATE OF role, is_manager, is_active ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_last_active_admin();

-- Existing policies keep working during V14 because admin and manager both map to
-- is_manager = true. Inactive profiles never retain effective elevated access.
CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT coalesce((
    SELECT p.is_active
      AND p.role IN ('admin'::public.user_role, 'manager'::public.user_role)
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_manager() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_manager() TO service_role;

-- Canonical authenticated path for role changes. Direct column updates remain
-- unavailable to authenticated users, so UI restrictions cannot be bypassed.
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
    RAISE EXCEPTION 'Choose a valid role.'
      USING ERRCODE = '22004';
  END IF;

  SELECT *
  INTO actor
  FROM public.profiles
  WHERE id = auth.uid();

  IF NOT FOUND
     OR NOT actor.is_active
     OR actor.role NOT IN ('admin'::public.user_role, 'manager'::public.user_role) THEN
    RAISE EXCEPTION 'Only active managers or administrators can change roles.'
      USING ERRCODE = '42501';
  END IF;

  IF target_user_id = actor.id THEN
    RAISE EXCEPTION 'You cannot change your own role.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO target
  FROM public.profiles
  WHERE id = target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF NOT target.is_active THEN
    RAISE EXCEPTION 'Restore this account before changing its role.'
      USING ERRCODE = '23514';
  END IF;

  IF target.role = requested_role THEN
    RETURN;
  END IF;

  UPDATE public.profiles
  SET role = requested_role
  WHERE id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_role(uuid, public.user_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.user_role) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.user_role) TO service_role;

-- Keep the current application deployable while V14.4 is built. Admin changes are
-- intentionally refused here so the old boolean toggle cannot silently demote one.
CREATE OR REPLACE FUNCTION public.set_account_manager_role(
  target_user_id uuid,
  make_manager boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role public.user_role;
  target_role public.user_role;
BEGIN
  SELECT role
  INTO actor_role
  FROM public.profiles
  WHERE id = auth.uid()
    AND is_active;

  IF NOT FOUND
     OR actor_role NOT IN ('admin'::public.user_role, 'manager'::public.user_role) THEN
    RAISE EXCEPTION 'Only active managers or administrators can change roles.'
      USING ERRCODE = '42501';
  END IF;

  SELECT role
  INTO target_role
  FROM public.profiles
  WHERE id = target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.'
      USING ERRCODE = 'P0002';
  END IF;

  IF target_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Administrator roles must be changed from the role-aware interface.'
      USING ERRCODE = '23514';
  END IF;

  PERFORM public.set_user_role(
    target_user_id,
    CASE
      WHEN make_manager THEN 'manager'::public.user_role
      ELSE 'account_manager'::public.user_role
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_account_manager_role(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_account_manager_role(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_account_manager_role(uuid, boolean) TO service_role;

-- Audit only real changes. Existing rows are not backfilled with invented events.
CREATE OR REPLACE FUNCTION public.capture_profile_role_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  event_actor_id uuid;
BEGIN
  IF OLD.role IS NOT DISTINCT FROM NEW.role THEN
    RETURN NEW;
  END IF;

  SELECT p.id
  INTO event_actor_id
  FROM public.profiles p
  WHERE p.id = auth.uid();

  INSERT INTO public.activity_events (
    event_type,
    actor_id,
    recipient_id,
    subject_type,
    subject_id,
    payload
  ) VALUES (
    'user.role_changed',
    event_actor_id,
    NEW.id,
    'profile',
    NEW.id,
    jsonb_build_object(
      'previous_role', OLD.role,
      'role', NEW.role
    )
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_profile_role_event() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_90_capture_profile_role_event ON public.profiles;
CREATE TRIGGER trg_90_capture_profile_role_event
AFTER UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.capture_profile_role_event();

REVOKE UPDATE (role, is_manager, is_active) ON public.profiles FROM authenticated;
GRANT UPDATE (full_name) ON public.profiles TO authenticated;

COMMENT ON COLUMN public.profiles.role IS
  'Stable authorization role. is_manager remains a synchronized compatibility field during V14.';
COMMENT ON FUNCTION public.set_user_role(uuid, public.user_role) IS
  'Role-aware administrative operation. Blocks self-change and inactive targets.';

COMMIT;

-- Verification: every boolean should be true. role_counts shows the backfill and
-- identifies which active profile was bootstrapped as administrator.
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'role'
  ) AS role_column_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE is_manager IS DISTINCT FROM (
      role IN ('admin'::public.user_role, 'manager'::public.user_role)
    )
  ) AS compatibility_values_synced,
  EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE role = 'admin'::public.user_role
      AND is_active
  ) AS active_admin_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'trg_00_sync_profile_role'
      AND NOT tgisinternal
  ) AS compatibility_trigger_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'trg_90_capture_profile_role_event'
      AND NOT tgisinternal
  ) AS role_audit_trigger_ready,
  to_regprocedure('public.set_user_role(uuid,public.user_role)') IS NOT NULL
    AS role_function_ready,
  NOT has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
    AS authenticated_cannot_update_role;

SELECT
  role,
  is_active,
  count(*) AS users
FROM public.profiles
GROUP BY role, is_active
ORDER BY role, is_active DESC;
