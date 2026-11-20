-- Media Buying Hub V19.3 — fast portfolio row security
--
-- Problem: every child-table policy called can_access_client(client_id) once
-- PER ROW (each call runs 3 lookups). With ~7k checklist rows the portfolio
-- views (client_progress, client_risk_overview, am_operation_overview) passed
-- Supabase's 8 s statement timeout and the app stayed on "Loading...".
--
-- Fix: accessible_client_ids() returns the caller's allowed client ids once per
-- query; every policy that used can_access_client(client_id) is rewritten to
-- client_id IN (SELECT public.accessible_client_ids()). Same access rule
-- (active user; managers see all, AMs see their own portfolio), evaluated once.
--
-- Idempotent: safe to run more than once.

BEGIN;

CREATE OR REPLACE FUNCTION public.accessible_client_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id
  FROM public.clients c
  WHERE public.is_active_user()
    AND (public.is_manager() OR c.assigned_am_id = auth.uid());
$$;

REVOKE ALL ON FUNCTION public.accessible_client_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accessible_client_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.accessible_client_ids() TO service_role;

DO $$
DECLARE
  pol record;
  new_qual text;
  new_check text;
  role_list text;
  stmt text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') LIKE '%can_access_client(client_id)%'
        OR coalesce(with_check, '') LIKE '%can_access_client(client_id)%'
      )
  LOOP
    new_qual := replace(pol.qual, 'can_access_client(client_id)',
      '(client_id IN ( SELECT accessible_client_ids() AS accessible_client_ids))');
    new_check := replace(pol.with_check, 'can_access_client(client_id)',
      '(client_id IN ( SELECT accessible_client_ids() AS accessible_client_ids))');
    SELECT string_agg(quote_ident(r), ', ') INTO role_list FROM unnest(pol.roles) r;

    EXECUTE format('DROP POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);

    stmt := format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      pol.policyname, pol.schemaname, pol.tablename, pol.permissive, pol.cmd, role_list
    );
    IF new_qual IS NOT NULL THEN
      stmt := stmt || ' USING (' || new_qual || ')';
    END IF;
    IF new_check IS NOT NULL THEN
      stmt := stmt || ' WITH CHECK (' || new_check || ')';
    END IF;
    EXECUTE stmt;
  END LOOP;
END
$$;

-- Same per-row problem for checklist definitions: every template item and
-- phase row called can_read_checklist_version(template_version_id), and the
-- "current task" lookup reads them once per client.
CREATE OR REPLACE FUNCTION public.readable_checklist_version_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT version.id
  FROM public.checklist_template_versions version
  WHERE public.is_active_user()
    AND (public.is_manager() OR version.status IN ('published', 'archived'));
$$;

REVOKE ALL ON FUNCTION public.readable_checklist_version_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.readable_checklist_version_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.readable_checklist_version_ids() TO service_role;

DO $$
DECLARE
  pol record;
  new_qual text;
  new_check text;
  role_list text;
  stmt text;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('checklist_template_items', 'checklist_template_phases')
      AND (
        coalesce(qual, '') LIKE '%can_read_checklist_version(template_version_id)%'
        OR coalesce(with_check, '') LIKE '%can_read_checklist_version(template_version_id)%'
      )
  LOOP
    new_qual := replace(pol.qual, 'can_read_checklist_version(template_version_id)',
      '(template_version_id IN ( SELECT readable_checklist_version_ids() AS readable_checklist_version_ids))');
    new_check := replace(pol.with_check, 'can_read_checklist_version(template_version_id)',
      '(template_version_id IN ( SELECT readable_checklist_version_ids() AS readable_checklist_version_ids))');
    SELECT string_agg(quote_ident(r), ', ') INTO role_list FROM unnest(pol.roles) r;

    EXECUTE format('DROP POLICY %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);

    stmt := format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      pol.policyname, pol.schemaname, pol.tablename, pol.permissive, pol.cmd, role_list
    );
    IF new_qual IS NOT NULL THEN
      stmt := stmt || ' USING (' || new_qual || ')';
    END IF;
    IF new_check IS NOT NULL THEN
      stmt := stmt || ' WITH CHECK (' || new_check || ')';
    END IF;
    EXECUTE stmt;
  END LOOP;
END
$$;

COMMIT;

-- Verification: both *_still_per_row must be 0 and both fast_* > 0.
SELECT
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public'
      AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%can_access_client(client_id)%'
  ) AS policies_still_per_row,
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public'
      AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%accessible_client_ids()%'
  ) AS fast_policies,
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('checklist_template_items', 'checklist_template_phases')
      AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%can_read_checklist_version(template_version_id)%'
  ) AS checklist_policies_still_per_row,
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public'
      AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%readable_checklist_version_ids()%'
  ) AS fast_checklist_policies;
