-- Media Buying Hub V14.4 — editable test slot results
--
-- Extends each existing client test slot with one current, editable result.
-- Empty and in-progress slots remain valid. Once a final result is selected,
-- the primary identifying fields and metrics must be complete.
--
-- Apply after 0021_performance_report_periods.sql and deploy the matching app
-- code immediately afterwards.

BEGIN;

CREATE TYPE public.test_result AS ENUM ('Winner', 'Loser', 'Retest');

ALTER TABLE public.client_test_slots
  ADD COLUMN test_started_at date,
  ADD COLUMN result public.test_result,
  ADD COLUMN spend numeric,
  ADD COLUMN currency public.pricing_currency NOT NULL DEFAULT 'USD',
  ADD COLUMN roas numeric,
  ADD COLUMN gmv numeric,
  ADD CONSTRAINT client_test_slots_spend_nonnegative
    CHECK (spend IS NULL OR spend >= 0),
  ADD CONSTRAINT client_test_slots_roas_nonnegative
    CHECK (roas IS NULL OR roas >= 0),
  ADD CONSTRAINT client_test_slots_gmv_nonnegative
    CHECK (gmv IS NULL OR gmv >= 0),
  ADD CONSTRAINT client_test_slots_completed_result_is_complete
    CHECK (
      result IS NULL
      OR (
        test_started_at IS NOT NULL
        AND nullif(btrim(product), '') IS NOT NULL
        AND nullif(btrim(geo), '') IS NOT NULL
        AND spend IS NOT NULL
        AND roas IS NOT NULL
        AND gmv IS NOT NULL
      )
    );

CREATE INDEX idx_client_test_slots_result
  ON public.client_test_slots (result)
  WHERE result IS NOT NULL;

COMMENT ON COLUMN public.client_test_slots.test_started_at IS
  'Calendar date when this product test started.';
COMMENT ON COLUMN public.client_test_slots.result IS
  'Current editable outcome for this test: Winner, Loser, or Retest.';
COMMENT ON COLUMN public.client_test_slots.spend IS
  'Advertising spend recorded for this test in the selected currency.';
COMMENT ON COLUMN public.client_test_slots.currency IS
  'Currency shared by spend and GMV for this test result.';
COMMENT ON COLUMN public.client_test_slots.roas IS
  'Return on ad spend recorded for this test.';
COMMENT ON COLUMN public.client_test_slots.gmv IS
  'Gross merchandise value recorded for this test in the selected currency.';

COMMIT;

-- Verification: every boolean should be true. Counts can be zero before the
-- first test result is recorded.
SELECT
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_test_slots'
      AND column_name = 'test_started_at'
  ) AS test_started_at_ready,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_test_slots'
      AND column_name = 'result'
      AND udt_name = 'test_result'
  ) AS result_ready,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'client_test_slots'
      AND column_name = 'currency'
      AND is_nullable = 'NO'
      AND column_default LIKE '%USD%'
  ) AS currency_ready,
  EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.client_test_slots'::regclass
      AND conname = 'client_test_slots_completed_result_is_complete'
  ) AS complete_result_guard_ready,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots
    WHERE spend < 0 OR roas < 0 OR gmv < 0
  ) AS all_metrics_nonnegative,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots
    WHERE result IS NOT NULL
      AND (
        test_started_at IS NULL
        OR nullif(btrim(product), '') IS NULL
        OR nullif(btrim(geo), '') IS NULL
        OR spend IS NULL
        OR roas IS NULL
        OR gmv IS NULL
      )
  ) AS all_completed_results_are_complete;

SELECT
  count(*) FILTER (WHERE result IS NOT NULL) AS completed_results,
  count(*) FILTER (WHERE result = 'Winner') AS winners,
  count(*) FILTER (WHERE result = 'Loser') AS losers,
  count(*) FILTER (WHERE result = 'Retest') AS retests
FROM public.client_test_slots;
