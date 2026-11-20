-- Media Buying Hub V19.1 — configurable currency catalog
--
-- Replaces the closed pricing_currency enum with a managed catalog. Existing
-- values and historical rows are preserved.
--
-- Run after 0043. Idempotent: safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.currencies (
  code text PRIMARY KEY,
  name text NOT NULL,
  symbol text,
  rate_to_usd numeric NOT NULL,
  display_order int NOT NULL DEFAULT 1000,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT currencies_code_format CHECK (code ~ '^[A-Z]{3}$'),
  CONSTRAINT currencies_name_not_blank CHECK (btrim(name) <> ''),
  CONSTRAINT currencies_rate_positive CHECK (rate_to_usd > 0)
);

-- USD is the base currency: always active, always worth exactly 1 USD.
ALTER TABLE public.currencies
  DROP CONSTRAINT IF EXISTS currencies_usd_is_base;
ALTER TABLE public.currencies
  ADD CONSTRAINT currencies_usd_is_base
    CHECK (code <> 'USD' OR (rate_to_usd = 1 AND is_active));

INSERT INTO public.currencies (code, name, symbol, rate_to_usd, display_order)
VALUES
  ('USD', 'US Dollar', '$', 1.00, 10),
  ('GBP', 'British Pound', '£', 1.35, 20),
  ('EUR', 'Euro', '€', 1.16, 30),
  ('CAD', 'Canadian Dollar', 'CA$', 0.72, 40),
  ('AUD', 'Australian Dollar', 'A$', 0.71, 50),
  ('BRL', 'Brazilian Real', 'R$', 0.19, 60),
  ('NZD', 'New Zealand Dollar', 'NZ$', 0.58, 70),
  ('CHF', 'Swiss Franc', 'CHF', 1.25, 80),
  ('SEK', 'Swedish Krona', 'kr', 0.11, 90),
  ('NOK', 'Norwegian Krone', 'kr', 0.10, 100),
  ('DKK', 'Danish Krone', 'kr', 0.16, 110),
  ('PLN', 'Polish Zloty', 'zł', 0.28, 120),
  ('MXN', 'Mexican Peso', 'MX$', 0.056, 130),
  ('JPY', 'Japanese Yen', '¥', 0.0067, 140),
  ('AED', 'UAE Dirham', 'د.إ', 0.2723, 150)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.product_pricing_checks
  DROP CONSTRAINT IF EXISTS product_pricing_checks_currency_fkey;
ALTER TABLE public.client_test_slots
  DROP CONSTRAINT IF EXISTS client_test_slots_currency_fkey;

ALTER TABLE public.product_pricing_checks
  ALTER COLUMN currency DROP DEFAULT,
  ALTER COLUMN currency TYPE text USING currency::text,
  ALTER COLUMN currency SET DEFAULT 'USD';

ALTER TABLE public.client_test_slots
  ALTER COLUMN currency DROP DEFAULT,
  ALTER COLUMN currency TYPE text USING currency::text,
  ALTER COLUMN currency SET DEFAULT 'USD';

ALTER TABLE public.product_pricing_checks
  ADD CONSTRAINT product_pricing_checks_currency_fkey
    FOREIGN KEY (currency) REFERENCES public.currencies(code)
    ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE public.client_test_slots
  ADD CONSTRAINT client_test_slots_currency_fkey
    FOREIGN KEY (currency) REFERENCES public.currencies(code)
    ON UPDATE CASCADE ON DELETE RESTRICT;

DROP TYPE IF EXISTS public.pricing_currency;

DROP TRIGGER IF EXISTS trg_currencies_updated ON public.currencies;

CREATE TRIGGER trg_currencies_updated
BEFORE UPDATE ON public.currencies
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

GRANT SELECT ON public.currencies TO authenticated;
GRANT ALL ON public.currencies TO service_role;

ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authorized users can read currencies" ON public.currencies;

CREATE POLICY "authorized users can read currencies"
ON public.currencies
FOR SELECT TO authenticated
USING (public.is_active_user());

DROP POLICY IF EXISTS "managers can insert currencies" ON public.currencies;

CREATE POLICY "managers can insert currencies"
ON public.currencies
FOR INSERT TO authenticated
WITH CHECK (public.is_manager());

DROP POLICY IF EXISTS "managers can update currencies" ON public.currencies;

CREATE POLICY "managers can update currencies"
ON public.currencies
FOR UPDATE TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

COMMIT;

-- Verification: every boolean should be true.
SELECT
  to_regclass('public.currencies') IS NOT NULL AS currency_catalog_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.product_pricing_checks check_row
    LEFT JOIN public.currencies currency ON currency.code = check_row.currency
    WHERE currency.code IS NULL
  ) AS pricing_currencies_are_mapped,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots slot
    LEFT JOIN public.currencies currency ON currency.code = slot.currency
    WHERE currency.code IS NULL
  ) AS test_slot_currencies_are_mapped,
  NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('product_pricing_checks', 'client_test_slots')
      AND column_name = 'currency'
      AND udt_name = 'pricing_currency'
  ) AS legacy_currency_enum_is_unused,
  EXISTS (
    SELECT 1 FROM public.currencies WHERE code = 'USD' AND rate_to_usd = 1 AND is_active
  ) AS usd_is_base_currency;
