-- AM Manager V3 — Relatórios de Performance (funil Meta Ads)
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)

CREATE TABLE public.performance_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  period date NOT NULL,
  spend numeric,
  ctr numeric,
  connect_rate numeric,
  atc int,
  ic int,
  purchases int,
  roas numeric,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, period)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.performance_reports TO authenticated;
GRANT ALL ON public.performance_reports TO service_role;
ALTER TABLE public.performance_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read reports" ON public.performance_reports FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert reports" ON public.performance_reports FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update reports" ON public.performance_reports FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete reports" ON public.performance_reports FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_reports_client ON public.performance_reports(client_id);
CREATE INDEX idx_reports_period ON public.performance_reports(period);

CREATE TRIGGER trg_reports_updated BEFORE UPDATE ON public.performance_reports
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.performance_report_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.performance_reports(id) ON DELETE CASCADE,
  campaign_name text NOT NULL,
  spend numeric,
  ctr numeric,
  connect_rate numeric,
  atc int,
  ic int,
  purchases int,
  roas numeric,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.performance_report_campaigns TO authenticated;
GRANT ALL ON public.performance_report_campaigns TO service_role;
ALTER TABLE public.performance_report_campaigns ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read report campaigns" ON public.performance_report_campaigns FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert report campaigns" ON public.performance_report_campaigns FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update report campaigns" ON public.performance_report_campaigns FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete report campaigns" ON public.performance_report_campaigns FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_report_campaigns_report ON public.performance_report_campaigns(report_id);
