-- AM Manager V8 — Gestão de AMs, verificação de setup por etapa e guardrail de exclusão
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)
--
-- Três coisas:
--   1) is_manager() + primeira restrição REAL de permissão: só manager apaga cliente
--   2) profiles.is_active, para desligar acesso de quem sai da equipe
--   3) client_setup_checks: 10 etapas de setup por cliente, cada uma OK / Pending / Issue

-- ---------------------------------------------------------------------------
-- 1) Helper de papel + guardrail de exclusão
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER para a policy não reavaliar RLS de profiles a cada linha
-- (é o padrão recomendado pelo Supabase e evita recursão entre policies).

CREATE OR REPLACE FUNCTION public.is_manager()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT coalesce((SELECT p.is_manager FROM public.profiles p WHERE p.id = auth.uid()), false);
$$;

GRANT EXECUTE ON FUNCTION public.is_manager() TO authenticated;

-- Antes: qualquer usuário autenticado apagava qualquer cliente (e em cascata levava
-- checklist, commitments, relatórios, pricing e test slots junto). Agora não.
DROP POLICY IF EXISTS "authenticated can delete clients" ON public.clients;
CREATE POLICY "managers can delete clients" ON public.clients
  FOR DELETE TO authenticated
  USING (public.is_manager());

-- ---------------------------------------------------------------------------
-- 2) Equipe: ativo/inativo + manager pode administrar perfis
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ADD COLUMN is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.profiles ADD COLUMN deactivated_at timestamptz;

-- A policy antiga só deixava cada um editar o próprio perfil. O manager precisa
-- conseguir desativar outra pessoa e promover/despromover manager.
CREATE POLICY "managers can update any profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.is_manager())
  WITH CHECK (public.is_manager());

-- ---------------------------------------------------------------------------
-- 3) Verificação de setup por etapa
-- ---------------------------------------------------------------------------

CREATE TYPE public.setup_status AS ENUM ('Pending', 'OK', 'Issue');

CREATE TYPE public.setup_step AS ENUM (
  'shopify',
  'domain',
  'stripe',
  'ad_account',
  'business_manager',
  'pixel',
  'capi',
  'facebook_page',
  'slack',
  'tracking_e2e'
);

CREATE TABLE public.client_setup_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  step public.setup_step NOT NULL,
  status public.setup_status NOT NULL DEFAULT 'Pending',
  notes text,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, step)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_setup_checks TO authenticated;
GRANT ALL ON public.client_setup_checks TO service_role;
ALTER TABLE public.client_setup_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read setup checks" ON public.client_setup_checks FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert setup checks" ON public.client_setup_checks FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update setup checks" ON public.client_setup_checks FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete setup checks" ON public.client_setup_checks FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_setup_checks_client ON public.client_setup_checks(client_id);

CREATE TRIGGER trg_setup_checks_updated BEFORE UPDATE ON public.client_setup_checks
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Cria as 10 etapas automaticamente para todo cliente novo
CREATE OR REPLACE FUNCTION public.create_setup_checks_for_client()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.client_setup_checks (client_id, step)
  SELECT new.id, s
  FROM unnest(enum_range(NULL::public.setup_step)) AS s
  ON CONFLICT DO NOTHING;
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS trg_create_setup_checks ON public.clients;
CREATE TRIGGER trg_create_setup_checks AFTER INSERT ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.create_setup_checks_for_client();

-- Backfill dos clientes que já existem
INSERT INTO public.client_setup_checks (client_id, step)
SELECT c.id, s
FROM public.clients c
CROSS JOIN unnest(enum_range(NULL::public.setup_step)) AS s
ON CONFLICT DO NOTHING;

-- Aproveita o que já está preenchido: se o cliente tem o dado do ativo, a etapa
-- deixa de ser 'Pending' e vira 'OK' — você revisa depois o que não estiver certo.
UPDATE public.client_setup_checks s
SET status = 'OK', checked_at = now()
FROM public.clients c
WHERE s.client_id = c.id AND s.status = 'Pending' AND (
     (s.step = 'shopify'          AND coalesce(btrim(c.shopify_link), '') <> '')
  OR (s.step = 'ad_account'       AND coalesce(btrim(c.ad_account_id), '') <> '')
  OR (s.step = 'business_manager' AND coalesce(btrim(c.meta_bm_name), '') <> '')
  OR (s.step = 'pixel'            AND coalesce(btrim(c.pixel_id), '') <> '')
  OR (s.step = 'facebook_page'    AND coalesce(btrim(c.page_name), '') <> '')
  OR (s.step = 'slack'            AND coalesce(btrim(c.slack_channel), '') <> '')
  OR (s.step = 'capi'             AND c.capi_configured IS TRUE)
);

-- Nota: clients.capi_configured (booleano criado na V6) fica superado pela etapa
-- 'capi' acima. Deixei a coluna no lugar para não quebrar nada — se quiser remover
-- depois, o campo já saiu do formulário.

-- ---------------------------------------------------------------------------
-- 4) View pivotada: 1 linha por cliente, para a tabela geral de setup
-- ---------------------------------------------------------------------------
-- Mesmo motivo das views da V7: 10 etapas x N clientes estoura o limite de 1000
-- linhas do PostgREST. Aqui volta uma linha por cliente.

CREATE VIEW public.client_setup_summary WITH (security_invoker = true) AS
SELECT
  s.client_id,
  count(*) FILTER (WHERE s.status = 'OK')::int      AS steps_ok,
  count(*) FILTER (WHERE s.status = 'Issue')::int   AS steps_issue,
  count(*) FILTER (WHERE s.status = 'Pending')::int AS steps_pending,
  (array_agg(s.status) FILTER (WHERE s.step = 'shopify'))[1]          AS shopify,
  (array_agg(s.status) FILTER (WHERE s.step = 'domain'))[1]           AS domain,
  (array_agg(s.status) FILTER (WHERE s.step = 'stripe'))[1]           AS stripe,
  (array_agg(s.status) FILTER (WHERE s.step = 'ad_account'))[1]       AS ad_account,
  (array_agg(s.status) FILTER (WHERE s.step = 'business_manager'))[1] AS business_manager,
  (array_agg(s.status) FILTER (WHERE s.step = 'pixel'))[1]            AS pixel,
  (array_agg(s.status) FILTER (WHERE s.step = 'capi'))[1]             AS capi,
  (array_agg(s.status) FILTER (WHERE s.step = 'facebook_page'))[1]    AS facebook_page,
  (array_agg(s.status) FILTER (WHERE s.step = 'slack'))[1]            AS slack,
  (array_agg(s.status) FILTER (WHERE s.step = 'tracking_e2e'))[1]     AS tracking_e2e
FROM public.client_setup_checks s
GROUP BY s.client_id;

GRANT SELECT ON public.client_setup_summary TO authenticated;
GRANT ALL ON public.client_setup_summary TO service_role;

-- ---------------------------------------------------------------------------
-- Onde o guardrail vale e onde não vale
-- ---------------------------------------------------------------------------
-- A exclusão de cliente agora é barrada no banco: mesmo chamando a API direto,
-- quem não for manager recebe 0 linhas afetadas. As demais operações (ler, criar,
-- editar) continuam abertas para qualquer usuário autenticado, como você decidiu.
