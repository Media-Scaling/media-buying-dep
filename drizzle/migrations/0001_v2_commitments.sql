-- AM Manager V2 — Compromissos (churn handoff tracking) + novo status do cliente
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)
-- Seguro mesmo com a tabela clients vazia (nenhum cliente real foi migrado ainda).

-- 1) Novo status do cliente: Start / Onboarding / Live / Sleeping (substitui Active/Paused/Churned)
ALTER TABLE public.clients ALTER COLUMN status DROP DEFAULT;
ALTER TABLE public.clients ALTER COLUMN status TYPE text USING status::text;
DROP TYPE public.client_status;
CREATE TYPE public.client_status AS ENUM ('Start', 'Onboarding', 'Live', 'Sleeping');
ALTER TABLE public.clients ALTER COLUMN status TYPE public.client_status USING status::public.client_status;
ALTER TABLE public.clients ALTER COLUMN status SET DEFAULT 'Start';

-- 2) Compromissos: acompanhamento do processo de churn por cliente
CREATE TYPE public.commitment_status AS ENUM ('New Handoff', 'In Progress', 'Live', 'Closed');

CREATE TABLE public.client_commitments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  description text NOT NULL,
  status public.commitment_status NOT NULL DEFAULT 'New Handoff',
  due_date date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_commitments TO authenticated;
GRANT ALL ON public.client_commitments TO service_role;
ALTER TABLE public.client_commitments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read commitments" ON public.client_commitments FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert commitments" ON public.client_commitments FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update commitments" ON public.client_commitments FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete commitments" ON public.client_commitments FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_commitments_client ON public.client_commitments(client_id);
CREATE INDEX idx_commitments_status ON public.client_commitments(status);

-- reaproveita a função set_updated_at() já criada na migration anterior
CREATE TRIGGER trg_commitments_updated BEFORE UPDATE ON public.client_commitments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
