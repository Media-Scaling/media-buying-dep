-- 0001 — Client Partner as free text
--
-- Client Partners (CPs) are not app users and never sign in, so the CP can no
-- longer be a profile. clients.client_partner holds the CP's name as text.
-- clients.assigned_am_id stays, optional, as the internal owner (an app user)
-- that RLS uses for access. RLS is unchanged.
--
-- Views gain client_partner as their last column (CREATE OR REPLACE VIEW can
-- only append columns), so the published app keeps working.
-- import_clients accepts client_partner and treats the owner as optional for
-- managers; a non-manager still imports only into their own portfolio.

BEGIN;

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS client_partner text;

COMMENT ON COLUMN public.clients.client_partner IS
  'Client Partner (CP) name, free text. CPs are not app users.';
COMMENT ON COLUMN public.clients.assigned_am_id IS
  'Internal owner (app user) used for access control. Optional; not the Client Partner.';

CREATE INDEX IF NOT EXISTS idx_clients_client_partner
  ON public.clients (lower(btrim(client_partner)));

-- Views ----------------------------------------------------------------------

CREATE OR REPLACE VIEW public.client_progress WITH (security_invoker = true) AS
SELECT c.id AS client_id,
  c.phase,
  CASE
    WHEN c.phase = 'Paused'::public.client_phase THEN NULL::integer
    ELSE array_position(enum_range(NULL::public.client_phase), c.phase)
  END AS stage_number,
  7 AS stage_total,
  count(a.id) FILTER (WHERE a.status = 'Approved'::public.asset_status)::integer AS assets_done,
  count(a.id)::integer AS assets_total,
  count(a.id) FILTER (WHERE a.status = 'In progress'::public.asset_status)::integer AS assets_in_progress,
  count(a.id) FILTER (WHERE a.status = 'Sent'::public.asset_status)::integer AS assets_sent,
  count(a.id) FILTER (WHERE a.status = 'Not approved'::public.asset_status)::integer AS assets_not_approved,
  max(a.status_changed_at) AS last_asset_update,
  c.client_partner
FROM public.clients c
LEFT JOIN public.client_assets a ON a.client_id = c.id
GROUP BY c.id, c.phase, c.client_partner;

CREATE OR REPLACE VIEW public.client_risk_overview WITH (security_invoker = true) AS
WITH tests AS (
  SELECT t.client_id,
    count(*)::integer AS ad_tests_total,
    count(*) FILTER (WHERE t.status = 'Live'::public.ad_test_status)::integer AS ad_tests_live,
    count(*) FILTER (WHERE t.status = 'Winner'::public.ad_test_status)::integer AS ad_tests_winners
  FROM public.ad_tests t
  GROUP BY t.client_id
), base AS (
  SELECT c.id AS client_id,
    c.name,
    c.business,
    c.status,
    c.status_id,
    c.assigned_am_id,
    c.offer,
    c.niche,
    c.phase,
    p.stage_number,
    p.assets_done,
    p.assets_total,
    p.assets_sent,
    p.assets_not_approved,
    c.next_step,
    c.missing_from_client,
    c.onboarding_form,
    c.last_update,
    CURRENT_DATE - c.last_update::date AS days_since_update,
    COALESCE(t.ad_tests_total, 0) AS ad_tests_total,
    COALESCE(t.ad_tests_live, 0) AS ad_tests_live,
    COALESCE(t.ad_tests_winners, 0) AS ad_tests_winners,
    m.spend AS latest_spend,
    m.leads AS latest_leads,
    m.booked_calls AS latest_booked_calls,
    m.cpl AS latest_cpl,
    m.cost_per_booked_call AS latest_cost_per_booked_call,
    m.covered_from AS latest_period,
    m.covered_to AS latest_period_end,
    c.status = ANY (ARRAY['Paused'::public.client_status, 'Churn'::public.client_status]) AS is_inactive,
    c.client_partner
  FROM public.clients c
  JOIN public.client_progress p ON p.client_id = c.id
  LEFT JOIN tests t ON t.client_id = c.id
  LEFT JOIN public.client_performance_month_to_date m ON m.client_id = c.id
)
SELECT client_id,
  name,
  business,
  status,
  status_id,
  assigned_am_id,
  offer,
  niche,
  phase,
  stage_number,
  assets_done,
  assets_total,
  assets_sent,
  assets_not_approved,
  next_step,
  missing_from_client,
  onboarding_form,
  last_update,
  days_since_update,
  ad_tests_total,
  ad_tests_live,
  ad_tests_winners,
  latest_spend,
  latest_leads,
  latest_booked_calls,
  latest_cpl,
  latest_cost_per_booked_call,
  latest_period,
  latest_period_end,
  is_inactive,
  CASE
    WHEN is_inactive THEN 0
    ELSE assets_not_approved * 2
      + CASE WHEN COALESCE(btrim(missing_from_client), '') <> '' THEN 2 ELSE 0 END
      + CASE WHEN onboarding_form = 'Missing Info'::public.onboarding_form_status THEN 1 ELSE 0 END
      + CASE WHEN days_since_update >= 14 THEN 3 WHEN days_since_update >= 7 THEN 1 ELSE 0 END
      + CASE WHEN COALESCE(btrim(next_step), '') = '' THEN 1 ELSE 0 END
      + CASE
          WHEN phase = ANY (ARRAY['Go live'::public.client_phase, 'Optimize'::public.client_phase, 'Scale'::public.client_phase])
            AND latest_period IS NULL THEN 2
          ELSE 0
        END
  END AS risk_score,
  client_partner
FROM base;

-- One row per internal owner; client_partners lists the distinct CP names in
-- that owner's portfolio.
CREATE OR REPLACE VIEW public.am_operation_overview WITH (security_invoker = true) AS
SELECT assigned_am_id AS am_id,
  count(*)::integer AS clients,
  count(*) FILTER (WHERE status = 'Active'::public.client_status)::integer AS clients_active,
  count(*) FILTER (WHERE status = 'Onboarding'::public.client_status)::integer AS clients_onboarding,
  count(*) FILTER (WHERE status = 'Paused'::public.client_status)::integer AS clients_paused,
  count(*) FILTER (WHERE status = 'Churn'::public.client_status)::integer AS clients_churn,
  count(*) FILTER (WHERE NOT is_inactive AND phase = ANY (ARRAY['Onboarding'::public.client_phase, 'Build'::public.client_phase, 'Approval'::public.client_phase, 'Editing'::public.client_phase]))::integer AS clients_building,
  count(*) FILTER (WHERE NOT is_inactive AND phase = ANY (ARRAY['Go live'::public.client_phase, 'Optimize'::public.client_phase, 'Scale'::public.client_phase]))::integer AS clients_live,
  COALESCE(sum(assets_done) FILTER (WHERE NOT is_inactive), 0)::integer AS assets_done,
  COALESCE(sum(assets_total) FILTER (WHERE NOT is_inactive), 0)::integer AS assets_total,
  COALESCE(sum(assets_sent) FILTER (WHERE NOT is_inactive), 0)::integer AS assets_awaiting_approval,
  COALESCE(sum(assets_not_approved) FILTER (WHERE NOT is_inactive), 0)::integer AS assets_not_approved,
  count(*) FILTER (WHERE NOT is_inactive AND COALESCE(btrim(missing_from_client), '') <> '')::integer AS clients_missing_info,
  count(*) FILTER (WHERE NOT is_inactive AND days_since_update >= 14)::integer AS clients_stale,
  count(*) FILTER (WHERE NOT is_inactive AND phase = ANY (ARRAY['Go live'::public.client_phase, 'Optimize'::public.client_phase, 'Scale'::public.client_phase]) AND latest_period IS NULL)::integer AS clients_no_report,
  COALESCE(sum(ad_tests_live), 0)::integer AS ad_tests_live,
  COALESCE(sum(latest_spend), 0::numeric) AS spend,
  COALESCE(sum(latest_leads), 0::numeric) AS leads,
  COALESCE(sum(latest_booked_calls), 0::numeric) AS booked_calls,
  COALESCE(
    array_agg(DISTINCT btrim(client_partner) ORDER BY btrim(client_partner))
      FILTER (WHERE COALESCE(btrim(client_partner), '') <> ''),
    ARRAY[]::text[]
  ) AS client_partners
FROM public.client_risk_overview r
WHERE (SELECT private.is_manager())
GROUP BY assigned_am_id;

CREATE OR REPLACE VIEW public.operational_group_portfolio WITH (security_invoker = true) AS
SELECT g.id AS group_id,
  g.name AS group_name,
  g.parent_group_id,
  g.leader_id,
  m.profile_id AS member_id,
  c.id AS client_id,
  c.client_partner
FROM public.operational_groups g
JOIN public.operational_group_memberships m ON m.group_id = g.id
JOIN public.profiles p ON p.id = m.profile_id AND p.is_active
JOIN public.clients c ON c.assigned_am_id = m.profile_id
WHERE g.is_active;

-- CSV import -----------------------------------------------------------------
-- Input: JSON array of objects with row_number, name, business, client_partner,
-- optional assigned_am_id (internal owner) and the optional client fields.
-- A manager may leave the owner empty; a non-manager always owns the import.

CREATE OR REPLACE FUNCTION public.import_clients(batch jsonb)
RETURNS TABLE (source_row integer, client_id uuid, client_name text, business text, outcome text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  actor public.profiles%ROWTYPE;
  item jsonb;
  item_index integer := 0;
  row_value integer;
  assigned_value uuid;
  created_id uuid;
  name_value text;
  business_value text;
BEGIN
  IF jsonb_typeof(batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The import payload must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(batch) = 0 OR jsonb_array_length(batch) > 500 THEN
    RAISE EXCEPTION 'An import must contain between 1 and 500 clients.' USING ERRCODE = '22023';
  END IF;
  IF octet_length(batch::text) > 5 * 1024 * 1024 THEN
    RAISE EXCEPTION 'The import payload must be 5 MB or smaller.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active THEN
    RAISE EXCEPTION 'Only active users can import clients.' USING ERRCODE = '42501';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    item_index := item_index + 1;
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Import item % must be a JSON object.', item_index USING ERRCODE = '22023';
    END IF;
    IF coalesce(item->>'row_number', '') !~ '^\d+$' THEN
      RAISE EXCEPTION 'Import item % has an invalid row number.', item_index USING ERRCODE = '22023';
    END IF;
    row_value := (item->>'row_number')::integer;
    IF nullif(btrim(item->>'name'), '') IS NULL THEN
      RAISE EXCEPTION 'Row %: client name is required.', row_value USING ERRCODE = '23502';
    END IF;
    IF nullif(btrim(item->>'assigned_am_id'), '') IS NULL THEN
      IF NOT actor.is_manager THEN
        RAISE EXCEPTION 'Row %: owner is required.', row_value USING ERRCODE = '23502';
      END IF;
    ELSE
      IF btrim(item->>'assigned_am_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Row %: owner is invalid.', row_value USING ERRCODE = '22023';
      END IF;
      assigned_value := btrim(item->>'assigned_am_id')::uuid;
      IF NOT EXISTS (SELECT 1 FROM public.profiles t WHERE t.id = assigned_value AND t.is_active AND t.role <> 'tech') THEN
        RAISE EXCEPTION 'Row %: owner is not active.', row_value USING ERRCODE = '23514';
      END IF;
      IF NOT actor.is_manager AND assigned_value <> actor.id THEN
        RAISE EXCEPTION 'You can import clients only into your own portfolio.' USING ERRCODE = '42501';
      END IF;
    END IF;
    BEGIN
      PERFORM
        nullif(btrim(item->>'offer'), '')::public.client_offer,
        nullif(btrim(item->>'niche'), '')::public.client_niche,
        nullif(btrim(item->>'status'), '')::public.client_status,
        nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
        nullif(btrim(item->>'close_model'), '')::public.close_model,
        nullif(btrim(item->>'phase'), '')::public.client_phase,
        nullif(btrim(item->>'ticket'), '')::numeric,
        nullif(btrim(item->>'monthly_ad_budget'), '')::numeric;
    EXCEPTION WHEN invalid_text_representation OR invalid_parameter_value THEN
      RAISE EXCEPTION 'Row %: invalid value (%).', row_value, SQLERRM USING ERRCODE = '22023';
    END;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(batch) AS e(item) GROUP BY (e.item->>'row_number')::integer HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'The import payload contains repeated row numbers.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(batch) AS e(item)
    GROUP BY lower(btrim(e.item->>'name')), lower(btrim(coalesce(e.item->>'business', '')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'The import payload repeats the same client and business.' USING ERRCODE = '23505';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(batch) ORDER BY (value->>'row_number')::integer
  LOOP
    row_value := (item->>'row_number')::integer;
    name_value := btrim(item->>'name');
    business_value := nullif(btrim(item->>'business'), '');
    created_id := NULL;
    INSERT INTO public.clients (
      name, business, assigned_am_id, client_partner, offer, niche, status, onboarding_form, ticket,
      close_model, monthly_ad_budget, crm, website_platform, ad_account_id, phase,
      missing_from_client, next_step, links, notes
    ) VALUES (
      name_value, business_value,
      nullif(btrim(item->>'assigned_am_id'), '')::uuid,
      nullif(btrim(item->>'client_partner'), ''),
      nullif(btrim(item->>'offer'), '')::public.client_offer,
      nullif(btrim(item->>'niche'), '')::public.client_niche,
      coalesce(nullif(btrim(item->>'status'), '')::public.client_status, 'Onboarding'),
      nullif(btrim(item->>'onboarding_form'), '')::public.onboarding_form_status,
      nullif(btrim(item->>'ticket'), '')::numeric,
      nullif(btrim(item->>'close_model'), '')::public.close_model,
      nullif(btrim(item->>'monthly_ad_budget'), '')::numeric,
      nullif(btrim(item->>'crm'), ''),
      nullif(btrim(item->>'website_platform'), ''),
      nullif(btrim(item->>'ad_account_id'), ''),
      coalesce(nullif(btrim(item->>'phase'), '')::public.client_phase, 'Onboarding'),
      nullif(btrim(item->>'missing_from_client'), ''),
      nullif(btrim(item->>'next_step'), ''),
      nullif(btrim(item->>'links'), ''),
      nullif(btrim(item->>'notes'), '')
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO created_id;
    source_row := row_value;
    client_id := created_id;
    client_name := name_value;
    business := business_value;
    outcome := CASE WHEN created_id IS NULL THEN 'skipped_duplicate' ELSE 'created' END;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.import_clients(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_clients(jsonb) TO authenticated, service_role;

COMMIT;

-- Verification (read-only):
-- SELECT column_name, is_nullable FROM information_schema.columns
--  WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'client_partner';
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = 'public' AND column_name IN ('client_partner', 'client_partners')
--  ORDER BY 1;
