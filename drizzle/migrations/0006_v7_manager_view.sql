-- AM Manager V7 — Visão de gestão da operação (Manager dos AMs)
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)
--
-- O que este SQL faz:
--   1) cria o papel de manager (coluna is_manager em profiles) e marca você como manager;
--   2) cria 3 views que fazem a agregação NO BANCO, em vez de trazer todas as linhas pro navegador.
--
-- Por que as views importam: o PostgREST corta em 1000 linhas por padrão. Com 10 test slots por
-- cliente, uma tela que soma tudo no front passa a contar errado (sem dar erro) a partir de ~100
-- clientes. As views abaixo devolvem 1 linha por cliente / 1 linha por AM, então isso não acontece.

-- ---------------------------------------------------------------------------
-- 1) Papel de manager
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ADD COLUMN is_manager boolean NOT NULL DEFAULT false;

-- Para promover um AM a manager, rode:
--   UPDATE public.profiles SET is_manager = true WHERE email = 'pessoa@exemplo.com';

-- ---------------------------------------------------------------------------
-- 2) Resumo dos test slots por cliente (1 linha por cliente, não 10)
-- ---------------------------------------------------------------------------
-- Mesma lógica da planilha "Account Manager - Master Tracker":
--   shipped = tem Funnel URL · fully launched = Funnel URL + Tech QA Done
--   stuck in QA = Funnel URL sem Tech QA Done · overdue = prazo vencido e ainda não entregue

CREATE VIEW public.client_test_slot_summary WITH (security_invoker = true) AS
SELECT
  s.client_id,
  count(*) FILTER (WHERE coalesce(btrim(s.product), '') <> '')::int AS products_filled,
  count(*) FILTER (WHERE coalesce(btrim(s.funnel_url), '') <> '')::int AS funnels_shipped,
  count(*) FILTER (
    WHERE coalesce(btrim(s.funnel_url), '') <> '' AND s.tech_qa_status = 'Done'
  )::int AS fully_launched,
  count(*) FILTER (
    WHERE coalesce(btrim(s.funnel_url), '') <> '' AND s.tech_qa_status <> 'Done'
  )::int AS stuck_in_qa,
  count(*) FILTER (
    WHERE coalesce(btrim(s.funnel_url), '') = '' AND s.funnel_deadline < current_date
  )::int AS overdue_funnels,
  count(*) FILTER (
    WHERE coalesce(btrim(s.funnel_url), '') = ''
      AND s.funnel_deadline BETWEEN current_date AND current_date + 7
  )::int AS funnels_due_soon,
  count(*) FILTER (
    WHERE NOT (coalesce(btrim(s.funnel_url), '') <> '' AND s.tech_qa_status = 'Done')
      AND s.full_launch_deadline < current_date
  )::int AS overdue_launches,
  count(*) FILTER (
    WHERE NOT (coalesce(btrim(s.funnel_url), '') <> '' AND s.tech_qa_status = 'Done')
      AND s.full_launch_deadline BETWEEN current_date AND current_date + 7
  )::int AS launches_due_soon
FROM public.client_test_slots s
GROUP BY s.client_id;

GRANT SELECT ON public.client_test_slot_summary TO authenticated;
GRANT ALL ON public.client_test_slot_summary TO service_role;

-- ---------------------------------------------------------------------------
-- 3) Risco por cliente (alimenta a lista "precisa de atenção")
-- ---------------------------------------------------------------------------
-- risk_score é só uma ordenação, não um veredito. Os pesos estão explícitos aqui
-- e também aparecem na legenda da tela:
--   slot atrasado         x3      commitment vencido    x3
--   slot travado em QA    x2      ROAS abaixo de 3x     +2
--   prioridade Critical   +2      prioridade High       +1
--   parado há 14+ dias    +2      nenhum teste rodando  +1

CREATE VIEW public.client_risk_overview WITH (security_invoker = true) AS
WITH latest_report AS (
  SELECT DISTINCT ON (r.client_id)
    r.client_id, r.period, r.spend, r.roas
  FROM public.performance_reports r
  ORDER BY r.client_id, r.period DESC
),
open_commitments AS (
  SELECT
    cm.client_id,
    count(*)::int AS open_count,
    count(*) FILTER (WHERE cm.due_date < current_date)::int AS overdue_count
  FROM public.client_commitments cm
  WHERE cm.status IN ('New Handoff', 'In Progress')
  GROUP BY cm.client_id
)
SELECT
  c.id AS client_id,
  c.name,
  c.status,
  c.priority,
  c.assigned_am_id,
  coalesce(p.current_phase, 1) AS current_phase,
  coalesce(p.done_count, 0) AS checklist_done,
  coalesce(nullif(p.total_count, 0), 47) AS checklist_total,
  (now()::date - coalesce(p.last_checklist_update, c.updated_at)::date) AS days_since_movement,
  coalesce(ts.products_filled, 0) AS products_filled,
  coalesce(ts.funnels_shipped, 0) AS funnels_shipped,
  coalesce(ts.fully_launched, 0) AS fully_launched,
  coalesce(ts.stuck_in_qa, 0) AS stuck_in_qa,
  coalesce(ts.overdue_funnels, 0) + coalesce(ts.overdue_launches, 0) AS overdue_slots,
  coalesce(ts.funnels_due_soon, 0) + coalesce(ts.launches_due_soon, 0) AS due_soon_slots,
  coalesce(oc.open_count, 0) AS open_commitments,
  coalesce(oc.overdue_count, 0) AS overdue_commitments,
  lr.roas AS latest_roas,
  lr.spend AS latest_spend,
  lr.period AS latest_period,
  (
    (coalesce(ts.overdue_funnels, 0) + coalesce(ts.overdue_launches, 0)) * 3
    + coalesce(oc.overdue_count, 0) * 3
    + coalesce(ts.stuck_in_qa, 0) * 2
    + CASE WHEN lr.roas IS NOT NULL AND lr.roas < 3 THEN 2 ELSE 0 END
    + CASE c.priority WHEN 'Critical' THEN 2 WHEN 'High' THEN 1 ELSE 0 END
    + CASE
        WHEN c.status IN ('Start', 'Onboarding')
         AND coalesce(p.current_phase, 1) < 10
         AND coalesce(p.last_checklist_update, c.updated_at) < now() - interval '14 days'
        THEN 2 ELSE 0
      END
    + CASE WHEN coalesce(ts.products_filled, 0) = 0 THEN 1 ELSE 0 END
  )::int AS risk_score
FROM public.clients c
LEFT JOIN public.client_progress p ON p.client_id = c.id
LEFT JOIN public.client_test_slot_summary ts ON ts.client_id = c.id
LEFT JOIN open_commitments oc ON oc.client_id = c.id
LEFT JOIN latest_report lr ON lr.client_id = c.id;

GRANT SELECT ON public.client_risk_overview TO authenticated;
GRANT ALL ON public.client_risk_overview TO service_role;

-- ---------------------------------------------------------------------------
-- 4) Visão consolidada por AM (1 linha por AM)
-- ---------------------------------------------------------------------------
-- am_id vem NULL na linha dos clientes sem AM atribuído — a tela mostra como "Unassigned".
-- revenue_est = spend x ROAS do último relatório de cada cliente (a tabela guarda ROAS, não receita),
-- e o ROAS combinado é calculado na tela como revenue_est / spend.

CREATE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT
  r.assigned_am_id AS am_id,

  -- carga de carteira
  count(*)::int AS clients,
  count(*) FILTER (WHERE r.status = 'Start')::int AS clients_start,
  count(*) FILTER (WHERE r.status = 'Onboarding')::int AS clients_onboarding,
  count(*) FILTER (WHERE r.status = 'Live')::int AS clients_live,
  count(*) FILTER (WHERE r.status = 'Sleeping')::int AS clients_sleeping,
  count(*) FILTER (WHERE r.priority = 'Critical')::int AS clients_critical,
  count(*) FILTER (WHERE r.priority = 'High')::int AS clients_high,

  -- produtividade
  sum(r.checklist_done)::int AS checklist_done,
  sum(r.checklist_total)::int AS checklist_total,
  sum(r.products_filled)::int AS tests_running,
  sum(r.funnels_shipped)::int AS funnels_shipped,
  sum(r.fully_launched)::int AS fully_launched,

  -- risco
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

  -- mídia (último relatório de cada cliente)
  coalesce(sum(r.latest_spend), 0)::numeric AS spend,
  coalesce(sum(r.latest_spend * r.latest_roas), 0)::numeric AS revenue_est
FROM public.client_risk_overview r
GROUP BY r.assigned_am_id;

GRANT SELECT ON public.am_operation_overview TO authenticated;
GRANT ALL ON public.am_operation_overview TO service_role;

-- ---------------------------------------------------------------------------
-- Nota de segurança, pra ficar registrado
-- ---------------------------------------------------------------------------
-- O is_manager controla quem vê a tela no app (link do menu + guard da rota).
-- Ele NÃO restringe o banco: como todas as policies continuam USING (true), qualquer
-- usuário autenticado ainda consegue consultar estas views direto pela API.
-- Transformar isso em restrição de verdade exige policies baseadas em is_manager —
-- é o item "RLS por AM" que ficou parado por decisão sua.
