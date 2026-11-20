-- AM Manager V9.3 — isolamento real de carteira por RLS
--
-- Depois desta migration:
--   * managers ativos acessam toda a carteira;
--   * AMs ativos acessam somente clientes atribuídos a eles;
--   * AMs criam clientes somente para si e não podem reatribuí-los;
--   * usuários inativos não acessam dados operacionais;
--   * tabelas filhas herdam a autorização do cliente pai.

BEGIN;

-- Helpers SECURITY DEFINER evitam recursão nas policies. O search_path fixo e
-- os privilégios explícitos limitam a superfície dessas funções.
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT coalesce((
    SELECT p.is_active
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO service_role;

CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT coalesce((
    SELECT p.is_manager AND p.is_active
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_manager() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_manager() TO service_role;

CREATE OR REPLACE FUNCTION public.can_access_client(target_client_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.is_active_user()
    AND EXISTS (
      SELECT 1
      FROM public.clients c
      WHERE c.id = target_client_id
        AND (public.is_manager() OR c.assigned_am_id = auth.uid())
    );
$$;

REVOKE ALL ON FUNCTION public.can_access_client(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_client(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.can_access_report(target_report_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.performance_reports r
    WHERE r.id = target_report_id
      AND public.can_access_client(r.client_id)
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_report(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_report(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_report(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- Clientes
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "authenticated can read clients" ON public.clients;
DROP POLICY IF EXISTS "authenticated can insert clients" ON public.clients;
DROP POLICY IF EXISTS "authenticated can update clients" ON public.clients;
DROP POLICY IF EXISTS "authenticated can delete clients" ON public.clients;
DROP POLICY IF EXISTS "managers can delete clients" ON public.clients;

CREATE POLICY "portfolio members can read clients" ON public.clients
  FOR SELECT TO authenticated
  USING (public.can_access_client(id));

CREATE POLICY "portfolio members can insert clients" ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_user()
    AND (public.is_manager() OR assigned_am_id = auth.uid())
  );

CREATE POLICY "portfolio members can update clients" ON public.clients
  FOR UPDATE TO authenticated
  USING (public.can_access_client(id))
  WITH CHECK (
    public.is_active_user()
    AND (public.is_manager() OR assigned_am_id = auth.uid())
  );

CREATE POLICY "managers can delete clients" ON public.clients
  FOR DELETE TO authenticated
  USING (public.is_manager());

-- ---------------------------------------------------------------------------
-- Tabelas filhas diretas de clients
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "authenticated can read checklist" ON public.client_checklist_items;
DROP POLICY IF EXISTS "authenticated can insert checklist" ON public.client_checklist_items;
DROP POLICY IF EXISTS "authenticated can update checklist" ON public.client_checklist_items;
DROP POLICY IF EXISTS "authenticated can delete checklist" ON public.client_checklist_items;

CREATE POLICY "portfolio members can read checklist" ON public.client_checklist_items
  FOR SELECT TO authenticated USING (public.can_access_client(client_id));
CREATE POLICY "portfolio members can insert checklist" ON public.client_checklist_items
  FOR INSERT TO authenticated WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can update checklist" ON public.client_checklist_items
  FOR UPDATE TO authenticated
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can delete checklist" ON public.client_checklist_items
  FOR DELETE TO authenticated USING (public.can_access_client(client_id));

DROP POLICY IF EXISTS "authenticated can read commitments" ON public.client_commitments;
DROP POLICY IF EXISTS "authenticated can insert commitments" ON public.client_commitments;
DROP POLICY IF EXISTS "authenticated can update commitments" ON public.client_commitments;
DROP POLICY IF EXISTS "authenticated can delete commitments" ON public.client_commitments;

CREATE POLICY "portfolio members can read commitments" ON public.client_commitments
  FOR SELECT TO authenticated USING (public.can_access_client(client_id));
CREATE POLICY "portfolio members can insert commitments" ON public.client_commitments
  FOR INSERT TO authenticated WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can update commitments" ON public.client_commitments
  FOR UPDATE TO authenticated
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can delete commitments" ON public.client_commitments
  FOR DELETE TO authenticated USING (public.can_access_client(client_id));

DROP POLICY IF EXISTS "authenticated can read reports" ON public.performance_reports;
DROP POLICY IF EXISTS "authenticated can insert reports" ON public.performance_reports;
DROP POLICY IF EXISTS "authenticated can update reports" ON public.performance_reports;
DROP POLICY IF EXISTS "authenticated can delete reports" ON public.performance_reports;

CREATE POLICY "portfolio members can read reports" ON public.performance_reports
  FOR SELECT TO authenticated USING (public.can_access_client(client_id));
CREATE POLICY "portfolio members can insert reports" ON public.performance_reports
  FOR INSERT TO authenticated WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can update reports" ON public.performance_reports
  FOR UPDATE TO authenticated
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can delete reports" ON public.performance_reports
  FOR DELETE TO authenticated USING (public.can_access_client(client_id));

DROP POLICY IF EXISTS "authenticated can read pricing checks" ON public.product_pricing_checks;
DROP POLICY IF EXISTS "authenticated can insert pricing checks" ON public.product_pricing_checks;
DROP POLICY IF EXISTS "authenticated can update pricing checks" ON public.product_pricing_checks;
DROP POLICY IF EXISTS "authenticated can delete pricing checks" ON public.product_pricing_checks;

CREATE POLICY "portfolio members can read pricing checks" ON public.product_pricing_checks
  FOR SELECT TO authenticated USING (public.can_access_client(client_id));
CREATE POLICY "portfolio members can insert pricing checks" ON public.product_pricing_checks
  FOR INSERT TO authenticated WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can update pricing checks" ON public.product_pricing_checks
  FOR UPDATE TO authenticated
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can delete pricing checks" ON public.product_pricing_checks
  FOR DELETE TO authenticated USING (public.can_access_client(client_id));

DROP POLICY IF EXISTS "authenticated can read test slots" ON public.client_test_slots;
DROP POLICY IF EXISTS "authenticated can insert test slots" ON public.client_test_slots;
DROP POLICY IF EXISTS "authenticated can update test slots" ON public.client_test_slots;
DROP POLICY IF EXISTS "authenticated can delete test slots" ON public.client_test_slots;

CREATE POLICY "portfolio members can read test slots" ON public.client_test_slots
  FOR SELECT TO authenticated USING (public.can_access_client(client_id));
CREATE POLICY "portfolio members can insert test slots" ON public.client_test_slots
  FOR INSERT TO authenticated WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can update test slots" ON public.client_test_slots
  FOR UPDATE TO authenticated
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can delete test slots" ON public.client_test_slots
  FOR DELETE TO authenticated USING (public.can_access_client(client_id));

DROP POLICY IF EXISTS "authenticated can read setup checks" ON public.client_setup_checks;
DROP POLICY IF EXISTS "authenticated can insert setup checks" ON public.client_setup_checks;
DROP POLICY IF EXISTS "authenticated can update setup checks" ON public.client_setup_checks;
DROP POLICY IF EXISTS "authenticated can delete setup checks" ON public.client_setup_checks;

CREATE POLICY "portfolio members can read setup checks" ON public.client_setup_checks
  FOR SELECT TO authenticated USING (public.can_access_client(client_id));
CREATE POLICY "portfolio members can insert setup checks" ON public.client_setup_checks
  FOR INSERT TO authenticated WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can update setup checks" ON public.client_setup_checks
  FOR UPDATE TO authenticated
  USING (public.can_access_client(client_id))
  WITH CHECK (public.can_access_client(client_id));
CREATE POLICY "portfolio members can delete setup checks" ON public.client_setup_checks
  FOR DELETE TO authenticated USING (public.can_access_client(client_id));

-- Campanhas chegam ao cliente por performance_reports.
DROP POLICY IF EXISTS "authenticated can read report campaigns" ON public.performance_report_campaigns;
DROP POLICY IF EXISTS "authenticated can insert report campaigns" ON public.performance_report_campaigns;
DROP POLICY IF EXISTS "authenticated can update report campaigns" ON public.performance_report_campaigns;
DROP POLICY IF EXISTS "authenticated can delete report campaigns" ON public.performance_report_campaigns;

CREATE POLICY "portfolio members can read report campaigns" ON public.performance_report_campaigns
  FOR SELECT TO authenticated USING (public.can_access_report(report_id));
CREATE POLICY "portfolio members can insert report campaigns" ON public.performance_report_campaigns
  FOR INSERT TO authenticated WITH CHECK (public.can_access_report(report_id));
CREATE POLICY "portfolio members can update report campaigns" ON public.performance_report_campaigns
  FOR UPDATE TO authenticated
  USING (public.can_access_report(report_id))
  WITH CHECK (public.can_access_report(report_id));
CREATE POLICY "portfolio members can delete report campaigns" ON public.performance_report_campaigns
  FOR DELETE TO authenticated USING (public.can_access_report(report_id));

-- ---------------------------------------------------------------------------
-- Dados globais
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "authenticated can read template" ON public.checklist_template_items;
CREATE POLICY "active users can read template" ON public.checklist_template_items
  FOR SELECT TO authenticated USING (public.is_active_user());

DROP POLICY IF EXISTS "authenticated can read pricing assumptions" ON public.pricing_assumptions;
DROP POLICY IF EXISTS "authenticated can insert pricing assumptions" ON public.pricing_assumptions;
DROP POLICY IF EXISTS "authenticated can update pricing assumptions" ON public.pricing_assumptions;
DROP POLICY IF EXISTS "authenticated can delete pricing assumptions" ON public.pricing_assumptions;

CREATE POLICY "active users can read pricing assumptions" ON public.pricing_assumptions
  FOR SELECT TO authenticated USING (public.is_active_user());
CREATE POLICY "managers can insert pricing assumptions" ON public.pricing_assumptions
  FOR INSERT TO authenticated WITH CHECK (public.is_manager());
CREATE POLICY "managers can update pricing assumptions" ON public.pricing_assumptions
  FOR UPDATE TO authenticated USING (public.is_manager()) WITH CHECK (public.is_manager());
CREATE POLICY "managers can delete pricing assumptions" ON public.pricing_assumptions
  FOR DELETE TO authenticated USING (public.is_manager());

-- A view agregada de gestão é manager-only até quando chamada diretamente pela API.
CREATE OR REPLACE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT
  r.assigned_am_id AS am_id,
  count(*)::int AS clients,
  count(*) FILTER (WHERE r.status = 'Start')::int AS clients_start,
  count(*) FILTER (WHERE r.status = 'Onboarding')::int AS clients_onboarding,
  count(*) FILTER (WHERE r.status = 'Live')::int AS clients_live,
  count(*) FILTER (WHERE r.status = 'Sleeping')::int AS clients_sleeping,
  count(*) FILTER (WHERE r.priority = 'Critical')::int AS clients_critical,
  count(*) FILTER (WHERE r.priority = 'High')::int AS clients_high,
  sum(r.checklist_done)::int AS checklist_done,
  sum(r.checklist_total)::int AS checklist_total,
  sum(r.products_filled)::int AS tests_running,
  sum(r.funnels_shipped)::int AS funnels_shipped,
  sum(r.fully_launched)::int AS fully_launched,
  sum(r.stuck_in_qa)::int AS stuck_in_qa,
  sum(r.overdue_slots)::int AS overdue_slots,
  sum(r.due_soon_slots)::int AS due_soon_slots,
  sum(r.open_commitments)::int AS open_commitments,
  sum(r.overdue_commitments)::int AS overdue_commitments,
  count(*) FILTER (WHERE r.products_filled = 0)::int AS clients_zero_tests,
  count(*) FILTER (WHERE r.latest_roas IS NOT NULL AND r.latest_roas < 3)::int AS clients_below_roas,
  count(*) FILTER (WHERE r.latest_period IS NULL)::int AS clients_no_report,
  count(*) FILTER (
    WHERE r.status IN ('Start', 'Onboarding') AND r.current_phase < 10 AND r.days_since_movement >= 14
  )::int AS clients_stale,
  coalesce(sum(r.latest_spend), 0)::numeric AS spend,
  coalesce(sum(r.latest_spend * r.latest_roas), 0)::numeric AS revenue_est
FROM public.client_risk_overview r
WHERE public.is_manager() OR auth.role() = 'service_role'
GROUP BY r.assigned_am_id;

GRANT SELECT ON public.am_operation_overview TO authenticated;
GRANT ALL ON public.am_operation_overview TO service_role;

COMMIT;
