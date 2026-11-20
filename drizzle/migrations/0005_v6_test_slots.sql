-- AM Manager V6 — Test Slots (10 por cliente, igual à planilha "Account Manager - Master Tracker")
-- Rodar no SQL Editor do Supabase (projeto de produção, ref dcedxrmhymbcpeaaolho)

-- Campos novos no nível do cliente (existiam na planilha fora dos 10 slots)
ALTER TABLE public.clients ADD COLUMN capi_configured boolean;
ALTER TABLE public.clients ADD COLUMN funnels_ready boolean;
ALTER TABLE public.clients ADD COLUMN ads_launched text;
ALTER TABLE public.clients ADD COLUMN blocker_notes text;

CREATE TYPE public.slot_status AS ENUM ('Not started', 'In progress', 'Done');

CREATE TABLE public.client_test_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  slot_number int NOT NULL CHECK (slot_number BETWEEN 1 AND 10),
  product text,
  funnel_url text,
  images_url text,
  ads_url text,
  geo text,
  stripe_shopify_status public.slot_status NOT NULL DEFAULT 'Not started',
  domain_status public.slot_status NOT NULL DEFAULT 'Not started',
  tech_qa_status public.slot_status NOT NULL DEFAULT 'Not started',
  funnel_deadline date,
  full_launch_deadline date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, slot_number)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_test_slots TO authenticated;
GRANT ALL ON public.client_test_slots TO service_role;
ALTER TABLE public.client_test_slots ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read test slots" ON public.client_test_slots FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert test slots" ON public.client_test_slots FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update test slots" ON public.client_test_slots FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete test slots" ON public.client_test_slots FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_test_slots_client ON public.client_test_slots(client_id);

CREATE TRIGGER trg_test_slots_updated BEFORE UPDATE ON public.client_test_slots
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Cria automaticamente os 10 slots (vazios) sempre que um cliente novo é criado
CREATE OR REPLACE FUNCTION public.create_test_slots_for_client()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.client_test_slots (client_id, slot_number)
  SELECT new.id, gs FROM generate_series(1, 10) AS gs;
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS trg_create_test_slots ON public.clients;
CREATE TRIGGER trg_create_test_slots AFTER INSERT ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.create_test_slots_for_client();

-- Backfill: cria os 10 slots pros clientes que já existem e ainda não têm
INSERT INTO public.client_test_slots (client_id, slot_number)
SELECT c.id, gs
FROM public.clients c
CROSS JOIN generate_series(1, 10) AS gs
WHERE NOT EXISTS (
  SELECT 1 FROM public.client_test_slots s WHERE s.client_id = c.id AND s.slot_number = gs
);
