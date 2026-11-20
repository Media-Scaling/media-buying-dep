-- AM Manager V9.2 — Preparação da identidade única do cliente
--
-- Execute antes de publicar o app da V9.2. Esta etapa adiciona a coluna e a
-- unicidade sem quebrar o formulário antigo. Depois do deploy, execute a
-- migration 0010 para exigir o ID em toda nova inserção.

BEGIN;

ALTER TABLE public.clients
ADD COLUMN slack_channel_id text;

CREATE OR REPLACE FUNCTION public.normalize_client_slack_channel_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.slack_channel_id := nullif(upper(btrim(NEW.slack_channel_id)), '');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_client_slack_channel_id ON public.clients;
CREATE TRIGGER trg_normalize_client_slack_channel_id
BEFORE INSERT OR UPDATE OF slack_channel_id ON public.clients
FOR EACH ROW EXECUTE FUNCTION public.normalize_client_slack_channel_id();

-- Valores nulos são permitidos apenas para o legado. IDs preenchidos são únicos.
CREATE UNIQUE INDEX clients_slack_channel_id_unique
ON public.clients (slack_channel_id)
WHERE slack_channel_id IS NOT NULL;

COMMENT ON COLUMN public.clients.slack_channel_id IS
  'Normalized Slack channel ID used as the unique external identity of a client.';

COMMIT;

-- Auditoria sugerida antes do backfill manual:
-- SELECT id, name, slack_channel
-- FROM public.clients
-- WHERE slack_channel_id IS NULL
-- ORDER BY name;

