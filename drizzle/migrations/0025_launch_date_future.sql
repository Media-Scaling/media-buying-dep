-- 0025 - Launch date may be in the future
--
-- Release "Client launch date". Decided by Jesiel on 2026-12-07, after 0024: ads can be
-- ready and scheduled to start on a later date, so clients.launched_on may be a future date.
-- The 0024 check "The launch date cannot be in the future." is removed; launched_on now
-- follows the same range as expected_launch_date (2020-01-01 to 2099-12-31, 23514
-- "The launch date must be between 2020-01-01 and 2099-12-31.").
--
-- Status is unchanged: a client with launched_on set, past or future, is 'launched' in
-- client_overview and never overdue (so never in my_overdue_launches).
--
-- Non-destructive: replaces one trigger function (0024 definition with the new range check).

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
      RAISE EXCEPTION 'Only Media Buyers and above can change the expected launch date.'
        USING ERRCODE = '42501';
    END IF;
    IF launched_changed THEN
      RAISE EXCEPTION 'Only Media Buyers and above can set the launch date.'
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
    RAISE EXCEPTION 'The expected launch date must be between 2020-01-01 and 2099-12-31.'
      USING ERRCODE = '23514';
  END IF;
  -- Since 0025: a future launch date is allowed (ads ready and scheduled to start later).
  IF launched_changed AND NEW.launched_on IS NOT NULL
     AND NEW.launched_on NOT BETWEEN DATE '2020-01-01' AND DATE '2099-12-31' THEN
    RAISE EXCEPTION 'The launch date must be between 2020-01-01 and 2099-12-31.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.set_client_launch_dates() FROM PUBLIC, anon, authenticated;

COMMIT;
