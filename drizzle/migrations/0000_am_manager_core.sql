-- ENUMS
CREATE TYPE public.client_status AS ENUM ('Active', 'Paused', 'Churned');
CREATE TYPE public.client_priority AS ENUM ('Critical', 'High', 'Medium', 'Low');
CREATE TYPE public.client_program AS ENUM ('Old DFY', 'AI Agents');
CREATE TYPE public.client_package AS ENUM ('VIP', 'Accelerator', 'Incubator', 'Launchpad');
CREATE TYPE public.checklist_status AS ENUM ('Pendente', 'Feito');

-- CLIENTS
CREATE TABLE public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text,
  status public.client_status NOT NULL DEFAULT 'Active',
  priority public.client_priority NOT NULL DEFAULT 'Medium',
  program public.client_program NOT NULL DEFAULT 'Old DFY',
  package public.client_package NOT NULL DEFAULT 'Launchpad',
  assigned_am text NOT NULL DEFAULT 'Jesiel',
  store_name text,
  shopify_link text,
  meta_bm_name text,
  ad_account_id text,
  ad_account_name text,
  pixel_id text,
  page_name text,
  slack_channel text,
  date_joined date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.clients TO authenticated;
GRANT ALL ON public.clients TO service_role;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read clients" ON public.clients FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert clients" ON public.clients FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update clients" ON public.clients FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete clients" ON public.clients FOR DELETE TO authenticated USING (true);

-- TEMPLATE ITEMS
CREATE TABLE public.checklist_template_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phase_number int NOT NULL,
  phase_name text NOT NULL,
  item_order int NOT NULL UNIQUE,
  item_text text NOT NULL
);

GRANT SELECT ON public.checklist_template_items TO authenticated;
GRANT ALL ON public.checklist_template_items TO service_role;
ALTER TABLE public.checklist_template_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read template" ON public.checklist_template_items FOR SELECT TO authenticated USING (true);

-- CLIENT CHECKLIST ITEMS
CREATE TABLE public.client_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  template_item_id uuid NOT NULL REFERENCES public.checklist_template_items(id) ON DELETE CASCADE,
  status public.checklist_status NOT NULL DEFAULT 'Pendente',
  notes text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, template_item_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_checklist_items TO authenticated;
GRANT ALL ON public.client_checklist_items TO service_role;
ALTER TABLE public.client_checklist_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "authenticated can read checklist" ON public.client_checklist_items FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated can insert checklist" ON public.client_checklist_items FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "authenticated can update checklist" ON public.client_checklist_items FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated can delete checklist" ON public.client_checklist_items FOR DELETE TO authenticated USING (true);

CREATE INDEX idx_cci_client ON public.client_checklist_items(client_id);

-- updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_clients_updated BEFORE UPDATE ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_cci_updated BEFORE UPDATE ON public.client_checklist_items
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- auto-generate checklist rows for new clients
CREATE OR REPLACE FUNCTION public.seed_client_checklist()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.client_checklist_items (client_id, template_item_id)
  SELECT NEW.id, t.id FROM public.checklist_template_items t
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_seed_checklist AFTER INSERT ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.seed_client_checklist();

-- SEED TEMPLATE (47 items)
INSERT INTO public.checklist_template_items (phase_number, phase_name, item_order, item_text) VALUES
(1,'Take over the client',1,'Check the ad account first (anything running/spending? damage control before anything else)'),
(1,'Take over the client',2,'Read the last 2-3 months of the channel (promises made, tests run, client''s mood)'),
(1,'Take over the client',3,'Triple-check the status before sending a message (don''t contradict previous communication)'),
(1,'Take over the client',4,'Post the first message (claim ownership, forward-looking, without promising results)'),
(1,'Take over the client',5,'Set up a 10-15 min call with the client'),
(2,'Access and setup',6,'Confirm access to the ad account (Meta)'),
(2,'Access and setup',7,'Confirm access to the store (Shopify Partners → Collaborators)'),
(2,'Access and setup',8,'Create/update the client''s row in the Master Tracker (Client Info)'),
(3,'Product and test',9,'Choose the product (approved from the Library, own brand, or Nik''s OK)'),
(3,'Product and test',10,'Define the GEO (default away from US/Canada, unless a geo was already promised)'),
(3,'Product and test',11,'Define the main desire of the product/ad'),
(3,'Product and test',12,'Log Product + GEO + Funnel type in the TEST slot of the Master Tracker'),
(4,'Page',13,'Ping Inam to build the page (mark urgent if the client is hot)'),
(4,'Page',14,'Resolve technical blockers (Stripe, dev access, etc. — loop in the client if it''s on their end)'),
(4,'Page',15,'Confirm the Funnel URL is filled in (= shipped)'),
(4,'Page',16,'Review the page in Claude (Facebook Ads Creation Playbook project) against the main desire'),
(4,'Page',17,'Send correction bullets to Inam/VA'),
(4,'Page',18,'Final sign-off with Nik or Eduardo (never just you or just Inam)'),
(5,'Domain',19,'Assess whether the geo needs a local domain and whether it''s registrable (.ie/.au not for a US LLC)'),
(5,'Domain',20,'Tag Sherry — client buys the domain (GoDaddy), warn them about upsells'),
(5,'Domain',21,'Confirm propagation (1-3 days) and adjust the launch date'),
(5,'Domain',22,'Set as Primary domain (not a redirect)'),
(5,'Domain',23,'If there''s no local domain: leave the display link out of the ads'),
(6,'Backend check',24,'Payments: correct local methods for the country'),
(6,'Backend check',25,'Tracking: Facebook pixel + Conversions API (CAPI) active'),
(6,'Backend check',26,'Shipping: country zones configured, local courier named'),
(6,'Backend check',27,'Sanity check the offer (URL in Claude''s 100M Offers)'),
(6,'Backend check',28,'Confirm with Inam: "site 100% ready?"'),
(7,'Creatives',29,'Source on Foreplay (Still Running + Images) OR own-brand product'),
(7,'Creatives',30,'Define 3 different concepts/angles (not 3 variations of the same one)'),
(7,'Creatives',31,'Generate prompts via the creative-sniper skill (with the main desire)'),
(7,'Creatives',32,'Render the images in ChatGPT (with a real product photo attached)'),
(7,'Creatives',33,'Copy via the copy-sniper skill (1 matched, unique text per creative)'),
(7,'Creatives',34,'Define the 3 shared headlines (authority / main desire / scarcity)'),
(8,'Build the campaign',35,'Confirm the 9 post-ID structure (3 creatives × 3 headlines)'),
(8,'Build the campaign',36,'Name the campaign (Product | GEO)'),
(8,'Build the campaign',37,'Configure settings (budget $50/day, Sales→Website→Purchase objective, broad, manual)'),
(8,'Build the campaign',38,'Enhancements/text-gen/catalog/carousel OFF, blank description, CTA Shop Now'),
(8,'Build the campaign',39,'Apply the duplication hack if needed (media before text)'),
(9,'Schedule and go live',40,'Set the launch date in the tracker'),
(9,'Schedule and go live',41,'Schedule ads in Meta respecting the daily limit (2-3/5/10 per profile)'),
(9,'Schedule and go live',42,'Log it in your personal "ads to schedule"'),
(9,'Schedule and go live',43,'Confirm the target market''s timezone governs the spend'),
(9,'Schedule and go live',44,'Go live: confirm spend has started, notify the client, promise a report in 2-3 days'),
(10,'Verdict',45,'Report at ~$100-150 spent'),
(10,'Verdict',46,'Report at ~$200 spent'),
(10,'Verdict',47,'Verdict at $200-400/3-10 days (Scale / Kill / Optimize) logged');
