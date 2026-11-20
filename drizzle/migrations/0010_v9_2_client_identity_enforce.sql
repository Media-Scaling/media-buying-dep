-- AM Manager V9.2 — Exigir identidade em novos clientes
--
-- Execute somente depois que o app da V9.2 estiver publicado. Clientes legados
-- continuam podendo ser editados sem ID, mas nenhuma nova inserção pode omiti-lo.

BEGIN;

CREATE OR REPLACE FUNCTION public.normalize_client_slack_channel_id()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.slack_channel_id := nullif(upper(btrim(NEW.slack_channel_id)), '');

  IF TG_OP = 'INSERT' AND NEW.slack_channel_id IS NULL THEN
    RAISE EXCEPTION 'Slack channel ID is required for new clients.'
      USING ERRCODE = '23502', COLUMN = 'slack_channel_id';
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;

