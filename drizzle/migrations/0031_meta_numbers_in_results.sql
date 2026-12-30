-- 0031 - Meta numbers in the results (step 2 of docs/PLAN_META_INTEGRATION.md)
--
-- Per client and day: when Meta imported the day for the client's current ad account, Meta gives
-- spend, impressions, clicks (link clicks), page views and leads, and sales and revenue when the
-- client has a purchase event. Otherwise the typed report gives them, also on an imported day for
-- a field Meta has no number for (an event the account never sent). The two are never summed.
-- Booked calls are always typed. A longer typed report keeps its remainder rule: Meta counts as
-- the most specific report (docs/DATA_MODEL.md sections 14.2 and 20).
--
-- The rule lives in private.report_day_values, so every performance function and view follows it
-- with the same signatures and columns. Without imported days every
-- number stays the same.
--
-- 1. replace_meta_insights also keeps, in the same transaction, the day's totals on
--    meta_imported_days and the events each account ever sent in public.meta_account_events, so
--    the results never read the campaign rows.
-- 2. private.meta_accounts (view) and private.meta_day_values: Meta's numbers per client and day.
-- 3. private.report_day_values: the rule.
-- 4. public.portfolio_performance_month_to_date: clients_with_data counts days, not typed reports.
-- 5. public.performance_day_sources: the source of each day of one client.
-- 6. public.client_meta_status (view) and public.set_meta_events.
--
-- Non-destructive: one new table and new columns filled from the stored campaign rows. Rollback:
-- put back the function and view definitions of 0015, 0014 and 0029 and drop the new objects.

BEGIN;

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- 1. Day totals and events per ad account
-- ---------------------------------------------------------------------------

CREATE TABLE public.meta_account_events (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  ad_account_id text NOT NULL,
  action_type text NOT NULL,
  has_value boolean NOT NULL DEFAULT false,
  PRIMARY KEY (client_id, ad_account_id, action_type)
);

COMMENT ON TABLE public.meta_account_events IS
  'Meta action types each ad account sent at least once. Written only by replace_meta_insights, never removed by it. An event that is not here has no data, which is not the same as 0. See docs/DATA_MODEL.md section 20.';
COMMENT ON COLUMN public.meta_account_events.has_value IS
  'True once the account sent the event with a money value.';

ALTER TABLE public.meta_account_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meta_account_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.meta_account_events TO authenticated;
GRANT ALL ON public.meta_account_events TO service_role;

CREATE POLICY meta_account_events_select ON public.meta_account_events
  FOR SELECT TO authenticated USING (client_id IN (SELECT private.accessible_client_ids()));

INSERT INTO public.meta_account_events (client_id, ad_account_id, action_type, has_value)
SELECT d.client_id, d.ad_account_id, k.action_type,
  bool_or(coalesce(d.action_values ? k.action_type, false))
FROM public.meta_daily_insights d
CROSS JOIN LATERAL jsonb_object_keys(d.actions) AS k(action_type)
GROUP BY d.client_id, d.ad_account_id, k.action_type;

ALTER TABLE public.meta_imported_days
  ADD COLUMN spend numeric,
  ADD COLUMN impressions bigint,
  ADD COLUMN link_clicks bigint,
  ADD COLUMN landing_page_views bigint,
  ADD COLUMN actions jsonb,
  ADD COLUMN action_values jsonb;

COMMENT ON COLUMN public.meta_imported_days.spend IS
  'Sum of the day''s campaigns, like the columns after it. NULL when Meta sent none (a day without ads). Written with the campaign rows by replace_meta_insights.';

-- Sum of the campaigns of each day.
CREATE VIEW private.meta_day_totals WITH (security_invoker = true) AS
SELECT d.client_id, d.ad_account_id, d.day,
  sum(d.spend) AS spend,
  sum(d.impressions)::bigint AS impressions,
  sum(d.link_clicks)::bigint AS link_clicks,
  sum(d.landing_page_views)::bigint AS landing_page_views,
  (SELECT jsonb_object_agg(t.key, t.total) FROM (
    SELECT e.key, sum(e.value::numeric) AS total
    FROM public.meta_daily_insights x CROSS JOIN LATERAL jsonb_each_text(x.actions) e
    WHERE x.client_id = d.client_id AND x.ad_account_id = d.ad_account_id AND x.day = d.day
    GROUP BY e.key) t) AS actions,
  (SELECT jsonb_object_agg(t.key, t.total) FROM (
    SELECT e.key, sum(e.value::numeric) AS total
    FROM public.meta_daily_insights x CROSS JOIN LATERAL jsonb_each_text(x.action_values) e
    WHERE x.client_id = d.client_id AND x.ad_account_id = d.ad_account_id AND x.day = d.day
    GROUP BY e.key) t) AS action_values
FROM public.meta_daily_insights d
GROUP BY d.client_id, d.ad_account_id, d.day;

COMMENT ON VIEW private.meta_day_totals IS
  'Meta campaign rows summed per day. Used by replace_meta_insights to fill meta_imported_days. Since 0031.';

REVOKE ALL ON private.meta_day_totals FROM PUBLIC;
GRANT SELECT ON private.meta_day_totals TO service_role;

UPDATE public.meta_imported_days i
SET spend = t.spend, impressions = t.impressions, link_clicks = t.link_clicks,
    landing_page_views = t.landing_page_views, actions = t.actions, action_values = t.action_values
FROM private.meta_day_totals t
WHERE t.client_id = i.client_id AND t.ad_account_id = i.ad_account_id AND t.day = i.day;

-- Definition of 0029 plus the event list and the day totals.
CREATE OR REPLACE FUNCTION public.replace_meta_insights(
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

  -- Events are only added: an account that sent an event once keeps it.
  INSERT INTO public.meta_account_events AS e (client_id, ad_account_id, action_type, has_value)
  SELECT p_client_id, p_ad_account_id, k.action_type,
    bool_or(coalesce(d.action_values ? k.action_type, false))
  FROM public.meta_daily_insights d
  CROSS JOIN LATERAL jsonb_object_keys(d.actions) AS k(action_type)
  WHERE d.client_id = p_client_id AND d.ad_account_id = p_ad_account_id
    AND d.day BETWEEN p_since AND p_until
  GROUP BY k.action_type
  ON CONFLICT (client_id, ad_account_id, action_type)
  DO UPDATE SET has_value = true WHERE EXCLUDED.has_value AND NOT e.has_value;

  INSERT INTO public.meta_imported_days AS i (
    client_id, ad_account_id, day, day_closed, spend, impressions, link_clicks,
    landing_page_views, actions, action_values
  )
  SELECT p_client_id, p_ad_account_id, p_since + n, p_since + n <= p_closed_through,
    t.spend, t.impressions, t.link_clicks, t.landing_page_views, t.actions, t.action_values
  FROM generate_series(0, p_until - p_since) AS n
  LEFT JOIN private.meta_day_totals t
    ON t.client_id = p_client_id AND t.ad_account_id = p_ad_account_id AND t.day = p_since + n
  ON CONFLICT (client_id, ad_account_id, day)
  DO UPDATE SET day_closed = EXCLUDED.day_closed, synced_at = EXCLUDED.synced_at,
    spend = EXCLUDED.spend, impressions = EXCLUDED.impressions,
    link_clicks = EXCLUDED.link_clicks, landing_page_views = EXCLUDED.landing_page_views,
    actions = EXCLUDED.actions, action_values = EXCLUDED.action_values;

  RETURN stored;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Meta's numbers per client and day
-- ---------------------------------------------------------------------------

-- Mirrors normalizeAccountId in supabase/functions/meta-sync/meta.ts. A typed text that is not an
-- id stays as typed, which is how meta-sync records its error. NULL when nothing is typed.
CREATE FUNCTION private.meta_account_id(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT coalesce('act_' || substring(value FROM '^\s*(?:act_)?([0-9]{1,20})\s*$'),
                  nullif(btrim(value, E' \t\r\n'), ''))
$$;

COMMENT ON FUNCTION private.meta_account_id(text) IS
  'Typed ad account ID as meta-sync stores it: act_123. Since 0031.';

-- The accounts whose numbers count: the client's current ad account, in USD. Another currency is
-- never converted.
CREATE VIEW private.meta_accounts WITH (security_invoker = true) AS
SELECT m.client_id,
       m.ad_account_id,
       coalesce(m.lead_action_type, 'lead') AS lead_action_type,
       m.purchase_action_type
FROM public.meta_connections m
JOIN public.clients c ON c.id = m.client_id
WHERE m.currency = 'USD'
  AND m.ad_account_id = private.meta_account_id(c.ad_account_id);

COMMENT ON VIEW private.meta_accounts IS
  'Ad accounts whose imported days count in the results: current account of the client, in USD. Since 0031.';

REVOKE ALL ON private.meta_accounts FROM PUBLIC;
GRANT SELECT ON private.meta_accounts TO authenticated, service_role;

-- One row per imported day. A day without ads has 0 spend, impressions and clicks. An event Meta
-- did not report that day is 0 only when the account sent it before; otherwise NULL (no data).
-- plpgsql keeps the plan, so repeated calls do not plan the RLS policies again.
CREATE FUNCTION private.meta_day_values(p_from date, p_to date, p_client_ids uuid[] DEFAULT NULL)
RETURNS TABLE (
  client_id uuid,
  day date,
  spend numeric,
  impressions numeric,
  clicks numeric,
  page_views numeric,
  leads numeric,
  sales numeric,
  revenue numeric
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH accounts AS MATERIALIZED (
    SELECT a.* FROM private.meta_accounts a
    WHERE p_client_ids IS NULL OR a.client_id = ANY (p_client_ids)
  ),
  sent AS (
    SELECT a.client_id,
      bool_or(e.action_type = 'landing_page_view') AS page_views,
      bool_or(e.action_type = a.lead_action_type) AS leads,
      bool_or(e.action_type = a.purchase_action_type) AS purchases,
      bool_or(e.action_type = a.purchase_action_type AND e.has_value) AS purchase_values
    FROM accounts a
    JOIN public.meta_account_events e
      ON e.client_id = a.client_id AND e.ad_account_id = a.ad_account_id
    GROUP BY a.client_id
  )
  SELECT d.client_id, d.day,
    coalesce(d.spend, 0),
    coalesce(d.impressions, 0)::numeric,
    coalesce(d.link_clicks, 0)::numeric,
    coalesce(d.landing_page_views, CASE WHEN s.page_views THEN 0 END)::numeric,
    coalesce((d.actions ->> a.lead_action_type)::numeric, CASE WHEN s.leads THEN 0 END),
    coalesce((d.actions ->> a.purchase_action_type)::numeric, CASE WHEN s.purchases THEN 0 END),
    -- Purchases that came without a value are unknown revenue, not 0.
    coalesce((d.action_values ->> a.purchase_action_type)::numeric,
      CASE WHEN s.purchase_values AND coalesce((d.actions ->> a.purchase_action_type)::numeric, 0) = 0 THEN 0 END)
  FROM accounts a
  JOIN public.meta_imported_days d
    ON d.client_id = a.client_id AND d.ad_account_id = a.ad_account_id
  LEFT JOIN sent s ON s.client_id = a.client_id
  WHERE d.day BETWEEN p_from AND p_to;
END;
$$;

COMMENT ON FUNCTION private.meta_day_values(date, date, uuid[]) IS
  'Meta numbers of each imported day, summed over the campaigns. NULL = Meta has no number: the typed report is used. Since 0031.';

REVOKE ALL ON FUNCTION private.meta_account_id(text),
  private.meta_day_values(date, date, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.meta_account_id(text),
  private.meta_day_values(date, date, uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The rule: what each day is worth
-- ---------------------------------------------------------------------------

-- Definition of 0015 with two changes. Meta's days are placed before any typed report. A
-- field Meta has no number for is left free, so the typed report fills it. Days only
-- Meta covers are returned with report_id NULL, so report_count still counts typed reports only.
-- enable_nestloop is off because the planner cannot see how many days are already placed: nested
-- loops over them grow with the square of the days (40 clients: about 800 ms instead of 250 ms).
CREATE OR REPLACE FUNCTION private.report_day_values(p_from date, p_to date, p_client_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS SETOF private.report_day_value
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET enable_nestloop TO off
AS $function$
DECLARE
  cand uuid[];
  lens integer[];
  span_from date;
  span_to date;
  lvl integer;
  placed private.report_field_value[] := ARRAY[]::private.report_field_value[];
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RETURN;
  END IF;

  WITH RECURSIVE c(id, client_id, period, period_end, len) AS (
    SELECT r.id, r.client_id, r.period, r.period_end, r.period_end - r.period + 1
    FROM public.performance_reports r
    WHERE r.period <= p_to
      AND r.period_end >= p_from
      AND (p_client_ids IS NULL OR r.client_id = ANY (p_client_ids))
    UNION
    SELECT s.id, s.client_id, s.period, s.period_end, s.period_end - s.period + 1
    FROM c
    JOIN public.performance_reports s
      ON s.client_id = c.client_id
     AND s.period <= c.period_end
     AND s.period_end >= c.period
     AND s.period_end - s.period + 1 < c.len
  )
  SELECT array_agg(DISTINCT c.id), array_agg(DISTINCT c.len ORDER BY c.len),
    min(c.period), max(c.period_end)
  INTO cand, lens, span_from, span_to
  FROM c;

  -- Meta days outside the range still reduce the remainder of the reports that reach them.
  placed := ARRAY(
    SELECT ROW(m.client_id, m.day, f.field, NULL::uuid, f.value)::private.report_field_value
    FROM private.meta_day_values(least(p_from, span_from), greatest(p_to, span_to), p_client_ids) m
    CROSS JOIN LATERAL (VALUES
      (1::smallint, m.spend),
      (2::smallint, m.impressions),
      (3::smallint, m.clicks),
      (4::smallint, m.page_views),
      (5::smallint, m.leads),
      (7::smallint, m.sales),
      (8::smallint, m.revenue)
    ) AS f(field, value)
    WHERE f.value IS NOT NULL
  );

  IF cand IS NULL AND cardinality(placed) = 0 THEN
    RETURN;
  END IF;

  FOREACH lvl IN ARRAY coalesce(lens, ARRAY[]::integer[]) LOOP
    placed := placed || ARRAY(
      WITH lvl_values AS (
        SELECT r.id, r.client_id, r.period, r.period_end, r.updated_at, r.created_at,
          f.field, f.total
        FROM public.performance_reports r
        CROSS JOIN LATERAL (VALUES
          (1::smallint, r.spend::numeric),
          (2::smallint, r.impressions::numeric),
          (3::smallint, r.clicks::numeric),
          (4::smallint, r.page_views::numeric),
          (5::smallint, r.leads::numeric),
          (6::smallint, r.booked_calls::numeric),
          (7::smallint, r.sales::numeric),
          (8::smallint, r.revenue::numeric)
        ) AS f(field, total)
        WHERE r.id = ANY (cand)
          AND r.period_end - r.period + 1 = lvl
          AND f.total IS NOT NULL
      ),
      taken AS (
        SELECT t.* FROM unnest(placed) AS t
      ),
      rep_days AS (
        SELECT v.id, v.client_id, v.field, d.day::date AS day
        FROM lvl_values v
        CROSS JOIN LATERAL generate_series(v.period::timestamp, v.period_end::timestamp, interval '1 day') AS d(day)
      ),
      free AS (
        SELECT rd.id, rd.client_id, rd.field, rd.day
        FROM rep_days rd
        WHERE NOT EXISTS (
          SELECT 1 FROM taken t
          WHERE t.client_id = rd.client_id AND t.field = rd.field AND t.day = rd.day
        )
      ),
      free_counts AS (
        SELECT f.id, f.field, count(*)::numeric AS free_days
        FROM free f
        GROUP BY f.id, f.field
      ),
      used AS (
        SELECT rd.id, rd.field, sum(t.value) AS used
        FROM rep_days rd
        JOIN taken t ON t.client_id = rd.client_id AND t.field = rd.field AND t.day = rd.day
        GROUP BY rd.id, rd.field
      ),
      per_day AS (
        SELECT v.id, v.field, v.period, v.period_end, v.updated_at, v.created_at,
          private.report_remainder_per_day(v.total, u.used, fc.free_days) AS value
        FROM lvl_values v
        JOIN free_counts fc ON fc.id = v.id AND fc.field = v.field
        LEFT JOIN used u ON u.id = v.id AND u.field = v.field
      )
      SELECT DISTINCT ON (f.client_id, f.field, f.day)
        ROW(f.client_id, f.day, f.field, p.id, p.value)::private.report_field_value
      FROM free f
      JOIN per_day p ON p.id = f.id AND p.field = f.field
      ORDER BY f.client_id, f.field, f.day,
        lvl - (
          least(p.period_end, (date_trunc('month', f.day::timestamp) + interval '1 month - 1 day')::date)
          - greatest(p.period, date_trunc('month', f.day::timestamp)::date) + 1
        ) ASC,
        p.updated_at DESC, p.created_at DESC, p.id DESC
    );
  END LOOP;

  RETURN QUERY
  WITH vals AS (
    SELECT v.client_id, v.day, v.field, v.value
    FROM unnest(placed) AS v
    WHERE v.day BETWEEN p_from AND p_to
  ),
  pivot AS (
    SELECT v.client_id, v.day,
      max(v.value) FILTER (WHERE v.field = 1) AS spend,
      max(v.value) FILTER (WHERE v.field = 2) AS impressions,
      max(v.value) FILTER (WHERE v.field = 3) AS clicks,
      max(v.value) FILTER (WHERE v.field = 4) AS page_views,
      max(v.value) FILTER (WHERE v.field = 5) AS leads,
      max(v.value) FILTER (WHERE v.field = 6) AS booked_calls,
      max(v.value) FILTER (WHERE v.field = 7) AS sales,
      max(v.value) FILTER (WHERE v.field = 8) AS revenue
    FROM vals v
    GROUP BY v.client_id, v.day
  )
  SELECT coalesce(o.client_id, p.client_id), coalesce(o.day, p.day), o.report_id,
    p.spend, p.impressions, p.clicks, p.page_views, p.leads, p.booked_calls, p.sales, p.revenue
  FROM private.report_day_owners(p_from, p_to, p_client_ids) o
  FULL JOIN pivot p ON p.client_id = o.client_id AND p.day = o.day
  ORDER BY 1, 2;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. public.portfolio_performance_month_to_date
-- ---------------------------------------------------------------------------
-- Same definition with one change: a client has data when a day is covered (typed or Meta), not
-- when a report was typed.

CREATE OR REPLACE VIEW public.portfolio_performance_month_to_date WITH (security_invoker = true) AS
WITH active AS (
  SELECT o.client_id, o.mtd_covered_days, o.mtd_spend, o.mtd_impressions, o.mtd_clicks, o.mtd_leads,
    o.mtd_booked_calls
  FROM public.client_overview o
  WHERE NOT o.is_inactive
), base AS (
  SELECT date_trunc('month', private.business_today()::timestamptz)::date AS window_start,
    private.business_today() AS window_end,
    count(*)::integer AS active_clients,
    (count(*) FILTER (WHERE o.mtd_covered_days > 0))::integer AS clients_with_data,
    round(coalesce(sum(o.mtd_spend), 0), 2) AS spend,
    round(coalesce(sum(o.mtd_impressions), 0)) AS impressions,
    round(coalesce(sum(o.mtd_clicks), 0)) AS clicks,
    round(coalesce(sum(o.mtd_leads), 0), 1) AS leads,
    round(coalesce(sum(o.mtd_booked_calls), 0), 1) AS booked_calls,
    CASE WHEN sum(o.mtd_impressions) > 0
      THEN round(sum(o.mtd_clicks) * 100 / sum(o.mtd_impressions), 2) END AS ctr,
    CASE WHEN sum(o.mtd_clicks) > 0
      THEN round(sum(o.mtd_spend) / sum(o.mtd_clicks), 2) END AS cpc,
    CASE WHEN sum(o.mtd_leads) > 0
      THEN round(sum(o.mtd_spend) / sum(o.mtd_leads), 2) END AS cpl,
    CASE WHEN sum(o.mtd_booked_calls) > 0
      THEN round(sum(o.mtd_spend) / sum(o.mtd_booked_calls), 2) END AS cost_per_booked_call
  FROM active o
)
SELECT base.window_start,
  base.window_end,
  base.active_clients,
  base.clients_with_data,
  base.spend,
  base.impressions,
  base.clicks,
  base.leads,
  base.booked_calls,
  base.ctr,
  base.cpc,
  base.cpl,
  base.cost_per_booked_call,
  t.page_views,
  t.sales,
  t.revenue,
  t.connect_rate,
  t.cost_per_sale,
  t.roas,
  t.opt_in_rate,
  t.booking_rate,
  t.close_rate
FROM base
LEFT JOIN LATERAL private.performance_totals(
  base.window_start, base.window_end, ARRAY(SELECT a.client_id FROM active a), false
) t ON true;

-- ---------------------------------------------------------------------------
-- 5. public.performance_day_sources
-- ---------------------------------------------------------------------------

CREATE FUNCTION public.performance_day_sources(p_client_id uuid, p_from date, p_to date)
RETURNS TABLE (day date, source text, day_closed boolean)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  PERFORM private.assert_date_range(p_from, p_to, 'The period');
  RETURN QUERY
  SELECT g.day::date,
    CASE WHEN m.day IS NOT NULL THEN 'meta' WHEN o.report_id IS NOT NULL THEN 'manual' ELSE 'none' END,
    m.day_closed
  FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') AS g(day)
  LEFT JOIN (
    SELECT d.day, d.day_closed
    FROM private.meta_accounts a
    JOIN public.meta_imported_days d
      ON d.client_id = a.client_id AND d.ad_account_id = a.ad_account_id
    WHERE a.client_id = p_client_id AND d.day BETWEEN p_from AND p_to
  ) m ON m.day = g.day::date
  LEFT JOIN private.report_day_owners(p_from, p_to, ARRAY[p_client_id]) o ON o.day = g.day::date
  ORDER BY 1;
END;
$$;

COMMENT ON FUNCTION public.performance_day_sources(uuid, date, date) IS
  'One row per day of the period: source meta (imported), manual (typed report) or none. day_closed only for meta days. Since 0031.';

REVOKE ALL ON FUNCTION public.performance_day_sources(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.performance_day_sources(uuid, date, date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. public.client_meta_status and public.set_meta_events
-- ---------------------------------------------------------------------------

CREATE VIEW public.client_meta_status WITH (security_invoker = true) AS
SELECT c.id AS client_id,
  c.ad_account_id,
  CASE
    WHEN c.ad_account_id IS NULL THEN 'not_connected'
    WHEN m.client_id IS NULL THEN 'never_synced'
    WHEN m.currency <> 'USD' OR (m.status = 'connected' AND m.currency IS NULL) THEN 'wrong_currency'
    ELSE m.status
  END AS state,
  m.last_error,
  m.last_success_at,
  m.account_name,
  m.timezone_name,
  m.currency,
  m.lead_action_type,
  m.purchase_action_type,
  coalesce(e.action_types, ARRAY[]::text[]) AS available_action_types,
  -- Same conditions as private.meta_accounts and private.meta_day_values.
  CASE WHEN m.currency = 'USD' THEN array_remove(ARRAY[
    'spend', 'impressions', 'clicks',
    CASE WHEN 'landing_page_view' = ANY (e.action_types) THEN 'page_views' END,
    CASE WHEN coalesce(m.lead_action_type, 'lead') = ANY (e.action_types) THEN 'leads' END,
    CASE WHEN m.purchase_action_type = ANY (e.action_types) THEN 'sales' END,
    CASE WHEN m.purchase_action_type = ANY (e.value_types) THEN 'revenue' END
  ], NULL) ELSE ARRAY[]::text[] END AS meta_fields
FROM (SELECT cl.id, private.meta_account_id(cl.ad_account_id) AS ad_account_id FROM public.clients cl) c
LEFT JOIN public.meta_connections m ON m.client_id = c.id AND m.ad_account_id = c.ad_account_id
LEFT JOIN (
  SELECT t.client_id, t.ad_account_id, array_agg(t.action_type ORDER BY t.action_type) AS action_types,
    array_agg(t.action_type) FILTER (WHERE t.has_value) AS value_types
  FROM public.meta_account_events t
  GROUP BY t.client_id, t.ad_account_id
) e ON e.client_id = c.id AND e.ad_account_id = c.ad_account_id;

COMMENT ON VIEW public.client_meta_status IS
  'Meta connection of each client''s current ad account. state: not_connected, never_synced, connected, error or wrong_currency. meta_fields: the fields Meta gives on imported days; the others stay typed. RLS of the caller. Since 0031.';

REVOKE ALL ON public.client_meta_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.client_meta_status TO authenticated, service_role;

-- SECURITY DEFINER: nobody writes meta_connections through the API.
CREATE FUNCTION public.set_meta_events(
  p_client_id uuid,
  p_lead_action_type text,
  p_purchase_action_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  new_lead constant text := nullif(btrim(p_lead_action_type), '');
  new_purchase constant text := nullif(btrim(p_purchase_action_type), '');
  current_row public.meta_connections%ROWTYPE;
  unknown text;
BEGIN
  IF p_client_id IS NULL OR p_client_id NOT IN (SELECT private.writable_client_ids()) THEN
    RAISE EXCEPTION 'Only admins, managers and the client''s Media Buyer can choose the Meta events.'
      USING ERRCODE = '42501';
  END IF;

  SELECT m.* INTO current_row
  FROM public.meta_connections m
  JOIN public.clients c ON c.id = m.client_id AND private.meta_account_id(c.ad_account_id) = m.ad_account_id
  WHERE m.client_id = p_client_id
  FOR UPDATE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This client''s ad account was not synced yet. Sync it before choosing the events.'
      USING ERRCODE = '22023';
  END IF;

  -- A typo would turn the numbers into "no data", so only events this account sent are accepted,
  -- plus the default and the values already saved.
  SELECT w.wanted INTO unknown
  FROM (VALUES (nullif(new_lead, 'lead')), (new_purchase)) AS w(wanted)
  WHERE w.wanted IS NOT NULL
    AND w.wanted IS DISTINCT FROM current_row.lead_action_type
    AND w.wanted IS DISTINCT FROM current_row.purchase_action_type
    AND NOT EXISTS (
      SELECT 1 FROM public.meta_account_events e
      WHERE e.client_id = p_client_id AND e.ad_account_id = current_row.ad_account_id
        AND e.action_type = w.wanted
    )
  LIMIT 1;
  IF unknown IS NOT NULL THEN
    RAISE EXCEPTION 'This ad account never sent the event "%".', unknown USING ERRCODE = '22023';
  END IF;

  UPDATE public.meta_connections m
  SET lead_action_type = new_lead, purchase_action_type = new_purchase
  WHERE m.client_id = p_client_id;
END;
$$;

COMMENT ON FUNCTION public.set_meta_events(uuid, text, text) IS
  'Chooses the Meta events that count as leads and purchases for one client. NULL lead = lead; NULL purchase = sales and revenue stay typed. Admins, managers and the client''s Media Buyer. Since 0031.';

REVOKE ALL ON FUNCTION public.set_meta_events(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_meta_events(uuid, text, text) TO authenticated;

COMMIT;
