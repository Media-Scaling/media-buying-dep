-- AM Manager V11.3 — importação transacional e idempotente de clientes
--
-- A interface faz o dry run para feedback rápido. Esta função repete no banco
-- as validações críticas de autorização, tamanho e identidade antes de gravar.
-- O lote roda em uma única transação: qualquer erro não tratado desfaz todas as
-- inserções. IDs do Slack já existentes são retornados como skipped_duplicate.

BEGIN;

CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
RETURNS TABLE (
  source_row integer,
  client_id uuid,
  client_name text,
  slack_channel_id text,
  outcome text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  item jsonb;
  item_index integer := 0;
  row_value integer;
  assigned_value uuid;
  created_id uuid;
  name_value text;
  slack_value text;
  email_value text;
  status_value text;
  priority_value text;
  program_value text;
  package_value text;
  date_text text;
  date_value date;
BEGIN
  IF jsonb_typeof(batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The import payload must be a JSON array.'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(batch) = 0 OR jsonb_array_length(batch) > 500 THEN
    RAISE EXCEPTION 'An import must contain between 1 and 500 clients.'
      USING ERRCODE = '22023';
  END IF;

  IF octet_length(batch::text) > 5 * 1024 * 1024 THEN
    RAISE EXCEPTION 'The import payload must be 5 MB or smaller.'
      USING ERRCODE = '22023';
  END IF;

  SELECT p.*
  INTO actor
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF NOT FOUND OR NOT actor.is_active THEN
    RAISE EXCEPTION 'Only active users can import clients.'
      USING ERRCODE = '42501';
  END IF;

  -- Validate the complete document before the first INSERT. This also protects
  -- the RPC when called directly instead of through the application UI.
  FOR item IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    item_index := item_index + 1;

    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Import item % must be a JSON object.', item_index
        USING ERRCODE = '22023';
    END IF;

    IF coalesce(item->>'row_number', '') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Import item % has an invalid row number.', item_index
        USING ERRCODE = '22023';
    END IF;
    row_value := (item->>'row_number')::integer;

    name_value := nullif(btrim(item->>'name'), '');
    IF name_value IS NULL THEN
      RAISE EXCEPTION 'Row %: client name is required.', row_value
        USING ERRCODE = '23502';
    END IF;

    slack_value := public.extract_slack_channel_id(item->>'slack_channel_id');
    IF slack_value IS NULL THEN
      RAISE EXCEPTION 'Row %: a valid Slack channel ID is required.', row_value
        USING ERRCODE = '23502';
    END IF;

    IF coalesce(item->>'assigned_am_id', '') !~*
      '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    THEN
      RAISE EXCEPTION 'Row %: assigned Account Manager is required.', row_value
        USING ERRCODE = '23502';
    END IF;
    assigned_value := (item->>'assigned_am_id')::uuid;

    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles target
      WHERE target.id = assigned_value
        AND target.is_active
    ) THEN
      RAISE EXCEPTION 'Row %: assigned Account Manager is not active.', row_value
        USING ERRCODE = '23514';
    END IF;

    IF NOT actor.is_manager AND assigned_value <> actor.id THEN
      RAISE EXCEPTION 'Account Managers can import clients only into their own portfolio.'
        USING ERRCODE = '42501';
    END IF;

    email_value := nullif(btrim(item->>'email'), '');
    IF email_value IS NOT NULL
       AND email_value !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
      RAISE EXCEPTION 'Row %: client email is invalid.', row_value
        USING ERRCODE = '22023';
    END IF;

    status_value := coalesce(nullif(btrim(item->>'status'), ''), 'Start');
    priority_value := coalesce(nullif(btrim(item->>'priority'), ''), 'Medium');
    program_value := coalesce(nullif(btrim(item->>'program'), ''), 'Old DFY');
    package_value := coalesce(nullif(btrim(item->>'package'), ''), 'Launchpad');

    IF status_value NOT IN ('Start', 'Onboarding', 'Live', 'Sleeping') THEN
      RAISE EXCEPTION 'Row %: invalid client status.', row_value USING ERRCODE = '22023';
    END IF;
    IF priority_value NOT IN ('Critical', 'High', 'Medium', 'Low') THEN
      RAISE EXCEPTION 'Row %: invalid client priority.', row_value USING ERRCODE = '22023';
    END IF;
    IF program_value NOT IN ('Old DFY', 'AI Agents') THEN
      RAISE EXCEPTION 'Row %: invalid client program.', row_value USING ERRCODE = '22023';
    END IF;
    IF package_value NOT IN ('VIP', 'Accelerator', 'Incubator', 'Launchpad') THEN
      RAISE EXCEPTION 'Row %: invalid client package.', row_value USING ERRCODE = '22023';
    END IF;

    date_text := nullif(btrim(item->>'date_joined'), '');
    IF date_text IS NOT NULL THEN
      IF date_text !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION 'Row %: date_joined must use YYYY-MM-DD.', row_value
          USING ERRCODE = '22007';
      END IF;
      BEGIN
        date_value := date_text::date;
      EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
        RAISE EXCEPTION 'Row %: date_joined is not a valid calendar date.', row_value
          USING ERRCODE = '22007';
      END;
      IF to_char(date_value, 'YYYY-MM-DD') <> date_text THEN
        RAISE EXCEPTION 'Row %: date_joined is not a valid calendar date.', row_value
          USING ERRCODE = '22007';
      END IF;
    END IF;

    IF item ? 'funnels_ready'
       AND item->'funnels_ready' <> 'null'::jsonb
       AND jsonb_typeof(item->'funnels_ready') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Row %: funnels_ready must be true, false or null.', row_value
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(batch) AS entries(item)
    GROUP BY (entries.item->>'row_number')::integer
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload contains repeated row numbers.'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(batch) AS entries(item)
    GROUP BY public.extract_slack_channel_id(entries.item->>'slack_channel_id')
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload contains repeated Slack channel IDs.'
      USING ERRCODE = '23505';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    source_row := (item->>'row_number')::integer;
    name_value := btrim(item->>'name');
    slack_value := public.extract_slack_channel_id(item->>'slack_channel_id');
    client_name := name_value;
    slack_channel_id := slack_value;
    assigned_value := (item->>'assigned_am_id')::uuid;
    client_id := NULL;

    -- This global lookup intentionally bypasses portfolio RLS, but no existing
    -- client details are returned. It only classifies the submitted identity.
    IF EXISTS (
      SELECT 1
      FROM public.clients existing
      WHERE existing.slack_channel_id = slack_value
         OR (
           existing.slack_channel_id IS NULL
           AND public.extract_slack_channel_id(existing.slack_channel) = slack_value
         )
    ) THEN
      outcome := 'skipped_duplicate';
      RETURN NEXT;
      CONTINUE;
    END IF;

    created_id := NULL;
    BEGIN
      INSERT INTO public.clients (
        name,
        email,
        status,
        priority,
        program,
        package,
        assigned_am_id,
        store_name,
        shopify_link,
        meta_bm_name,
        ad_account_id,
        ad_account_name,
        pixel_id,
        page_name,
        slack_channel,
        slack_channel_id,
        date_joined,
        funnels_ready,
        ads_launched,
        blocker_notes,
        notes
      ) VALUES (
        name_value,
        nullif(btrim(item->>'email'), ''),
        coalesce(nullif(btrim(item->>'status'), ''), 'Start')::public.client_status,
        coalesce(nullif(btrim(item->>'priority'), ''), 'Medium')::public.client_priority,
        coalesce(nullif(btrim(item->>'program'), ''), 'Old DFY')::public.client_program,
        coalesce(nullif(btrim(item->>'package'), ''), 'Launchpad')::public.client_package,
        assigned_value,
        nullif(btrim(item->>'store_name'), ''),
        nullif(btrim(item->>'shopify_link'), ''),
        nullif(btrim(item->>'meta_bm_name'), ''),
        nullif(btrim(item->>'ad_account_id'), ''),
        nullif(btrim(item->>'ad_account_name'), ''),
        nullif(btrim(item->>'pixel_id'), ''),
        nullif(btrim(item->>'page_name'), ''),
        nullif(btrim(item->>'slack_channel'), ''),
        slack_value,
        nullif(btrim(item->>'date_joined'), '')::date,
        CASE
          WHEN item ? 'funnels_ready' AND item->'funnels_ready' <> 'null'::jsonb
            THEN (item->>'funnels_ready')::boolean
          ELSE NULL
        END,
        nullif(btrim(item->>'ads_launched'), ''),
        nullif(btrim(item->>'blocker_notes'), ''),
        nullif(btrim(item->>'notes'), '')
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO created_id;
    EXCEPTION WHEN unique_violation THEN
      -- Covers the narrow race between the global lookup and the INSERT trigger.
      created_id := NULL;
    END;

    IF created_id IS NULL THEN
      outcome := 'skipped_duplicate';
    ELSE
      client_id := created_id;
      outcome := 'created';
    END IF;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.import_clients(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO service_role;

COMMENT ON FUNCTION public.import_clients(jsonb) IS
  'Validates and imports up to 500 clients atomically, skipping duplicate Slack identities.';

COMMIT;

SELECT
  to_regprocedure('public.import_clients(jsonb)') IS NOT NULL AS import_function_ready,
  has_function_privilege('authenticated', 'public.import_clients(jsonb)', 'EXECUTE')
    AS authenticated_can_execute;
