-- Media Buying Hub — baseline schema (Media Scaling client ads tracker)
--
-- Replaces the 51 layered migrations inherited from the previous ops app with
-- one clean baseline for a fresh Supabase project. Forward-only from here:
-- every later change is a new numbered file.
--
-- Contents
--   1. Extensions, private helper schema, enums
--   2. Team: profiles, roles, operational groups
--   3. Audit: activity_events, notifications
--   4. Clients: status catalog, clients, per-client asset checklist
--   5. Media buying: performance reports + campaigns, ad tests (idea bank)
--   6. Row level security
--   7. Views: progress, month-to-date performance, risk overview, CP overview
--   8. RPCs: role management, offboarding, CSV import
--
-- Seeds: only the client status catalog (Active, Onboarding, Paused, Churn).
-- Stages, assets, awareness levels and formats are enums.
--
-- Authorization model
--   * admin / manager: every client.
--   * account_manager (labelled "Client Partner" in the UI): only clients where
--     clients.assigned_am_id = auth.uid().
--   * tech: no client portfolio.
--   * inactive profiles: no operational access.
--   * The first profile ever created becomes the bootstrap admin.

BEGIN;

-- Helpers used by RLS policies live outside the API-exposed schema so they can
-- never be called as RPCs.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. Enums
-- ---------------------------------------------------------------------------

CREATE TYPE public.user_role AS ENUM ('admin', 'manager', 'account_manager', 'tech');

-- Operational behavior of a status from the catalog.
CREATE TYPE public.client_status AS ENUM ('Active', 'Onboarding', 'Paused', 'Churn');

CREATE TYPE public.client_offer AS ENUM ('OSS', 'VSS', 'ISS');

CREATE TYPE public.client_niche AS ENUM (
  'Finance', 'Health', 'Education', 'Car Dealer', 'Apparel', 'Other'
);

CREATE TYPE public.onboarding_form_status AS ENUM ('Filled', 'Sent', 'Missing Info');

CREATE TYPE public.close_model AS ENUM ('1 Call', '2 Calls');

-- The 7 delivery stages in order, plus Paused (outside the sequence).
CREATE TYPE public.client_phase AS ENUM (
  'Onboarding', 'Build', 'Approval', 'Editing', 'Go live', 'Optimize', 'Scale', 'Paused'
);

-- The 9 assets tracked per client, in display order.
CREATE TYPE public.client_asset AS ENUM (
  'intro_deck',
  'landing_ty_page',
  'vsl_script',
  'vsl_recorded',
  'ty_video',
  'emails',
  'ad_creatives',
  'iclosed',
  'ad_account'
);

CREATE TYPE public.asset_status AS ENUM (
  'Not started', 'In progress', 'Sent', 'Approved', 'Not approved'
);

CREATE TYPE public.ad_test_status AS ENUM (
  'Idea', 'Briefed', 'In production', 'Live', 'Paused', 'Winner', 'Loser'
);

CREATE TYPE public.awareness_level AS ENUM (
  'Unaware', 'Problem aware', 'Solution aware', 'Product aware', 'Most aware'
);

CREATE TYPE public.ad_format AS ENUM ('Video', 'Image', 'Carousel');

-- ---------------------------------------------------------------------------
-- Generic trigger helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Team
-- ---------------------------------------------------------------------------

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text,
  role public.user_role NOT NULL DEFAULT 'account_manager',
  -- Derived from role; kept as a column because the app reads it widely.
  is_manager boolean GENERATED ALWAYS AS (role IN ('admin', 'manager')) STORED,
  is_active boolean NOT NULL DEFAULT true,
  deactivated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON COLUMN public.profiles.role IS
  'Authorization role. account_manager is shown as "Client Partner" in the UI.';

CREATE OR REPLACE FUNCTION private.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((SELECT p.is_active FROM public.profiles p WHERE p.id = auth.uid()), false);
$$;

CREATE OR REPLACE FUNCTION private.is_manager()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce((
    SELECT p.is_active AND p.role IN ('admin'::public.user_role, 'manager'::public.user_role)
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ), false);
$$;

-- New auth user -> profile. The very first profile becomes the bootstrap admin
-- so a fresh project is never left without an administrator.
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  initial_role public.user_role := 'account_manager';
BEGIN
  PERFORM pg_advisory_xact_lock(91400);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'admin') THEN
    initial_role := 'admin';
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    coalesce(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    initial_role
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION private.handle_new_user();

CREATE OR REPLACE FUNCTION private.protect_last_active_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.is_active
     AND (NEW.role <> 'admin' OR NOT NEW.is_active) THEN
    PERFORM pg_advisory_xact_lock(91401);
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id <> OLD.id AND p.role = 'admin' AND p.is_active
    ) THEN
      RAISE EXCEPTION 'The last active administrator cannot be demoted or deactivated.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_protect_last_active_admin
BEFORE UPDATE OF role, is_active ON public.profiles
FOR EACH ROW EXECUTE FUNCTION private.protect_last_active_admin();

-- Operational groups (organizational only, never an authorization grant)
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
  CONSTRAINT operational_groups_name_size CHECK (char_length(name) BETWEEN 2 AND 80),
  CONSTRAINT operational_groups_name_trimmed CHECK (name = btrim(name)),
  CONSTRAINT operational_groups_description_size
    CHECK (description IS NULL OR char_length(description) <= 500),
  CONSTRAINT operational_groups_parent_not_self
    CHECK (parent_group_id IS NULL OR parent_group_id <> id)
);

CREATE UNIQUE INDEX operational_groups_name_unique ON public.operational_groups (lower(name));
CREATE INDEX idx_operational_groups_parent ON public.operational_groups (parent_group_id)
  WHERE parent_group_id IS NOT NULL;
CREATE INDEX idx_operational_groups_leader ON public.operational_groups (leader_id)
  WHERE leader_id IS NOT NULL;
CREATE INDEX idx_operational_groups_created_by ON public.operational_groups (created_by);

CREATE TABLE public.operational_group_memberships (
  group_id uuid NOT NULL REFERENCES public.operational_groups(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, profile_id)
);

CREATE INDEX idx_operational_group_memberships_profile
  ON public.operational_group_memberships (profile_id, group_id);
CREATE INDEX idx_operational_group_memberships_added_by
  ON public.operational_group_memberships (added_by);

CREATE OR REPLACE FUNCTION private.validate_operational_group()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  hierarchy_has_cycle boolean;
BEGIN
  NEW.name := btrim(NEW.name);
  NEW.description := nullif(btrim(NEW.description), '');

  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL THEN
    NEW.created_by := auth.uid();
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.id := OLD.id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;

  IF NEW.leader_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = NEW.leader_id AND p.is_active
  ) THEN
    RAISE EXCEPTION 'The group leader must be an active team member.' USING ERRCODE = '23514';
  END IF;

  IF NEW.parent_group_id IS NOT NULL THEN
    WITH RECURSIVE ancestors AS (
      SELECT g.id, g.parent_group_id FROM public.operational_groups g
      WHERE g.id = NEW.parent_group_id
      UNION ALL
      SELECT g.id, g.parent_group_id FROM public.operational_groups g
      JOIN ancestors a ON g.id = a.parent_group_id
    )
    SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = NEW.id) INTO hierarchy_has_cycle;

    IF hierarchy_has_cycle THEN
      RAISE EXCEPTION 'A group cannot be nested below itself.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_validate_operational_group
BEFORE INSERT OR UPDATE ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION private.validate_operational_group();

CREATE TRIGGER trg_20_set_operational_group_updated_at
BEFORE UPDATE ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION private.sync_operational_group_leader_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.leader_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.leader_id IS DISTINCT FROM OLD.leader_id) THEN
    INSERT INTO public.operational_group_memberships (group_id, profile_id, added_by)
    VALUES (NEW.id, NEW.leader_id, auth.uid())
    ON CONFLICT (group_id, profile_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_20_sync_operational_group_leader_membership
AFTER INSERT OR UPDATE OF leader_id ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION private.sync_operational_group_leader_membership();

CREATE OR REPLACE FUNCTION private.validate_operational_group_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.operational_groups g WHERE g.id = NEW.group_id AND g.is_active) THEN
    RAISE EXCEPTION 'Members can only be added to an active group.' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.profile_id AND p.is_active) THEN
    RAISE EXCEPTION 'Only active team members can join a group.' USING ERRCODE = '23514';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    NEW.added_by := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_validate_operational_group_membership
BEFORE INSERT ON public.operational_group_memberships
FOR EACH ROW EXECUTE FUNCTION private.validate_operational_group_membership();

CREATE OR REPLACE FUNCTION private.clear_operational_group_leader_after_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.operational_groups SET leader_id = NULL
  WHERE id = OLD.group_id AND leader_id = OLD.profile_id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER trg_20_clear_operational_group_leader_after_membership
AFTER DELETE ON public.operational_group_memberships
FOR EACH ROW EXECUTE FUNCTION private.clear_operational_group_leader_after_membership();

CREATE OR REPLACE FUNCTION private.clear_inactive_operational_group_leader()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active THEN
    UPDATE public.operational_groups SET leader_id = NULL WHERE leader_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_20_clear_inactive_operational_group_leader
AFTER UPDATE OF is_active ON public.profiles
FOR EACH ROW EXECUTE FUNCTION private.clear_inactive_operational_group_leader();

-- ---------------------------------------------------------------------------
-- 3. Audit: activity events and notifications
-- ---------------------------------------------------------------------------

-- UUIDs without foreign keys on purpose: history survives deletion of a user or client.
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
  CONSTRAINT activity_events_subject_type_format CHECK (subject_type ~ '^[a-z][a-z0-9_]*$'),
  CONSTRAINT activity_events_payload_object CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT activity_events_payload_size CHECK (octet_length(payload::text) <= 16384)
);

CREATE INDEX idx_activity_events_created_at ON public.activity_events (created_at DESC, id DESC);
CREATE INDEX idx_activity_events_client ON public.activity_events (client_id, created_at DESC)
  WHERE client_id IS NOT NULL;
CREATE INDEX idx_activity_events_recipient ON public.activity_events (recipient_id, created_at DESC)
  WHERE recipient_id IS NOT NULL;
CREATE INDEX idx_activity_events_type ON public.activity_events (event_type, created_at DESC);

COMMENT ON TABLE public.activity_events IS
  'Immutable operational event log. Written only by controlled triggers and RPCs.';

CREATE OR REPLACE FUNCTION private.prevent_activity_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Activity events are immutable.' USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER trg_prevent_activity_event_mutation
BEFORE UPDATE OR DELETE ON public.activity_events
FOR EACH ROW EXECUTE FUNCTION private.prevent_activity_event_mutation();

CREATE OR REPLACE FUNCTION private.capture_profile_role_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.role IS NOT DISTINCT FROM NEW.role THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES (
    'user.role_changed',
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    NEW.id, 'profile', NEW.id,
    jsonb_build_object('previous_role', OLD.role, 'role', NEW.role)
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_capture_profile_role_event
AFTER UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION private.capture_profile_role_event();

CREATE OR REPLACE FUNCTION private.capture_operational_group_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.name IS NOT DISTINCT FROM NEW.name
     AND OLD.description IS NOT DISTINCT FROM NEW.description
     AND OLD.parent_group_id IS NOT DISTINCT FROM NEW.parent_group_id
     AND OLD.leader_id IS NOT DISTINCT FROM NEW.leader_id
     AND OLD.is_active IS NOT DISTINCT FROM NEW.is_active THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES (
    CASE
      WHEN TG_OP = 'INSERT' THEN 'group.created'
      WHEN OLD.is_active AND NOT NEW.is_active THEN 'group.archived'
      WHEN NOT OLD.is_active AND NEW.is_active THEN 'group.reactivated'
      ELSE 'group.updated'
    END,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    NEW.leader_id, 'operational_group', NEW.id,
    jsonb_build_object(
      'name', NEW.name, 'parent_group_id', NEW.parent_group_id,
      'leader_id', NEW.leader_id, 'is_active', NEW.is_active
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_capture_operational_group_event
AFTER INSERT OR UPDATE ON public.operational_groups
FOR EACH ROW EXECUTE FUNCTION private.capture_operational_group_event();

CREATE OR REPLACE FUNCTION private.capture_operational_group_membership_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected_group_id uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.group_id ELSE OLD.group_id END;
  affected_profile_id uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.profile_id ELSE OLD.profile_id END;
BEGIN
  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES (
    CASE WHEN TG_OP = 'INSERT' THEN 'group.member_added' ELSE 'group.member_removed' END,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    affected_profile_id, 'operational_group', affected_group_id,
    jsonb_build_object('profile_id', affected_profile_id)
  );
  RETURN CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
END;
$$;

CREATE TRIGGER trg_90_capture_operational_group_membership_event
AFTER INSERT OR DELETE ON public.operational_group_memberships
FOR EACH ROW EXECUTE FUNCTION private.capture_operational_group_membership_event();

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
  CONSTRAINT notifications_type_format CHECK (type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  CONSTRAINT notifications_title_size CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT notifications_body_size CHECK (char_length(body) BETWEEN 1 AND 1000),
  CONSTRAINT notifications_event_recipient_type_unique UNIQUE (event_id, recipient_id, type)
);

CREATE INDEX idx_notifications_recipient_created
  ON public.notifications (recipient_id, created_at DESC, id DESC);
CREATE INDEX idx_notifications_recipient_unread
  ON public.notifications (recipient_id, created_at DESC, id DESC) WHERE read_at IS NULL;

COMMENT ON TABLE public.notifications IS
  'Persistent in-app inbox generated from trusted operational events.';

CREATE OR REPLACE FUNCTION private.protect_notification_content()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Notifications cannot be deleted.' USING ERRCODE = '55000';
  END IF;
  IF (to_jsonb(NEW) - 'read_at') IS DISTINCT FROM (to_jsonb(OLD) - 'read_at') THEN
    RAISE EXCEPTION 'Only notification read_at can be updated.' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_protect_notification_content
BEFORE UPDATE OR DELETE ON public.notifications
FOR EACH ROW EXECUTE FUNCTION private.protect_notification_content();

CREATE OR REPLACE FUNCTION private.create_assignment_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.event_type NOT IN ('client.assigned', 'client.reassigned')
     OR NEW.recipient_id IS NULL
     OR NEW.actor_id IS NOT DISTINCT FROM NEW.recipient_id THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (recipient_id, event_id, type, client_id, title, body, created_at)
  VALUES (
    NEW.recipient_id, NEW.id, 'client.assignment', NEW.client_id,
    CASE WHEN NEW.event_type = 'client.reassigned'
      THEN 'Client reassigned to you' ELSE 'New client assigned to you' END,
    'A client has entered your portfolio. Open the notification to review the account.',
    NEW.created_at
  )
  ON CONFLICT (event_id, recipient_id, type) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_create_assignment_notification
AFTER INSERT ON public.activity_events
FOR EACH ROW EXECUTE FUNCTION private.create_assignment_notification();

-- ---------------------------------------------------------------------------
-- 4. Clients
-- ---------------------------------------------------------------------------

CREATE TABLE public.client_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9]+(?:_[a-z0-9]+)*$'),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  behavior public.client_status NOT NULL,
  color text NOT NULL DEFAULT 'neutral'
    CHECK (color IN ('neutral', 'blue', 'amber', 'green', 'red', 'purple')),
  display_order integer NOT NULL DEFAULT 0 CHECK (display_order >= 0),
  is_active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX client_statuses_name_unique ON public.client_statuses (lower(name));
CREATE UNIQUE INDEX client_statuses_default_behavior_unique
  ON public.client_statuses (behavior) WHERE is_default;

COMMENT ON COLUMN public.client_statuses.behavior IS
  'Stable behavior used by automation and indicators. Paused and Churn count as inactive.';

INSERT INTO public.client_statuses (key, name, description, behavior, color, display_order, is_default)
VALUES
  ('active', 'Active', 'Client with ads work in progress.', 'Active', 'green', 10, true),
  ('onboarding', 'Onboarding', 'Client being onboarded.', 'Onboarding', 'amber', 20, true),
  ('paused', 'Paused', 'Work on hold.', 'Paused', 'neutral', 30, true),
  ('churn', 'Churn', 'Client left.', 'Churn', 'red', 40, true);

CREATE TRIGGER trg_90_client_statuses_updated_at
BEFORE UPDATE ON public.client_statuses
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION private.protect_client_status_behavior()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.is_default AND NEW.behavior IS DISTINCT FROM OLD.behavior THEN
    RAISE EXCEPTION 'System-default status behavior cannot be changed.' USING ERRCODE = '23514';
  END IF;
  IF OLD.is_default AND NOT NEW.is_default THEN
    RAISE EXCEPTION 'Default statuses cannot lose their default mapping.' USING ERRCODE = '23514';
  END IF;
  IF OLD.is_default AND NOT NEW.is_active THEN
    RAISE EXCEPTION 'Default statuses cannot be archived.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_protect_client_status_behavior
BEFORE UPDATE ON public.client_statuses
FOR EACH ROW EXECUTE FUNCTION private.protect_client_status_behavior();

CREATE TABLE public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  business text,
  -- Client Partner (account manager). No default.
  assigned_am_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  offer public.client_offer,
  niche public.client_niche,
  status public.client_status NOT NULL DEFAULT 'Onboarding',
  status_id uuid NOT NULL REFERENCES public.client_statuses(id) ON DELETE RESTRICT,
  onboarding_form public.onboarding_form_status,
  ticket numeric(12, 2) CHECK (ticket IS NULL OR ticket >= 0),
  close_model public.close_model,
  monthly_ad_budget numeric(12, 2) CHECK (monthly_ad_budget IS NULL OR monthly_ad_budget >= 0),
  crm text,
  website_platform text,
  ad_account_id text,
  phase public.client_phase NOT NULL DEFAULT 'Onboarding',
  missing_from_client text,
  next_step text,
  last_update timestamptz NOT NULL DEFAULT now(),
  links text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON COLUMN public.clients.name IS 'Client person.';
COMMENT ON COLUMN public.clients.assigned_am_id IS 'Client Partner (CP) who owns the account.';
COMMENT ON COLUMN public.clients.phase IS 'Delivery stage (1-7) or Paused.';
COMMENT ON COLUMN public.clients.last_update IS
  'Touched automatically when phase, status, next step, missing info, onboarding form or an asset changes.';

CREATE UNIQUE INDEX clients_identity_unique
  ON public.clients (lower(btrim(name)), lower(btrim(coalesce(business, ''))));
CREATE INDEX idx_clients_assigned_am ON public.clients (assigned_am_id);
CREATE INDEX idx_clients_status_id ON public.clients (status_id);

-- Keeps status (behavior) and status_id (catalog entry) consistent.
CREATE OR REPLACE FUNCTION private.sync_client_status_catalog()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  selected public.client_statuses%ROWTYPE;
BEGIN
  IF NEW.status_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.status_id IS DISTINCT FROM OLD.status_id) THEN
    SELECT * INTO selected FROM public.client_statuses WHERE id = NEW.status_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Client status not found.' USING ERRCODE = '23503';
    END IF;
    IF NOT selected.is_active THEN
      RAISE EXCEPTION 'Archived client statuses cannot be newly assigned.' USING ERRCODE = '23514';
    END IF;
    NEW.status := selected.behavior;
  ELSIF NEW.status_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    SELECT * INTO selected FROM public.client_statuses
    WHERE behavior = NEW.status AND is_default;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No default catalog status exists for %.', NEW.status USING ERRCODE = '23514';
    END IF;
    NEW.status_id := selected.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_00_sync_client_status_catalog
BEFORE INSERT OR UPDATE OF status, status_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.sync_client_status_catalog();

CREATE OR REPLACE FUNCTION private.sync_clients_for_status_behavior()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.behavior IS DISTINCT FROM OLD.behavior THEN
    UPDATE public.clients SET status = NEW.behavior
    WHERE status_id = NEW.id AND status IS DISTINCT FROM NEW.behavior;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_20_sync_clients_for_status_behavior
AFTER UPDATE OF behavior ON public.client_statuses
FOR EACH ROW EXECUTE FUNCTION private.sync_clients_for_status_behavior();

-- Client Partners cannot reassign a client; only managers can.
CREATE OR REPLACE FUNCTION private.protect_managed_client_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user = 'authenticated' AND NOT private.is_manager()
     AND NEW.assigned_am_id IS DISTINCT FROM OLD.assigned_am_id THEN
    RAISE EXCEPTION 'Only managers can reassign a client.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_05_protect_managed_client_fields
BEFORE UPDATE OF assigned_am_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.protect_managed_client_fields();

CREATE OR REPLACE FUNCTION private.touch_client_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.last_update IS NOT DISTINCT FROM OLD.last_update
     AND (
       NEW.phase IS DISTINCT FROM OLD.phase
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.next_step IS DISTINCT FROM OLD.next_step
       OR NEW.missing_from_client IS DISTINCT FROM OLD.missing_from_client
       OR NEW.onboarding_form IS DISTINCT FROM OLD.onboarding_form
     ) THEN
    NEW.last_update := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_touch_client_update
BEFORE UPDATE ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.touch_client_update();

CREATE OR REPLACE FUNCTION private.capture_client_assignment_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  event_name text;
  previous_assigned_am_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.assigned_am_id IS NULL THEN
      RETURN NEW;
    END IF;
    event_name := 'client.assigned';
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

  INSERT INTO public.activity_events (
    event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload
  ) VALUES (
    event_name,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    coalesce(NEW.assigned_am_id, previous_assigned_am_id),
    NEW.id, 'client', NEW.id,
    jsonb_build_object(
      'previous_assigned_am_id', previous_assigned_am_id,
      'assigned_am_id', NEW.assigned_am_id
    )
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_capture_client_assignment_event
AFTER INSERT OR UPDATE OF assigned_am_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.capture_client_assignment_event();

CREATE OR REPLACE FUNCTION private.capture_client_phase_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.phase IS NOT DISTINCT FROM NEW.phase THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.activity_events (
    event_type, actor_id, recipient_id, client_id, subject_type, subject_id, payload
  ) VALUES (
    'client.phase_changed',
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    NEW.assigned_am_id, NEW.id, 'client', NEW.id,
    jsonb_build_object('previous_phase', OLD.phase, 'phase', NEW.phase)
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_capture_client_phase_event
AFTER UPDATE OF phase ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.capture_client_phase_event();

-- Asset checklist: one row per client x asset, created with the client.
CREATE TABLE public.client_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  asset public.client_asset NOT NULL,
  status public.asset_status NOT NULL DEFAULT 'Not started',
  link text,
  notes text,
  status_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_assets_client_asset_unique UNIQUE (client_id, asset)
);

CREATE OR REPLACE FUNCTION private.create_client_assets()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.client_assets (client_id, asset)
  SELECT NEW.id, asset
  FROM unnest(enum_range(NULL::public.client_asset)) AS asset
  ON CONFLICT (client_id, asset) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_create_client_assets
AFTER INSERT ON public.clients
FOR EACH ROW EXECUTE FUNCTION private.create_client_assets();

-- Asset rows are fixed: only status, link and notes change.
CREATE OR REPLACE FUNCTION private.normalize_client_asset()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.id := OLD.id;
  NEW.client_id := OLD.client_id;
  NEW.asset := OLD.asset;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_10_normalize_client_asset
BEFORE UPDATE ON public.client_assets
FOR EACH ROW EXECUTE FUNCTION private.normalize_client_asset();

CREATE OR REPLACE FUNCTION private.touch_client_from_asset()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.clients SET last_update = now() WHERE id = NEW.client_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_90_touch_client_from_asset
AFTER UPDATE OF status ON public.client_assets
FOR EACH ROW EXECUTE FUNCTION private.touch_client_from_asset();

-- ---------------------------------------------------------------------------
-- 5. Media buying
-- ---------------------------------------------------------------------------

CREATE TABLE public.performance_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  period date NOT NULL,
  period_end date NOT NULL,
  spend numeric(12, 2) CHECK (spend IS NULL OR spend >= 0),
  impressions bigint CHECK (impressions IS NULL OR impressions >= 0),
  clicks bigint CHECK (clicks IS NULL OR clicks >= 0),
  leads integer CHECK (leads IS NULL OR leads >= 0),
  booked_calls integer CHECK (booked_calls IS NULL OR booked_calls >= 0),
  ctr numeric GENERATED ALWAYS AS (
    CASE WHEN impressions > 0 THEN round(clicks::numeric * 100 / impressions, 2) END
  ) STORED,
  cpc numeric GENERATED ALWAYS AS (
    CASE WHEN clicks > 0 THEN round(spend / clicks, 2) END
  ) STORED,
  cpl numeric GENERATED ALWAYS AS (
    CASE WHEN leads > 0 THEN round(spend / leads, 2) END
  ) STORED,
  cost_per_booked_call numeric GENERATED ALWAYS AS (
    CASE WHEN booked_calls > 0 THEN round(spend / booked_calls, 2) END
  ) STORED,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT performance_reports_period_order CHECK (period_end >= period),
  CONSTRAINT performance_reports_clicks_le_impressions
    CHECK (clicks IS NULL OR impressions IS NULL OR clicks <= impressions),
  -- One report per client and exact period; the app upserts on it.
  CONSTRAINT performance_reports_client_period_unique UNIQUE (client_id, period, period_end)
);

COMMENT ON COLUMN public.performance_reports.ctr IS 'Calculated: clicks / impressions x 100.';

CREATE TRIGGER trg_reports_updated
BEFORE UPDATE ON public.performance_reports
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.performance_report_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.performance_reports(id) ON DELETE CASCADE,
  campaign_name text NOT NULL CHECK (btrim(campaign_name) <> ''),
  spend numeric(12, 2) CHECK (spend IS NULL OR spend >= 0),
  impressions bigint CHECK (impressions IS NULL OR impressions >= 0),
  clicks bigint CHECK (clicks IS NULL OR clicks >= 0),
  leads integer CHECK (leads IS NULL OR leads >= 0),
  booked_calls integer CHECK (booked_calls IS NULL OR booked_calls >= 0),
  ctr numeric GENERATED ALWAYS AS (
    CASE WHEN impressions > 0 THEN round(clicks::numeric * 100 / impressions, 2) END
  ) STORED,
  cpc numeric GENERATED ALWAYS AS (
    CASE WHEN clicks > 0 THEN round(spend / clicks, 2) END
  ) STORED,
  cpl numeric GENERATED ALWAYS AS (
    CASE WHEN leads > 0 THEN round(spend / leads, 2) END
  ) STORED,
  cost_per_booked_call numeric GENERATED ALWAYS AS (
    CASE WHEN booked_calls > 0 THEN round(spend / booked_calls, 2) END
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_performance_report_campaigns_report
  ON public.performance_report_campaigns (report_id);

-- Ad tests / idea bank
CREATE TABLE public.ad_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  status public.ad_test_status NOT NULL DEFAULT 'Idea',
  awareness_level public.awareness_level,
  format public.ad_format,
  angle text,
  hook text,
  creative_link text,
  campaign text,
  ad_set text,
  start_date date,
  end_date date,
  spend numeric(12, 2) CHECK (spend IS NULL OR spend >= 0),
  impressions bigint CHECK (impressions IS NULL OR impressions >= 0),
  clicks bigint CHECK (clicks IS NULL OR clicks >= 0),
  leads integer CHECK (leads IS NULL OR leads >= 0),
  booked_calls integer CHECK (booked_calls IS NULL OR booked_calls >= 0),
  ctr numeric GENERATED ALWAYS AS (
    CASE WHEN impressions > 0 THEN round(clicks::numeric * 100 / impressions, 2) END
  ) STORED,
  cpc numeric GENERATED ALWAYS AS (
    CASE WHEN clicks > 0 THEN round(spend / clicks, 2) END
  ) STORED,
  cpl numeric GENERATED ALWAYS AS (
    CASE WHEN leads > 0 THEN round(spend / leads, 2) END
  ) STORED,
  cost_per_booked_call numeric GENERATED ALWAYS AS (
    CASE WHEN booked_calls > 0 THEN round(spend / booked_calls, 2) END
  ) STORED,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ad_tests_date_order CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);

COMMENT ON COLUMN public.ad_tests.angle IS 'Angle / hypothesis being tested.';

CREATE INDEX idx_ad_tests_client ON public.ad_tests (client_id, created_at DESC);
CREATE INDEX idx_ad_tests_status ON public.ad_tests (status);

CREATE TRIGGER trg_ad_tests_updated
BEFORE UPDATE ON public.ad_tests
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. Row level security
-- ---------------------------------------------------------------------------

-- Ids of the clients the caller may access, evaluated once per query.
CREATE OR REPLACE FUNCTION private.accessible_client_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id FROM public.clients c
  WHERE private.is_active_user()
    AND (private.is_manager() OR c.assigned_am_id = auth.uid());
$$;

CREATE OR REPLACE FUNCTION private.accessible_report_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id FROM public.performance_reports r
  WHERE r.client_id IN (SELECT private.accessible_client_ids());
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_group_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_report_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_tests ENABLE ROW LEVEL SECURITY;

-- Explicit grants: nothing for anon, minimum for authenticated.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- profiles: read by active users; only the name is directly editable (own row).
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name) ON public.profiles TO authenticated;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT private.is_active_user()));
CREATE POLICY profiles_update_own_name ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid())) WITH CHECK (id = (SELECT auth.uid()));

-- operational groups
GRANT SELECT, INSERT, UPDATE ON public.operational_groups TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.operational_group_memberships TO authenticated;
CREATE POLICY operational_groups_select ON public.operational_groups
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
CREATE POLICY operational_groups_insert ON public.operational_groups
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
CREATE POLICY operational_groups_update ON public.operational_groups
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));
CREATE POLICY operational_group_memberships_select ON public.operational_group_memberships
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
CREATE POLICY operational_group_memberships_insert ON public.operational_group_memberships
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
CREATE POLICY operational_group_memberships_delete ON public.operational_group_memberships
  FOR DELETE TO authenticated USING ((SELECT private.is_manager()));

-- activity events: managers see all; others their portfolio and events directed at them.
GRANT SELECT ON public.activity_events TO authenticated;
CREATE POLICY activity_events_select ON public.activity_events
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_active_user())
    AND (
      (SELECT private.is_manager())
      OR recipient_id = (SELECT auth.uid())
      OR client_id IN (SELECT private.accessible_client_ids())
    )
  );

-- notifications: own inbox, only read_at is writable.
GRANT SELECT ON public.notifications TO authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;
CREATE POLICY notifications_select ON public.notifications
  FOR SELECT TO authenticated
  USING ((SELECT private.is_active_user()) AND recipient_id = (SELECT auth.uid()));
CREATE POLICY notifications_update ON public.notifications
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_active_user()) AND recipient_id = (SELECT auth.uid()))
  WITH CHECK ((SELECT private.is_active_user()) AND recipient_id = (SELECT auth.uid()));

-- client status catalog
GRANT SELECT, INSERT, UPDATE ON public.client_statuses TO authenticated;
CREATE POLICY client_statuses_select ON public.client_statuses
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));
CREATE POLICY client_statuses_insert ON public.client_statuses
  FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_manager()));
CREATE POLICY client_statuses_update ON public.client_statuses
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_manager())) WITH CHECK ((SELECT private.is_manager()));

-- clients: policies read the row's own columns (a self-referencing helper breaks
-- INSERT ... RETURNING). CPs create clients only for themselves.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clients TO authenticated;
CREATE POLICY clients_select ON public.clients
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_active_user())
    AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
  );
CREATE POLICY clients_insert ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.is_active_user())
    AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
  );
CREATE POLICY clients_update ON public.clients
  FOR UPDATE TO authenticated
  USING (
    (SELECT private.is_active_user())
    AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
  )
  WITH CHECK (
    (SELECT private.is_active_user())
    AND ((SELECT private.is_manager()) OR assigned_am_id = (SELECT auth.uid()))
  );
CREATE POLICY clients_delete ON public.clients
  FOR DELETE TO authenticated USING ((SELECT private.is_manager()));

-- client assets: rows are created by trigger; users only update them.
GRANT SELECT ON public.client_assets TO authenticated;
GRANT UPDATE (status, link, notes) ON public.client_assets TO authenticated;
CREATE POLICY client_assets_select ON public.client_assets
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY client_assets_update ON public.client_assets
  FOR UPDATE TO authenticated
  USING (client_id IN (SELECT private.accessible_client_ids()))
  WITH CHECK (client_id IN (SELECT private.accessible_client_ids()));

-- performance reports, campaigns and ad tests follow the client's portfolio.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.performance_reports TO authenticated;
CREATE POLICY performance_reports_select ON public.performance_reports
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY performance_reports_insert ON public.performance_reports
  FOR INSERT TO authenticated WITH CHECK (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY performance_reports_update ON public.performance_reports
  FOR UPDATE TO authenticated
  USING (client_id IN (SELECT private.accessible_client_ids()))
  WITH CHECK (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY performance_reports_delete ON public.performance_reports
  FOR DELETE TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.performance_report_campaigns TO authenticated;
CREATE POLICY performance_report_campaigns_select ON public.performance_report_campaigns
  FOR SELECT TO authenticated USING (report_id IN (SELECT private.accessible_report_ids()));
CREATE POLICY performance_report_campaigns_insert ON public.performance_report_campaigns
  FOR INSERT TO authenticated WITH CHECK (report_id IN (SELECT private.accessible_report_ids()));
CREATE POLICY performance_report_campaigns_update ON public.performance_report_campaigns
  FOR UPDATE TO authenticated
  USING (report_id IN (SELECT private.accessible_report_ids()))
  WITH CHECK (report_id IN (SELECT private.accessible_report_ids()));
CREATE POLICY performance_report_campaigns_delete ON public.performance_report_campaigns
  FOR DELETE TO authenticated USING (report_id IN (SELECT private.accessible_report_ids()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ad_tests TO authenticated;
CREATE POLICY ad_tests_select ON public.ad_tests
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY ad_tests_insert ON public.ad_tests
  FOR INSERT TO authenticated WITH CHECK (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY ad_tests_update ON public.ad_tests
  FOR UPDATE TO authenticated
  USING (client_id IN (SELECT private.accessible_client_ids()))
  WITH CHECK (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY ad_tests_delete ON public.ad_tests
  FOR DELETE TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));

-- ---------------------------------------------------------------------------
-- 7. Views (security_invoker: caller's RLS applies)
-- ---------------------------------------------------------------------------

-- Stage n of 7 (null while Paused) and assets approved out of 9.
CREATE VIEW public.client_progress WITH (security_invoker = true) AS
SELECT
  c.id AS client_id,
  c.phase,
  CASE WHEN c.phase = 'Paused' THEN NULL
    ELSE array_position(enum_range(NULL::public.client_phase), c.phase)
  END AS stage_number,
  7 AS stage_total,
  count(a.id) FILTER (WHERE a.status = 'Approved')::int AS assets_done,
  count(a.id)::int AS assets_total,
  count(a.id) FILTER (WHERE a.status = 'In progress')::int AS assets_in_progress,
  count(a.id) FILTER (WHERE a.status = 'Sent')::int AS assets_sent,
  count(a.id) FILTER (WHERE a.status = 'Not approved')::int AS assets_not_approved,
  max(a.status_changed_at) AS last_asset_update
FROM public.clients c
LEFT JOIN public.client_assets a ON a.client_id = c.id
GROUP BY c.id, c.phase;

-- Current month to date per client. Every day counts once: on overlapping days
-- the most specific report wins, then month fit and recency; each report
-- contributes only the share of its totals for the days it owns.
CREATE VIEW public.client_performance_month_to_date WITH (security_invoker = true) AS
WITH bounds AS (
  SELECT
    date_trunc('month', current_date)::date AS current_start,
    current_date AS current_end,
    (date_trunc('month', current_date) - interval '1 month')::date AS previous_start
),
windows AS (
  SELECT 'current'::text AS window_key, current_start AS window_start, current_end AS window_end
  FROM bounds
  UNION ALL
  SELECT 'previous', previous_start,
    least(previous_start + (current_end - current_start), current_start - 1)
  FROM bounds
),
report_days AS (
  SELECT
    r.id AS report_id,
    r.client_id,
    day::date AS day,
    (r.period_end - r.period + 1) AS report_days,
    (
      (r.period_end - r.period + 1)
      - (
        least(r.period_end, (date_trunc('month', day) + interval '1 month - 1 day')::date)
        - greatest(r.period, date_trunc('month', day)::date) + 1
      )
    ) AS days_outside_month,
    r.updated_at,
    r.created_at
  FROM public.performance_reports r
  CROSS JOIN bounds
  CROSS JOIN LATERAL generate_series(
    greatest(r.period, bounds.previous_start),
    least(r.period_end, bounds.current_end),
    interval '1 day'
  ) AS day
  WHERE r.period <= bounds.current_end AND r.period_end >= bounds.previous_start
),
day_owner AS (
  SELECT DISTINCT ON (client_id, day) client_id, day, report_id
  FROM report_days
  ORDER BY client_id, day, report_days ASC, days_outside_month ASC,
    updated_at DESC, created_at DESC, report_id DESC
),
owned AS (
  SELECT o.client_id, w.window_key, o.report_id,
    count(*)::int AS owned_days, min(o.day) AS covered_from, max(o.day) AS covered_to
  FROM day_owner o
  JOIN windows w ON o.day BETWEEN w.window_start AND w.window_end
  GROUP BY o.client_id, w.window_key, o.report_id
),
pieces AS (
  SELECT owned.client_id, owned.window_key, owned.owned_days, owned.covered_from, owned.covered_to,
    owned.owned_days::numeric / (r.period_end - r.period + 1) AS share,
    r.spend, r.impressions, r.clicks, r.leads, r.booked_calls
  FROM owned
  JOIN public.performance_reports r ON r.id = owned.report_id
),
totals AS (
  SELECT client_id, window_key,
    count(*)::int AS report_count,
    min(covered_from) AS covered_from,
    max(covered_to) AS covered_to,
    sum(owned_days)::int AS covered_days,
    sum(spend * share) AS spend,
    sum(impressions * share) AS impressions,
    sum(clicks * share) AS clicks,
    sum(leads * share) AS leads,
    sum(booked_calls * share) AS booked_calls
  FROM pieces
  GROUP BY client_id, window_key
)
SELECT
  c.id AS client_id,
  cw.window_start,
  cw.window_end,
  coalesce(cur.report_count, 0) AS report_count,
  cur.covered_from,
  cur.covered_to,
  coalesce(cur.covered_days, 0) AS covered_days,
  round(cur.spend, 2) AS spend,
  round(cur.impressions) AS impressions,
  round(cur.clicks) AS clicks,
  round(cur.leads, 1) AS leads,
  round(cur.booked_calls, 1) AS booked_calls,
  CASE WHEN cur.impressions > 0 THEN round(cur.clicks * 100 / cur.impressions, 2) END AS ctr,
  CASE WHEN cur.clicks > 0 THEN round(cur.spend / cur.clicks, 2) END AS cpc,
  CASE WHEN cur.leads > 0 THEN round(cur.spend / cur.leads, 2) END AS cpl,
  CASE WHEN cur.booked_calls > 0 THEN round(cur.spend / cur.booked_calls, 2) END AS cost_per_booked_call,
  pw.window_start AS previous_window_start,
  pw.window_end AS previous_window_end,
  coalesce(prev.covered_days, 0) AS previous_covered_days,
  round(prev.spend, 2) AS previous_spend,
  round(prev.leads, 1) AS previous_leads,
  round(prev.booked_calls, 1) AS previous_booked_calls,
  CASE WHEN prev.leads > 0 THEN round(prev.spend / prev.leads, 2) END AS previous_cpl
FROM public.clients c
CROSS JOIN (SELECT * FROM windows WHERE window_key = 'current') cw
CROSS JOIN (SELECT * FROM windows WHERE window_key = 'previous') pw
LEFT JOIN totals cur ON cur.client_id = c.id AND cur.window_key = 'current'
LEFT JOIN totals prev ON prev.client_id = c.id AND prev.window_key = 'previous';

-- One row per client with the operational signals the dashboard and the
-- action queue use. Paused and Churn clients are inactive: risk 0.
CREATE VIEW public.client_risk_overview WITH (security_invoker = true) AS
WITH tests AS (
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
    c.status,
    c.status_id,
    c.assigned_am_id,
    c.offer,
    c.niche,
    c.phase,
    p.stage_number,
    p.assets_done,
    p.assets_total,
    p.assets_sent,
    p.assets_not_approved,
    c.next_step,
    c.missing_from_client,
    c.onboarding_form,
    c.last_update,
    (current_date - c.last_update::date) AS days_since_update,
    coalesce(t.ad_tests_total, 0) AS ad_tests_total,
    coalesce(t.ad_tests_live, 0) AS ad_tests_live,
    coalesce(t.ad_tests_winners, 0) AS ad_tests_winners,
    m.spend AS latest_spend,
    m.leads AS latest_leads,
    m.booked_calls AS latest_booked_calls,
    m.cpl AS latest_cpl,
    m.cost_per_booked_call AS latest_cost_per_booked_call,
    m.covered_from AS latest_period,
    m.covered_to AS latest_period_end,
    c.status IN ('Paused', 'Churn') AS is_inactive
  FROM public.clients c
  JOIN public.client_progress p ON p.client_id = c.id
  LEFT JOIN tests t ON t.client_id = c.id
  LEFT JOIN public.client_performance_month_to_date m ON m.client_id = c.id
)
SELECT
  base.*,
  CASE WHEN base.is_inactive THEN 0 ELSE
    base.assets_not_approved * 2
    + CASE WHEN coalesce(btrim(base.missing_from_client), '') <> '' THEN 2 ELSE 0 END
    + CASE WHEN base.onboarding_form = 'Missing Info' THEN 1 ELSE 0 END
    + CASE WHEN base.days_since_update >= 14 THEN 3
           WHEN base.days_since_update >= 7 THEN 1 ELSE 0 END
    + CASE WHEN coalesce(btrim(base.next_step), '') = '' THEN 1 ELSE 0 END
    + CASE WHEN base.phase IN ('Go live', 'Optimize', 'Scale') AND base.latest_period IS NULL
           THEN 2 ELSE 0 END
  END AS risk_score
FROM base;

-- Manager-only aggregate per Client Partner.
CREATE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT
  r.assigned_am_id AS am_id,
  count(*)::int AS clients,
  count(*) FILTER (WHERE r.status = 'Active')::int AS clients_active,
  count(*) FILTER (WHERE r.status = 'Onboarding')::int AS clients_onboarding,
  count(*) FILTER (WHERE r.status = 'Paused')::int AS clients_paused,
  count(*) FILTER (WHERE r.status = 'Churn')::int AS clients_churn,
  count(*) FILTER (WHERE NOT r.is_inactive AND r.phase IN ('Onboarding', 'Build', 'Approval', 'Editing'))::int
    AS clients_building,
  count(*) FILTER (WHERE NOT r.is_inactive AND r.phase IN ('Go live', 'Optimize', 'Scale'))::int
    AS clients_live,
  coalesce(sum(r.assets_done) FILTER (WHERE NOT r.is_inactive), 0)::int AS assets_done,
  coalesce(sum(r.assets_total) FILTER (WHERE NOT r.is_inactive), 0)::int AS assets_total,
  coalesce(sum(r.assets_sent) FILTER (WHERE NOT r.is_inactive), 0)::int AS assets_awaiting_approval,
  coalesce(sum(r.assets_not_approved) FILTER (WHERE NOT r.is_inactive), 0)::int AS assets_not_approved,
  count(*) FILTER (WHERE NOT r.is_inactive AND coalesce(btrim(r.missing_from_client), '') <> '')::int
    AS clients_missing_info,
  count(*) FILTER (WHERE NOT r.is_inactive AND r.days_since_update >= 14)::int AS clients_stale,
  count(*) FILTER (
    WHERE NOT r.is_inactive AND r.phase IN ('Go live', 'Optimize', 'Scale') AND r.latest_period IS NULL
  )::int AS clients_no_report,
  coalesce(sum(r.ad_tests_live), 0)::int AS ad_tests_live,
  coalesce(sum(r.latest_spend), 0)::numeric AS spend,
  coalesce(sum(r.latest_leads), 0)::numeric AS leads,
  coalesce(sum(r.latest_booked_calls), 0)::numeric AS booked_calls
FROM public.client_risk_overview r
WHERE (SELECT private.is_manager())
GROUP BY r.assigned_am_id;

CREATE VIEW public.operational_group_portfolio WITH (security_invoker = true) AS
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

REVOKE ALL ON public.client_progress, public.client_performance_month_to_date,
  public.client_risk_overview, public.am_operation_overview, public.operational_group_portfolio
  FROM anon, authenticated;
GRANT SELECT ON public.client_progress, public.client_performance_month_to_date,
  public.client_risk_overview, public.am_operation_overview, public.operational_group_portfolio
  TO authenticated;
GRANT ALL ON public.client_progress, public.client_performance_month_to_date,
  public.client_risk_overview, public.am_operation_overview, public.operational_group_portfolio
  TO service_role;

-- ---------------------------------------------------------------------------
-- 8. RPCs (SECURITY DEFINER, each re-checks the caller)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_user_role(target_user_id uuid, requested_role public.user_role)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  IF requested_role IS NULL THEN
    RAISE EXCEPTION 'Choose a valid role.' USING ERRCODE = '22004';
  END IF;

  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only active administrators can change roles.' USING ERRCODE = '42501';
  END IF;
  IF target_user_id = actor.id THEN
    RAISE EXCEPTION 'You cannot change your own role.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT target.is_active THEN
    RAISE EXCEPTION 'Restore this account before changing its role.' USING ERRCODE = '23514';
  END IF;
  IF target.role = requested_role THEN
    RETURN;
  END IF;
  IF requested_role = 'tech'
     AND EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'Reassign this person''s clients before changing the role to Tech.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.profiles SET role = requested_role WHERE id = target_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.offboard_team_member(target_user_id uuid, reassign_to_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
  recipient public.profiles%ROWTYPE;
  moved_clients integer := 0;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can offboard team members.' USING ERRCODE = '42501';
  END IF;
  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot deactivate your own access.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT target.is_active THEN
    RAISE EXCEPTION 'This account is already deactivated.' USING ERRCODE = '23514';
  END IF;
  IF target.role IN ('admin', 'manager') AND actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can offboard managers or administrators.'
      USING ERRCODE = '42501';
  END IF;
  IF target.role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id <> target.id AND p.role = 'admin' AND p.is_active
  ) THEN
    RAISE EXCEPTION 'The last active administrator cannot be deactivated.' USING ERRCODE = '23514';
  END IF;

  IF reassign_to_id IS NOT NULL THEN
    IF reassign_to_id = target_user_id THEN
      RAISE EXCEPTION 'The portfolio must be assigned to someone else.' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO recipient FROM public.profiles WHERE id = reassign_to_id;
    IF NOT FOUND OR NOT recipient.is_active THEN
      RAISE EXCEPTION 'Choose an active Client Partner for the portfolio.' USING ERRCODE = '23514';
    END IF;
    IF recipient.role = 'tech' THEN
      RAISE EXCEPTION 'A technical user cannot own a client portfolio.' USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'Choose an active Client Partner to receive this portfolio.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.clients SET assigned_am_id = reassign_to_id WHERE assigned_am_id = target_user_id;
  GET DIAGNOSTICS moved_clients = ROW_COUNT;

  DELETE FROM public.operational_group_memberships WHERE profile_id = target_user_id;

  UPDATE public.profiles
  SET role = 'account_manager', is_active = false, deactivated_at = now()
  WHERE id = target_user_id;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES (
    'user.offboarded', auth.uid(), target_user_id, 'profile', target_user_id,
    jsonb_build_object('previous_role', target.role, 'reassigned_to', reassign_to_id,
      'moved_clients', moved_clients)
  );

  RETURN moved_clients;
END;
$$;

CREATE OR REPLACE FUNCTION public.reactivate_team_member(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can reactivate team members.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF target.is_active THEN
    RAISE EXCEPTION 'This account is already active.' USING ERRCODE = '23514';
  END IF;
  IF target.role IN ('admin', 'manager') AND actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can reactivate managers or administrators.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
  SET role = 'account_manager', is_active = true, deactivated_at = NULL
  WHERE id = target_user_id;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES ('user.reactivated', auth.uid(), target_user_id, 'profile', target_user_id,
    jsonb_build_object('role', 'account_manager'));
END;
$$;

-- Transactional CSV import. Input: JSON array of objects with row_number, name,
-- business, assigned_am_id and the optional client fields. Rows whose
-- name + business already exist are skipped, never duplicated.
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

  -- Validate everything before the first insert.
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

    IF coalesce(item->>'assigned_am_id', '') !~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Row %: Client Partner is required.', row_value USING ERRCODE = '23502';
    END IF;
    assigned_value := (item->>'assigned_am_id')::uuid;
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles t
      WHERE t.id = assigned_value AND t.is_active AND t.role <> 'tech'
    ) THEN
      RAISE EXCEPTION 'Row %: Client Partner is not active.', row_value USING ERRCODE = '23514';
    END IF;
    IF NOT actor.is_manager AND assigned_value <> actor.id THEN
      RAISE EXCEPTION 'Client Partners can import clients only into their own portfolio.'
        USING ERRCODE = '42501';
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

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(batch) AS e(item)
    GROUP BY (e.item->>'row_number')::integer HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload contains repeated row numbers.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(batch) AS e(item)
    GROUP BY lower(btrim(e.item->>'name')), lower(btrim(coalesce(e.item->>'business', '')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload repeats the same client and business.' USING ERRCODE = '23505';
  END IF;

  FOR item IN
    SELECT value FROM jsonb_array_elements(batch) ORDER BY (value->>'row_number')::integer
  LOOP
    row_value := (item->>'row_number')::integer;
    name_value := btrim(item->>'name');
    business_value := nullif(btrim(item->>'business'), '');
    created_id := NULL;

    INSERT INTO public.clients (
      name, business, assigned_am_id, offer, niche, status, onboarding_form, ticket,
      close_model, monthly_ad_budget, crm, website_platform, ad_account_id, phase,
      missing_from_client, next_step, links, notes
    ) VALUES (
      name_value,
      business_value,
      (item->>'assigned_am_id')::uuid,
      nullif(btrim(item->>'offer'), '')::public.client_offer,
      nullif(btrim(item->>'niche'), '')::public.client_niche,
      coalesce(nullif(btrim(item->>'status'), '')::public.client_status, 'Onboarding'),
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

-- Function privileges: nothing executable by anon; trigger functions not callable
-- by anyone; RLS helpers only for authenticated (they live in the private schema).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.is_active_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_manager() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.accessible_client_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.accessible_report_ids() TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.user_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.offboard_team_member(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reactivate_team_member(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO authenticated, service_role;

-- Future objects created in public do not become reachable by anon by default.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;

COMMIT;
