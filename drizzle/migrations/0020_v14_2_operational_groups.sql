-- Media Buying Hub V14.2 — operational groups and memberships
--
-- Groups describe the company's operating structure. They do not grant access:
-- client authorization continues to be decided by roles and portfolio ownership.
-- This separation lets later releases filter portfolios and dashboards by group
-- without accidentally broadening any user's permissions.
--
-- Apply after 0019_v14_1_user_roles.sql, then run the verification queries at
-- the end of this file before publishing code that depends on these relations.

BEGIN;

CREATE TABLE public.operational_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  parent_group_id uuid REFERENCES public.operational_groups(id) ON DELETE SET NULL,
  leader_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operational_groups_name_size
    CHECK (char_length(name) BETWEEN 2 AND 80),
  CONSTRAINT operational_groups_name_trimmed
    CHECK (name = btrim(name)),
  CONSTRAINT operational_groups_description_size
    CHECK (description IS NULL OR char_length(description) <= 500),
  CONSTRAINT operational_groups_parent_not_self
    CHECK (parent_group_id IS NULL OR parent_group_id <> id)
);

CREATE UNIQUE INDEX operational_groups_name_unique
  ON public.operational_groups (lower(name));
CREATE INDEX idx_operational_groups_parent
  ON public.operational_groups (parent_group_id)
  WHERE parent_group_id IS NOT NULL;
CREATE INDEX idx_operational_groups_leader
  ON public.operational_groups (leader_id)
  WHERE leader_id IS NOT NULL;
CREATE INDEX idx_operational_groups_active_name
  ON public.operational_groups (name)
  WHERE is_active;

CREATE TABLE public.operational_group_memberships (
  group_id uuid NOT NULL
    REFERENCES public.operational_groups(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL
    REFERENCES public.profiles(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, profile_id)
);

CREATE INDEX idx_operational_group_memberships_profile
  ON public.operational_group_memberships (profile_id, group_id);

-- Normalize names, keep creator attribution trustworthy and reject cycles in the
-- optional parent hierarchy. A leader is an organizational responsibility only;
-- it does not promote the profile or grant manager permissions.
CREATE OR REPLACE FUNCTION public.validate_operational_group()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hierarchy_has_cycle boolean;
BEGIN
  NEW.name := btrim(NEW.name);
  NEW.description := nullif(btrim(NEW.description), '');

  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL THEN
    NEW.created_by := auth.uid();
  ELSIF TG_OP = 'UPDATE' THEN
    -- Identity and creation metadata are immutable even for managers. The Team
    -- interface may change only the organizational fields above them.
    NEW.id := OLD.id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;

  IF NEW.leader_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
       FROM public.profiles p
       WHERE p.id = NEW.leader_id
         AND p.is_active
     ) THEN
    RAISE EXCEPTION 'The group leader must be an active team member.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.parent_group_id IS NOT NULL THEN
    WITH RECURSIVE ancestors AS (
      SELECT g.id, g.parent_group_id
      FROM public.operational_groups g
      WHERE g.id = NEW.parent_group_id

      UNION ALL

      SELECT g.id, g.parent_group_id
      FROM public.operational_groups g
      JOIN ancestors a ON g.id = a.parent_group_id
    )
    SELECT EXISTS (
      SELECT 1
      FROM ancestors
      WHERE id = NEW.id
    )
    INTO hierarchy_has_cycle;

    IF hierarchy_has_cycle THEN
      RAISE EXCEPTION 'A group cannot be nested below itself.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_operational_group() FROM PUBLIC;

CREATE TRIGGER trg_10_validate_operational_group
BEFORE INSERT OR UPDATE ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION public.validate_operational_group();

CREATE TRIGGER trg_20_set_operational_group_updated_at
BEFORE UPDATE ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- A designated leader is always also a member. Replacing a leader keeps the old
-- leader as a regular member; managers can remove that membership explicitly.
CREATE OR REPLACE FUNCTION public.sync_operational_group_leader_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.leader_id IS NOT NULL
     AND (
       TG_OP = 'INSERT'
       OR NEW.leader_id IS DISTINCT FROM OLD.leader_id
     ) THEN
    INSERT INTO public.operational_group_memberships (
      group_id,
      profile_id,
      added_by
    ) VALUES (
      NEW.id,
      NEW.leader_id,
      auth.uid()
    )
    ON CONFLICT (group_id, profile_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_operational_group_leader_membership() FROM PUBLIC;

CREATE TRIGGER trg_20_sync_operational_group_leader_membership
AFTER INSERT OR UPDATE OF leader_id ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION public.sync_operational_group_leader_membership();

-- Membership writes accept only active groups and active profiles. Attribution is
-- derived from the authenticated session instead of trusting the browser payload.
CREATE OR REPLACE FUNCTION public.validate_operational_group_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.operational_groups g
    WHERE g.id = NEW.group_id
      AND g.is_active
  ) THEN
    RAISE EXCEPTION 'Members can only be added to an active group.'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = NEW.profile_id
      AND p.is_active
  ) THEN
    RAISE EXCEPTION 'Only active team members can join a group.'
      USING ERRCODE = '23514';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    NEW.added_by := auth.uid();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_operational_group_membership() FROM PUBLIC;

CREATE TRIGGER trg_10_validate_operational_group_membership
BEFORE INSERT ON public.operational_group_memberships
FOR EACH ROW EXECUTE FUNCTION public.validate_operational_group_membership();

-- Removing the leader's membership clears the organizational responsibility in
-- the same transaction. Removing or deactivating a profile has the same result.
CREATE OR REPLACE FUNCTION public.clear_operational_group_leader_after_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.operational_groups
  SET leader_id = NULL
  WHERE id = OLD.group_id
    AND leader_id = OLD.profile_id;

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_operational_group_leader_after_membership() FROM PUBLIC;

CREATE TRIGGER trg_20_clear_operational_group_leader_after_membership
AFTER DELETE ON public.operational_group_memberships
FOR EACH ROW EXECUTE FUNCTION public.clear_operational_group_leader_after_membership();

CREATE OR REPLACE FUNCTION public.clear_inactive_operational_group_leader()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active THEN
    UPDATE public.operational_groups
    SET leader_id = NULL
    WHERE leader_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_inactive_operational_group_leader() FROM PUBLIC;

CREATE TRIGGER trg_20_clear_inactive_operational_group_leader
AFTER UPDATE OF is_active ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.clear_inactive_operational_group_leader();

-- Organizational changes join the immutable activity log. These events do not
-- create permissions and are not consumed by assignment notifications.
CREATE OR REPLACE FUNCTION public.capture_operational_group_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  event_actor_id uuid;
  event_name text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.name IS NOT DISTINCT FROM NEW.name
     AND OLD.description IS NOT DISTINCT FROM NEW.description
     AND OLD.parent_group_id IS NOT DISTINCT FROM NEW.parent_group_id
     AND OLD.leader_id IS NOT DISTINCT FROM NEW.leader_id
     AND OLD.is_active IS NOT DISTINCT FROM NEW.is_active THEN
    RETURN NEW;
  END IF;

  SELECT p.id
  INTO event_actor_id
  FROM public.profiles p
  WHERE p.id = auth.uid();

  event_name := CASE
    WHEN TG_OP = 'INSERT' THEN 'group.created'
    WHEN OLD.is_active AND NOT NEW.is_active THEN 'group.archived'
    WHEN NOT OLD.is_active AND NEW.is_active THEN 'group.reactivated'
    ELSE 'group.updated'
  END;

  INSERT INTO public.activity_events (
    event_type,
    actor_id,
    recipient_id,
    subject_type,
    subject_id,
    payload
  ) VALUES (
    event_name,
    event_actor_id,
    NEW.leader_id,
    'operational_group',
    NEW.id,
    jsonb_build_object(
      'name', NEW.name,
      'parent_group_id', NEW.parent_group_id,
      'leader_id', NEW.leader_id,
      'is_active', NEW.is_active
    )
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_operational_group_event() FROM PUBLIC;

CREATE TRIGGER trg_90_capture_operational_group_event
AFTER INSERT OR UPDATE ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION public.capture_operational_group_event();

CREATE OR REPLACE FUNCTION public.capture_operational_group_membership_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  event_actor_id uuid;
  affected_group_id uuid;
  affected_profile_id uuid;
BEGIN
  affected_group_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.group_id ELSE OLD.group_id END;
  affected_profile_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.profile_id ELSE OLD.profile_id END;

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
    CASE WHEN TG_OP = 'INSERT' THEN 'group.member_added' ELSE 'group.member_removed' END,
    event_actor_id,
    affected_profile_id,
    'operational_group',
    affected_group_id,
    jsonb_build_object('profile_id', affected_profile_id)
  );

  RETURN CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
END;
$$;

REVOKE ALL ON FUNCTION public.capture_operational_group_membership_event() FROM PUBLIC;

CREATE TRIGGER trg_90_capture_operational_group_membership_event
AFTER INSERT OR DELETE ON public.operational_group_memberships
FOR EACH ROW EXECUTE FUNCTION public.capture_operational_group_membership_event();

ALTER TABLE public.operational_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_group_memberships ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.operational_groups FROM PUBLIC;
REVOKE ALL ON TABLE public.operational_groups FROM anon;
REVOKE ALL ON TABLE public.operational_groups FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.operational_groups TO authenticated;
GRANT ALL ON TABLE public.operational_groups TO service_role;

REVOKE ALL ON TABLE public.operational_group_memberships FROM PUBLIC;
REVOKE ALL ON TABLE public.operational_group_memberships FROM anon;
REVOKE ALL ON TABLE public.operational_group_memberships FROM authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.operational_group_memberships TO authenticated;
GRANT ALL ON TABLE public.operational_group_memberships TO service_role;

CREATE POLICY "active users can read operational groups" ON public.operational_groups
  FOR SELECT TO authenticated
  USING (public.is_active_user());

CREATE POLICY "managers can create operational groups" ON public.operational_groups
  FOR INSERT TO authenticated
  WITH CHECK (public.is_manager());

CREATE POLICY "managers can update operational groups" ON public.operational_groups
  FOR UPDATE TO authenticated
  USING (public.is_manager())
  WITH CHECK (public.is_manager());

CREATE POLICY "active users can read group memberships" ON public.operational_group_memberships
  FOR SELECT TO authenticated
  USING (public.is_active_user());

CREATE POLICY "managers can add group memberships" ON public.operational_group_memberships
  FOR INSERT TO authenticated
  WITH CHECK (public.is_manager());

CREATE POLICY "managers can remove group memberships" ON public.operational_group_memberships
  FOR DELETE TO authenticated
  USING (public.is_manager());

-- A security-invoker view prepares portfolio, operation and dashboard filters.
-- Because the caller's client RLS still applies, group membership cannot reveal a
-- client that the same caller would not be allowed to query directly.
CREATE VIEW public.operational_group_portfolio
WITH (security_invoker = true)
AS
SELECT
  g.id AS group_id,
  g.name AS group_name,
  g.parent_group_id,
  g.leader_id,
  m.profile_id AS member_id,
  c.id AS client_id
FROM public.operational_groups g
JOIN public.operational_group_memberships m ON m.group_id = g.id
JOIN public.profiles p ON p.id = m.profile_id AND p.is_active
JOIN public.clients c ON c.assigned_am_id = m.profile_id
WHERE g.is_active;

REVOKE ALL ON TABLE public.operational_group_portfolio FROM PUBLIC;
REVOKE ALL ON TABLE public.operational_group_portfolio FROM anon;
GRANT SELECT ON TABLE public.operational_group_portfolio TO authenticated;
GRANT SELECT ON TABLE public.operational_group_portfolio TO service_role;

COMMENT ON TABLE public.operational_groups IS
  'Organizational groups used for ownership and reporting filters; never an authorization grant.';
COMMENT ON COLUMN public.operational_groups.parent_group_id IS
  'Optional organizational hierarchy. It does not imply inherited permissions.';
COMMENT ON COLUMN public.operational_groups.leader_id IS
  'Operationally responsible profile. Leadership does not change the profile security role.';
COMMENT ON TABLE public.operational_group_memberships IS
  'Organizational membership only. Client access remains governed by role and portfolio RLS.';
COMMENT ON VIEW public.operational_group_portfolio IS
  'Current group-to-client mapping derived from active memberships and client ownership under caller RLS.';

COMMIT;

-- Verification: every boolean should be true. Counts can be zero before managers
-- create the first real group in the V14.4 interface.
SELECT
  to_regclass('public.operational_groups') IS NOT NULL AS groups_ready,
  to_regclass('public.operational_group_memberships') IS NOT NULL AS memberships_ready,
  to_regclass('public.operational_group_portfolio') IS NOT NULL AS portfolio_view_ready,
  EXISTS (
    SELECT 1
    FROM pg_class
    WHERE oid = 'public.operational_groups'::regclass
      AND relrowsecurity
  ) AS groups_rls_enabled,
  EXISTS (
    SELECT 1
    FROM pg_class
    WHERE oid = 'public.operational_group_memberships'::regclass
      AND relrowsecurity
  ) AS memberships_rls_enabled,
  has_table_privilege('authenticated', 'public.operational_groups', 'SELECT')
    AS authenticated_can_read_groups,
  NOT has_table_privilege('authenticated', 'public.operational_groups', 'DELETE')
    AS authenticated_cannot_delete_groups,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.operational_groups'::regclass
      AND tgname = 'trg_20_sync_operational_group_leader_membership'
      AND NOT tgisinternal
  ) AS leader_membership_sync_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.operational_group_memberships'::regclass
      AND tgname = 'trg_90_capture_operational_group_membership_event'
      AND NOT tgisinternal
  ) AS membership_audit_ready,
  EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgrelid = 'public.profiles'::regclass
      AND tgname = 'trg_20_clear_inactive_operational_group_leader'
      AND NOT tgisinternal
  ) AS inactive_leader_cleanup_ready;

SELECT
  (SELECT count(*) FROM public.operational_groups) AS groups,
  (SELECT count(*) FROM public.operational_group_memberships) AS memberships,
  (SELECT count(*) FROM public.operational_group_portfolio) AS visible_portfolio_links;
