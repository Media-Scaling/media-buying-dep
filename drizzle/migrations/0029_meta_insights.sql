-- 0029 - Meta campaign numbers (step 1 of docs/PLAN_META_INTEGRATION.md)
--
-- Stores what the meta-sync Edge Function reads from Meta, apart from the manual reports.
-- Nothing reads these tables on screen yet: performance_reports, the performance functions and
-- the views do not change.
--
-- 1. public.meta_connections: one row per client, the state of its ad account connection.
-- 2. public.meta_daily_insights: Meta's numbers per client, ad account, campaign and day.
-- 3. public.meta_imported_days: the days read completely from Meta. A day with no ads has no
--    row in meta_daily_insights but was still imported, so row presence is not enough.
--    day_closed = the day was already over in the ad account's time zone when it was read.
-- 4. public.replace_meta_insights(...): the only writer of 2 and 3, service_role only.
--
-- Read access is the same as performance_reports (accessible_client_ids). Nobody writes through
-- the API. Numbers Meta did not send are NULL, never 0.
--
-- Non-destructive: three new tables and one new function. No existing object or row changes.
-- The foreign keys lock writes on clients for a moment while the tables are created.

BEGIN;

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. public.meta_connections
-- ---------------------------------------------------------------------------

CREATE TABLE public.meta_connections (
  client_id uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  ad_account_id text NOT NULL,
  account_name text,
  currency text,
  timezone_name text,
  status text NOT NULL CHECK (status IN ('connected', 'error')),
  last_error text,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  lead_action_type text,
  purchase_action_type text
);

COMMENT ON TABLE public.meta_connections IS
  'State of each client''s Meta ad account connection. Written only by the meta-sync Edge Function. See docs/DATA_MODEL.md section 20.';
COMMENT ON COLUMN public.meta_connections.ad_account_id IS
  'Account of the last attempt, as act_123 (the typed text when it is not a valid id).';
COMMENT ON COLUMN public.meta_connections.lead_action_type IS
  'Meta action type that counts as a lead for this client. NULL = not chosen yet.';
COMMENT ON COLUMN public.meta_connections.purchase_action_type IS
  'Meta action type that counts as a purchase for this client. NULL = not chosen yet.';

-- ---------------------------------------------------------------------------
-- 2. public.meta_daily_insights
-- ---------------------------------------------------------------------------

CREATE TABLE public.meta_daily_insights (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  ad_account_id text NOT NULL,
  day date NOT NULL,
  campaign_id text NOT NULL,
  campaign_name text,
  spend numeric,
  impressions bigint,
  clicks bigint,
  link_clicks bigint,
  landing_page_views bigint,
  actions jsonb,
  action_values jsonb,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, ad_account_id, campaign_id, day)
);

COMMENT ON TABLE public.meta_daily_insights IS
  'Meta numbers per client, ad account, campaign and day. Written only by replace_meta_insights. NULL = Meta did not send it, never 0. See docs/DATA_MODEL.md section 20.';
COMMENT ON COLUMN public.meta_daily_insights.day IS 'Day in the ad account''s time zone.';
COMMENT ON COLUMN public.meta_daily_insights.actions IS 'Counts by Meta action type: {"lead": 3}.';
COMMENT ON COLUMN public.meta_daily_insights.action_values IS 'Money by Meta action type, in the account''s currency.';

CREATE INDEX idx_meta_daily_insights_client_day ON public.meta_daily_insights (client_id, day);

-- ---------------------------------------------------------------------------
-- 3. public.meta_imported_days
-- ---------------------------------------------------------------------------

CREATE TABLE public.meta_imported_days (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  ad_account_id text NOT NULL,
  day date NOT NULL,
  day_closed boolean NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, ad_account_id, day)
);

COMMENT ON TABLE public.meta_imported_days IS
  'Days read completely from Meta, with or without ads. Written only by replace_meta_insights, with the rows. No row = not imported. See docs/DATA_MODEL.md section 20.';
COMMENT ON COLUMN public.meta_imported_days.day_closed IS
  'True when the day was over in the ad account''s time zone at the time of the read. False = partial day. Meta may still adjust a closed day for 28 days.';

CREATE INDEX idx_meta_imported_days_client_day ON public.meta_imported_days (client_id, day);

-- ---------------------------------------------------------------------------
-- Access: read like performance_reports, no API writes
-- ---------------------------------------------------------------------------

ALTER TABLE public.meta_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meta_daily_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meta_imported_days ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.meta_connections, public.meta_daily_insights, public.meta_imported_days
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.meta_connections, public.meta_daily_insights, public.meta_imported_days
  TO authenticated;
GRANT ALL ON public.meta_connections, public.meta_daily_insights, public.meta_imported_days
  TO service_role;

CREATE POLICY meta_connections_select ON public.meta_connections
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY meta_daily_insights_select ON public.meta_daily_insights
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));
CREATE POLICY meta_imported_days_select ON public.meta_imported_days
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));

-- ---------------------------------------------------------------------------
-- 4. public.replace_meta_insights
-- ---------------------------------------------------------------------------
-- Call it only with a complete read of the window: it marks every day as imported, including
-- the days without rows. A function call is one transaction, so the rows and the imported days
-- change together or not at all.

CREATE FUNCTION public.replace_meta_insights(
  p_client_id uuid,
  p_ad_account_id text,
  p_since date,
  p_until date,
  p_closed_through date,
  p_rows jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- The furthest-ahead time zone (UTC+14): no account can be past this day.
  latest_day constant date := (now() AT TIME ZONE 'Pacific/Kiritimati')::date;
  stored integer;
BEGIN
  IF p_client_id IS NULL OR p_ad_account_id IS NULL OR p_ad_account_id !~ '^act_[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'A client and an ad account like act_123 are required.' USING ERRCODE = '22023';
  END IF;
  IF p_since IS NULL OR p_until IS NULL OR p_since > p_until OR p_until - p_since >= 400 THEN
    RAISE EXCEPTION 'The period must start before it ends and have at most 400 days.' USING ERRCODE = '22023';
  END IF;
  IF p_until > latest_day THEN
    RAISE EXCEPTION 'The period cannot include future days.' USING ERRCODE = '22023';
  END IF;
  IF p_closed_through IS NULL OR p_closed_through >= latest_day THEN
    RAISE EXCEPTION 'The last closed day must be before today.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The rows must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_rows) AS e(item)
    WHERE jsonb_typeof(e.item) <> 'object'
       OR coalesce(e.item->>'campaign_id', '') = ''
       OR coalesce(e.item->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$'
  ) THEN
    RAISE EXCEPTION 'Every row needs a campaign_id and a day (YYYY-MM-DD).' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_rows) AS e(item)
    WHERE (e.item->>'day')::date NOT BETWEEN p_since AND p_until
  ) THEN
    RAISE EXCEPTION 'A row is outside the period.' USING ERRCODE = '22023';
  END IF;

  -- Two syncs of the same account wait for each other instead of colliding.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_client_id::text || p_ad_account_id, 0));

  DELETE FROM public.meta_daily_insights d
  WHERE d.client_id = p_client_id AND d.ad_account_id = p_ad_account_id
    AND d.day BETWEEN p_since AND p_until;

  INSERT INTO public.meta_daily_insights (
    client_id, ad_account_id, day, campaign_id, campaign_name, spend, impressions, clicks,
    link_clicks, landing_page_views, actions, action_values
  )
  SELECT p_client_id, p_ad_account_id, r.day, r.campaign_id, r.campaign_name, r.spend,
         r.impressions, r.clicks, r.link_clicks, r.landing_page_views,
         nullif(r.actions, 'null'::jsonb), nullif(r.action_values, 'null'::jsonb)
  FROM jsonb_to_recordset(p_rows) AS r(
    day date, campaign_id text, campaign_name text, spend numeric, impressions bigint,
    clicks bigint, link_clicks bigint, landing_page_views bigint, actions jsonb, action_values jsonb
  );
  GET DIAGNOSTICS stored = ROW_COUNT;

  INSERT INTO public.meta_imported_days AS i (client_id, ad_account_id, day, day_closed)
  SELECT p_client_id, p_ad_account_id, p_since + n, p_since + n <= p_closed_through
  FROM generate_series(0, p_until - p_since) AS n
  ON CONFLICT (client_id, ad_account_id, day)
  DO UPDATE SET day_closed = EXCLUDED.day_closed, synced_at = EXCLUDED.synced_at;

  RETURN stored;
END;
$$;

COMMENT ON FUNCTION public.replace_meta_insights(uuid, text, date, date, date, jsonb) IS
  'Replaces one client and ad account''s Meta rows in a period and marks every day of it as imported. Complete reads only. service_role only. Returns the rows stored. Since 0029.';

REVOKE ALL ON FUNCTION public.replace_meta_insights(uuid, text, date, date, date, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_meta_insights(uuid, text, date, date, date, jsonb)
  TO service_role;

COMMIT;

-- PostgREST reloads its schema cache on DDL; if not: NOTIFY pgrst, 'reload schema';
