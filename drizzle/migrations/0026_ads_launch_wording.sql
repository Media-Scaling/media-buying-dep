-- 0026 - Ads launch wording in the launch date errors
--
-- Release "Ads launch wording" (2026-12-14). Jesiel: "launch date" was ambiguous; it is the
-- day the client's ads go live. The UI now says "Expected ads launch" and "Ads live since";
-- this migration gives the errors of trg_07_client_launch_dates the same words:
-- - 42501 "Only Media Buyers and above can change the expected ads launch."
-- - 42501 "Only Media Buyers and above can set the ads live date."
-- - 23514 "The expected ads launch must be between 2020-01-01 and 2099-12-31."
-- - 23514 "The ads live date must be between 2020-01-01 and 2099-12-31."
--
-- Non-destructive: replaces one trigger function (0025 definition, messages only; same
-- logic, same error codes).

BEGIN;

CREATE OR REPLACE FUNCTION private.set_client_launch_dates()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  api_user boolean := current_user = 'authenticated';
  can_edit boolean := private.current_user_role()
    IN ('admin'::public.user_role, 'manager'::public.user_role, 'media_buyer'::public.user_role);
  expected_changed boolean;
  launched_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    expected_changed := false;  -- whoever may create the client may give the expected date
    launched_changed := NEW.launched_on IS NOT NULL;
  ELSE
    expected_changed := NEW.expected_launch_date IS DISTINCT FROM OLD.expected_launch_date;
    launched_changed := NEW.launched_on IS DISTINCT FROM OLD.launched_on;
  END IF;

  IF api_user AND NOT can_edit THEN
    IF expected_changed THEN
      RAISE EXCEPTION 'Only Media Buyers and above can change the expected ads launch.'
        USING ERRCODE = '42501';
    END IF;
    IF launched_changed THEN
      RAISE EXCEPTION 'Only Media Buyers and above can set the ads live date.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Automatic launch date: the first move from Go live to a later delivery stage. A value
  -- written by hand in the same statement wins; a demotion never clears it.
  IF TG_OP = 'UPDATE'
     AND NOT launched_changed
     AND OLD.launched_on IS NULL
     AND OLD.phase = 'Go live'::public.client_phase
     AND NEW.phase IN ('Optimize'::public.client_phase, 'Scale'::public.client_phase) THEN
    NEW.launched_on := private.business_today();
  END IF;

  IF (expected_changed OR TG_OP = 'INSERT') AND NEW.expected_launch_date IS NOT NULL
     AND NEW.expected_launch_date NOT BETWEEN DATE '2020-01-01' AND DATE '2099-12-31' THEN
    RAISE EXCEPTION 'The expected ads launch must be between 2020-01-01 and 2099-12-31.'
      USING ERRCODE = '23514';
  END IF;
  -- Since 0025: a future launch date is allowed (ads ready and scheduled to start later).
  IF launched_changed AND NEW.launched_on IS NOT NULL
     AND NEW.launched_on NOT BETWEEN DATE '2020-01-01' AND DATE '2099-12-31' THEN
    RAISE EXCEPTION 'The ads live date must be between 2020-01-01 and 2099-12-31.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.set_client_launch_dates() FROM PUBLIC, anon, authenticated;

COMMIT;
