-- AM Manager V10 — consolidação e remoção de clients.capi_configured
--
-- client_setup_checks já é a fonte oficial para o estado do CAPI. O booleano
-- legado só é usado como evidência positiva: true promove um check ainda Pending
-- para OK. Um check já marcado como Issue ou OK é considerado mais recente e não
-- é sobrescrito.

BEGIN;

-- Registra no output do SQL Editor o estado encontrado antes da consolidação.
DO $$
DECLARE
  missing_checks integer;
  legacy_true_pending integer;
  legacy_true_issue integer;
  legacy_false_resolved integer;
BEGIN
  SELECT
    count(*) FILTER (WHERE s.client_id IS NULL),
    count(*) FILTER (WHERE c.capi_configured IS TRUE AND s.status = 'Pending'),
    count(*) FILTER (WHERE c.capi_configured IS TRUE AND s.status = 'Issue'),
    count(*) FILTER (
      WHERE c.capi_configured IS FALSE AND s.status IN ('OK', 'Issue')
    )
  INTO missing_checks, legacy_true_pending, legacy_true_issue, legacy_false_resolved
  FROM public.clients c
  LEFT JOIN public.client_setup_checks s
    ON s.client_id = c.id
   AND s.step = 'capi';

  RAISE NOTICE
    'V10 CAPI audit — missing checks: %, legacy true/pending: %, legacy true/issue preserved: %, legacy false with resolved setup preserved: %',
    missing_checks,
    legacy_true_pending,
    legacy_true_issue,
    legacy_false_resolved;
END;
$$;

-- Repara qualquer cliente legado que, por algum motivo, não tenha o check CAPI.
INSERT INTO public.client_setup_checks (
  client_id,
  step,
  status,
  checked_at
)
SELECT
  c.id,
  'capi'::public.setup_step,
  CASE
    WHEN c.capi_configured IS TRUE THEN 'OK'::public.setup_status
    ELSE 'Pending'::public.setup_status
  END,
  CASE WHEN c.capi_configured IS TRUE THEN now() ELSE NULL END
FROM public.clients c
WHERE NOT EXISTS (
  SELECT 1
  FROM public.client_setup_checks s
  WHERE s.client_id = c.id
    AND s.step = 'capi'
)
ON CONFLICT (client_id, step) DO NOTHING;

-- Migra somente a informação positiva ainda não refletida no setup atual.
UPDATE public.client_setup_checks s
SET
  status = 'OK',
  checked_at = coalesce(s.checked_at, now())
FROM public.clients c
WHERE s.client_id = c.id
  AND s.step = 'capi'
  AND s.status = 'Pending'
  AND c.capi_configured IS TRUE;

-- Guardrail: todo cliente deve sair da consolidação com exatamente um check CAPI.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.clients c
    LEFT JOIN public.client_setup_checks s
      ON s.client_id = c.id
     AND s.step = 'capi'
    WHERE s.id IS NULL
  ) THEN
    RAISE EXCEPTION 'V10 aborted: at least one client is still missing its CAPI setup check.';
  END IF;
END;
$$;

ALTER TABLE public.clients DROP COLUMN capi_configured;

COMMIT;

-- Relatório final para conferência no SQL Editor.
SELECT
  (SELECT count(*) FROM public.clients) AS clients,
  (
    SELECT count(*)
    FROM public.client_setup_checks
    WHERE step = 'capi'
  ) AS capi_setup_checks,
  NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'capi_configured'
  ) AS legacy_column_removed;
