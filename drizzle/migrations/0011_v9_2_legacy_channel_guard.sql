-- AM Manager V9.2 — Guardrail para IDs que ainda estão no campo legado
--
-- A V9.2 introduziu clients.slack_channel_id, mas clientes antigos podem ter o
-- ID salvo em clients.slack_channel. Esta migration impede que um novo registro
-- reutilize esse ID e migra automaticamente apenas os casos sem conflito.

BEGIN;

-- Reafirma a constraint caso a etapa de preparação não tenha criado o índice
-- no mesmo ambiente em que o app foi testado.
CREATE UNIQUE INDEX IF NOT EXISTS clients_slack_channel_id_unique
ON public.clients (slack_channel_id)
WHERE slack_channel_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.extract_slack_channel_id(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
RETURNS NULL ON NULL INPUT
SET search_path = public
AS $$
  SELECT CASE
    WHEN upper(btrim(value)) ~ '^[CGD][A-Z0-9]{8,}$'
      THEN upper(btrim(value))
    ELSE substring(upper(btrim(value)) FROM '/ARCHIVES/([CGD][A-Z0-9]{8,})')
  END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_client_slack_channel_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  conflicting_client_name text;
BEGIN
  NEW.slack_channel_id := public.extract_slack_channel_id(NEW.slack_channel_id);

  IF TG_OP = 'INSERT' AND NEW.slack_channel_id IS NULL THEN
    RAISE EXCEPTION 'Slack channel ID is required for new clients.'
      USING ERRCODE = '23502', COLUMN = 'slack_channel_id';
  END IF;

  IF NEW.slack_channel_id IS NOT NULL THEN
    SELECT c.name
    INTO conflicting_client_name
    FROM public.clients c
    WHERE c.id IS DISTINCT FROM NEW.id
      AND (
        c.slack_channel_id = NEW.slack_channel_id
        OR (
          c.slack_channel_id IS NULL
          AND public.extract_slack_channel_id(c.slack_channel) = NEW.slack_channel_id
        )
      )
    LIMIT 1;

    IF FOUND THEN
      RAISE EXCEPTION 'Slack channel ID is already used by client "%".', conflicting_client_name
        USING ERRCODE = '23505', CONSTRAINT = 'clients_slack_channel_id_unique';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Migra somente valores com formato de ID de canal e sem nenhum concorrente.
-- Casos ambíguos permanecem intactos e aparecem no relatório após o COMMIT.
UPDATE public.clients c
SET slack_channel_id = public.extract_slack_channel_id(c.slack_channel)
WHERE c.slack_channel_id IS NULL
  AND public.extract_slack_channel_id(c.slack_channel) IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.clients other
    WHERE other.id <> c.id
      AND (
        other.slack_channel_id = public.extract_slack_channel_id(c.slack_channel)
        OR (
          other.slack_channel_id IS NULL
          AND public.extract_slack_channel_id(other.slack_channel) =
            public.extract_slack_channel_id(c.slack_channel)
        )
      )
  );

COMMIT;

-- Relatório de conflitos ainda existentes. O registro duplicado deve ser
-- removido ou corrigido manualmente; esta migration não apaga dados.
SELECT
  legacy.id AS legacy_client_id,
  legacy.name AS legacy_client_name,
  legacy.slack_channel AS legacy_value,
  current.id AS conflicting_client_id,
  current.name AS conflicting_client_name,
  current.slack_channel_id AS conflicting_channel_id
FROM public.clients legacy
JOIN public.clients current
  ON current.id <> legacy.id
 AND current.slack_channel_id = public.extract_slack_channel_id(legacy.slack_channel)
WHERE legacy.slack_channel_id IS NULL
ORDER BY legacy.name, current.name;
