-- Media Buying Hub V16.9 — reporting GEO cleanup
--
-- Keeps GEO codes as stable reporting keys while showing clean country names
-- in the application. Legacy rows that stored a country name as the code are
-- remapped to their canonical catalog entry and removed.

BEGIN;

WITH legacy_aliases AS (
  SELECT
    alias.code AS legacy_code,
    canonical.code AS canonical_code
  FROM public.reporting_geos alias
  JOIN public.reporting_geos canonical
    ON lower(btrim(canonical.name)) = lower(btrim(alias.name))
   AND canonical.sort_order < 950
  WHERE alias.code <> canonical.code
    AND alias.sort_order >= 950
)
UPDATE public.client_test_slots slot
SET geo = mapping.canonical_code
FROM legacy_aliases mapping
WHERE slot.geo = mapping.legacy_code;

-- Handle common aliases even when the legacy display name was not identical to
-- the canonical catalog name.
UPDATE public.client_test_slots
SET geo = CASE upper(btrim(geo))
  WHEN 'GB' THEN 'UK'
  WHEN 'GREAT BRITAIN' THEN 'UK'
  WHEN 'UNITED KINGDOM' THEN 'UK'
  WHEN 'UNITEDKINGDOM' THEN 'UK'
  WHEN 'USA' THEN 'US'
  WHEN 'UNITED STATES' THEN 'US'
  WHEN 'UNITED STATES OF AMERICA' THEN 'US'
  WHEN 'UNITEDSTATES' THEN 'US'
  ELSE geo
END
WHERE upper(btrim(geo)) IN (
  'GB',
  'GREAT BRITAIN',
  'UNITED KINGDOM',
  'UNITEDKINGDOM',
  'USA',
  'UNITED STATES',
  'UNITED STATES OF AMERICA',
  'UNITEDSTATES'
);

DELETE FROM public.reporting_geos alias
USING public.reporting_geos canonical
WHERE lower(btrim(canonical.name)) = lower(btrim(alias.name))
  AND canonical.sort_order < 950
  AND alias.sort_order >= 950
  AND alias.code <> canonical.code;

DELETE FROM public.reporting_geos
WHERE code IN (
  'GB',
  'GREAT BRITAIN',
  'UNITED KINGDOM',
  'UNITEDKINGDOM',
  'USA',
  'UNITED STATES',
  'UNITED STATES OF AMERICA',
  'UNITEDSTATES'
)
AND code NOT IN ('UK', 'US');

-- Keep any remaining production-only GEO readable instead of displaying the
-- all-uppercase value inherited from old free-text fields.
UPDATE public.reporting_geos
SET name = initcap(lower(btrim(name)))
WHERE sort_order >= 950
  AND name IS DISTINCT FROM initcap(lower(btrim(name)));

UPDATE public.reporting_geos
SET name = CASE code
  WHEN 'US' THEN 'United States'
  WHEN 'UK' THEN 'United Kingdom'
  ELSE name
END
WHERE code IN ('US', 'UK');

COMMIT;

-- Verification: every boolean should be true and both duplicate counts should
-- be exactly one.
SELECT
  NOT EXISTS (
    SELECT lower(btrim(name))
    FROM public.reporting_geos
    WHERE is_active
    GROUP BY lower(btrim(name))
    HAVING count(*) > 1
  ) AS active_geo_names_are_unique,
  NOT EXISTS (
    SELECT 1
    FROM public.reporting_geos
    WHERE is_active
      AND name <> initcap(lower(btrim(name)))
  ) AS active_geo_names_are_title_case,
  NOT EXISTS (
    SELECT 1
    FROM public.client_test_slots
    WHERE upper(btrim(geo)) IN (
      'GB',
      'GREAT BRITAIN',
      'UNITED KINGDOM',
      'UNITEDKINGDOM',
      'USA',
      'UNITED STATES',
      'UNITED STATES OF AMERICA',
      'UNITEDSTATES'
    )
  ) AS test_slots_use_canonical_geo_codes,
  (SELECT count(*) FROM public.reporting_geos WHERE code = 'US') AS united_states_rows,
  (SELECT count(*) FROM public.reporting_geos WHERE code = 'UK') AS united_kingdom_rows;
