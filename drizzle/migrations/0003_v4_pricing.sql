-- AM Manager V4 — Calculadora de Precificação (réplica da planilha "Clients Profitability Check")
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)

CREATE TYPE public.pricing_currency AS ENUM ('USD', 'GBP', 'EUR', 'CAD', 'AUD', 'BRL');

CREATE TABLE public.pricing_assumptions (
  id text PRIMARY KEY DEFAULT 'default',
  payment_fee_pct numeric NOT NULL DEFAULT 3.0,
  refund_rate_pct numeric NOT NULL DEFAULT 3.0,
  margin_floor numeric NOT NULL DEFAULT 30.00,
  target_roas numeric NOT NULL DEFAULT 2.00,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pricing_assumptions (id) VALUES ('default');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pricing_assumptions TO authenticated;
GRANT ALL ON public.pricing_assumptions TO service_role;
ALTER TABLE public.pricing_assumptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read pricing assumptions" ON public.pricing_assumptions FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert pricing assumptions" ON public.pricing_assumptions FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update pricing assumptions" ON public.pricing_assumptions FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete pricing assumptions" ON public.pricing_assumptions FOR DELETE TO authenticated USING (true);

CREATE TRIGGER trg_pricing_assumptions_updated BEFORE UPDATE ON public.pricing_assumptions
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.product_pricing_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  product text NOT NULL,
  currency public.pricing_currency NOT NULL DEFAULT 'USD',
  price_local numeric NOT NULL,
  cogs numeric,
  shipping numeric,
  other_costs numeric,
  orders int,
  ad_spend numeric,
  refunds_actual numeric,
  actual_revenue_local numeric,
  actual_revenue_usd numeric,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.product_pricing_checks TO authenticated;
GRANT ALL ON public.product_pricing_checks TO service_role;
ALTER TABLE public.product_pricing_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read pricing checks" ON public.product_pricing_checks FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert pricing checks" ON public.product_pricing_checks FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update pricing checks" ON public.product_pricing_checks FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete pricing checks" ON public.product_pricing_checks FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_pricing_checks_client ON public.product_pricing_checks(client_id);

CREATE TRIGGER trg_pricing_checks_updated BEFORE UPDATE ON public.product_pricing_checks
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
