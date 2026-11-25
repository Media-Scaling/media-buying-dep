-- 0011: users edit their own profile (F8); clients move without offboarding and can be
-- split across several people on offboarding (F9).
--
-- F8 (profile)
-- 1. public.profiles gains job_title, phone and avatar_url (all nullable).
--    trg_05_normalize_profile_fields trims the values (empty -> NULL for the new fields,
--    single spaces in names and titles) and rejects bad input with a readable message;
--    CHECK constraints keep the same rules as a backstop:
--      full_name  1..120 characters when set (a set name can never become blank)
--      job_title  1..80 characters
--      phone      up to 32 characters, digits, spaces and + ( ) - . only, at least one digit
--      avatar_url up to 1024 characters, https:// only
-- 2. Column grant: authenticated may UPDATE full_name, job_title, phone, avatar_url and
--    nothing else. Policy profiles_update_own (replaces profiles_update_own_name): only the
--    own row, only while active. It does not use private.can_write(), so viewers can edit
--    their own profile too. role / is_active stay out of reach (no column grant).
-- 3. Storage bucket "avatars": public (files are served by their public URL), 2 MB,
--    image/png, image/jpeg, image/webp. Path convention: "<auth.uid()>/<file name>".
--    Active users can read, insert, update and delete only objects inside their own folder;
--    nobody can list other people's folders through the API.
--
-- F9 (client transfer)
-- 4. private.apply_client_assignments(assignments, required_owner): the one place that
--    validates and applies a list of {client_id, to_profile_id}. Every client must exist and
--    appear once; every new owner must be active and not 'tech' or 'viewer' (same rule as
--    import_clients). Rows whose owner does not change are skipped. All or nothing.
--    Not callable by API roles; only the public RPCs below use it.
-- 5. public.transfer_clients(assignments jsonb) RETURNS integer: active managers move any
--    clients to new owners without offboarding anyone. Returns how many changed owner.
--    History: trg_capture_client_assignment_event already writes one client.reassigned /
--    client.assigned event per client (and its notification), so no extra event is added.
-- 6. public.offboard_team_member(target_user_id, reassign_to_id, client_assignments):
--    replaces the 2-argument version. client_assignments (optional) splits the portfolio;
--    reassign_to_id (optional) is the owner of every client not listed. Every client of the
--    person must get an owner, and the person must own zero clients afterwards. Fixes the
--    recipient rule: a viewer can no longer receive a portfolio. The user.offboarded event
--    payload gains "assignments" (client ids grouped by new owner).

BEGIN;

-- ---------------------------------------------------------------------------
-- F8: profile fields
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS avatar_url text;

COMMENT ON COLUMN public.profiles.job_title IS 'Free-text job title shown on the profile. Edited by the user.';
COMMENT ON COLUMN public.profiles.phone IS 'Contact phone as typed (digits, spaces, + ( ) - .). Edited by the user.';
COMMENT ON COLUMN public.profiles.avatar_url IS
  'Public https URL of the profile picture, normally a file in the avatars bucket under "<user id>/". Edited by the user.';

CREATE OR REPLACE FUNCTION private.normalize_profile_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.full_name IS NOT NULL THEN
    NEW.full_name := regexp_replace(btrim(NEW.full_name), '\s+', ' ', 'g');
    IF TG_OP = 'INSERT' THEN
      -- Sign-up names come from Google; never block a sign-up over an unusually long name.
      NEW.full_name := btrim(left(NEW.full_name, 120));
    END IF;
    IF NEW.full_name = '' THEN
      RAISE EXCEPTION 'Name cannot be blank.' USING ERRCODE = '23514';
    END IF;
    IF char_length(NEW.full_name) > 120 THEN
      RAISE EXCEPTION 'Name must be 120 characters or fewer.' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.full_name IS NOT NULL THEN
    RAISE EXCEPTION 'Name cannot be blank.' USING ERRCODE = '23514';
  END IF;

  NEW.job_title := nullif(regexp_replace(btrim(NEW.job_title), '\s+', ' ', 'g'), '');
  IF char_length(NEW.job_title) > 80 THEN
    RAISE EXCEPTION 'Job title must be 80 characters or fewer.' USING ERRCODE = '23514';
  END IF;

  NEW.phone := nullif(btrim(NEW.phone), '');
  IF NEW.phone IS NOT NULL THEN
    IF char_length(NEW.phone) > 32 THEN
      RAISE EXCEPTION 'Phone must be 32 characters or fewer.' USING ERRCODE = '23514';
    END IF;
    IF NEW.phone !~ '^[0-9+() .-]+$' OR NEW.phone !~ '[0-9]' THEN
      RAISE EXCEPTION 'Phone can only contain digits, spaces and + ( ) - .' USING ERRCODE = '23514';
    END IF;
  END IF;

  NEW.avatar_url := nullif(btrim(NEW.avatar_url), '');
  IF NEW.avatar_url IS NOT NULL THEN
    IF char_length(NEW.avatar_url) > 1024 THEN
      RAISE EXCEPTION 'Picture URL must be 1024 characters or fewer.' USING ERRCODE = '23514';
    END IF;
    IF NEW.avatar_url !~ '^https://[^[:space:]]+$' THEN
      RAISE EXCEPTION 'Picture URL must start with https://.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.normalize_profile_fields() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_05_normalize_profile_fields ON public.profiles;
CREATE TRIGGER trg_05_normalize_profile_fields
BEFORE INSERT OR UPDATE OF full_name, job_title, phone, avatar_url ON public.profiles
FOR EACH ROW EXECUTE FUNCTION private.normalize_profile_fields();

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_full_name_format,
  DROP CONSTRAINT IF EXISTS profiles_job_title_format,
  DROP CONSTRAINT IF EXISTS profiles_phone_format,
  DROP CONSTRAINT IF EXISTS profiles_avatar_url_format;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_full_name_format CHECK (
    full_name IS NULL OR (full_name = btrim(full_name) AND char_length(full_name) BETWEEN 1 AND 120)
  ),
  ADD CONSTRAINT profiles_job_title_format CHECK (
    job_title IS NULL OR (job_title = btrim(job_title) AND char_length(job_title) BETWEEN 1 AND 80)
  ),
  ADD CONSTRAINT profiles_phone_format CHECK (
    phone IS NULL OR (char_length(phone) <= 32 AND phone ~ '^[0-9+() .-]+$' AND phone ~ '[0-9]')
  ),
  ADD CONSTRAINT profiles_avatar_url_format CHECK (
    avatar_url IS NULL OR (char_length(avatar_url) <= 1024 AND avatar_url ~ '^https://[^[:space:]]+$')
  );

-- Own row only, while active; viewers included (no private.can_write()).
GRANT UPDATE (full_name, job_title, phone, avatar_url) ON public.profiles TO authenticated;
DROP POLICY IF EXISTS profiles_update_own_name ON public.profiles;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) AND (SELECT private.is_active_user()))
  WITH CHECK (id = (SELECT auth.uid()));

-- ---------------------------------------------------------------------------
-- F8: avatars bucket
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 2097152, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Public reads go through the public URL (bucket.public = true) and need no policy.
-- The API (list, upsert, update, delete) only sees the caller's own folder.
DROP POLICY IF EXISTS avatars_select_own ON storage.objects;
CREATE POLICY avatars_select_own ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  );

DROP POLICY IF EXISTS avatars_insert_own ON storage.objects;
CREATE POLICY avatars_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  );

DROP POLICY IF EXISTS avatars_update_own ON storage.objects;
CREATE POLICY avatars_update_own ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  );

DROP POLICY IF EXISTS avatars_delete_own ON storage.objects;
CREATE POLICY avatars_delete_own ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT private.is_active_user())
  );

-- ---------------------------------------------------------------------------
-- F9: one place for the client assignment rules
-- ---------------------------------------------------------------------------

-- Validates every assignment first, then moves all changed clients in one UPDATE.
-- required_owner (offboarding): every listed client must belong to that person, and
-- nobody may assign a client back to them.
-- Returns the clients that changed owner: [{client_id, from_profile_id, to_profile_id}].
-- SECURITY INVOKER and not executable by API roles: callers are the SECURITY DEFINER
-- RPCs below, which check who may move clients.
CREATE OR REPLACE FUNCTION private.apply_client_assignments(
  assignments jsonb,
  required_owner uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  item jsonb;
  item_index bigint;
  client_value uuid;
  recipient_value uuid;
  client_row record;
  recipient_row public.profiles%ROWTYPE;
  client_ids uuid[] := ARRAY[]::uuid[];
  recipient_ids uuid[] := ARRAY[]::uuid[];
  moved jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(assignments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Client assignments must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(assignments) > 1000 THEN
    RAISE EXCEPTION 'Move at most 1000 clients at a time.' USING ERRCODE = '22023';
  END IF;

  FOR item, item_index IN
    SELECT e.value, e.ordinality FROM jsonb_array_elements(assignments) WITH ORDINALITY AS e
  LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Assignment % must be an object with client_id and to_profile_id.', item_index
        USING ERRCODE = '22023';
    END IF;
    IF coalesce(btrim(item->>'client_id'), '') !~* uuid_pattern THEN
      RAISE EXCEPTION 'Assignment %: client_id is not a valid id.', item_index USING ERRCODE = '22023';
    END IF;
    IF coalesce(btrim(item->>'to_profile_id'), '') !~* uuid_pattern THEN
      RAISE EXCEPTION 'Assignment %: to_profile_id is not a valid id.', item_index USING ERRCODE = '22023';
    END IF;
    client_value := btrim(item->>'client_id')::uuid;
    recipient_value := btrim(item->>'to_profile_id')::uuid;

    SELECT c.id, c.name, c.assigned_am_id INTO client_row
    FROM public.clients c WHERE c.id = client_value
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Assignment %: client not found.', item_index USING ERRCODE = 'P0002';
    END IF;
    IF client_value = ANY (client_ids) THEN
      RAISE EXCEPTION 'Client "%" appears more than once.', client_row.name USING ERRCODE = '22023';
    END IF;
    IF required_owner IS NOT NULL THEN
      IF client_row.assigned_am_id IS DISTINCT FROM required_owner THEN
        RAISE EXCEPTION 'Client "%" is not in this person''s portfolio.', client_row.name
          USING ERRCODE = '23514';
      END IF;
      IF recipient_value = required_owner THEN
        RAISE EXCEPTION 'Choose someone other than the person leaving for client "%".', client_row.name
          USING ERRCODE = '23514';
      END IF;
    END IF;

    -- FOR SHARE: the new owner cannot be offboarded while this transfer runs.
    SELECT * INTO recipient_row FROM public.profiles p WHERE p.id = recipient_value FOR SHARE;
    IF NOT FOUND OR NOT recipient_row.is_active THEN
      RAISE EXCEPTION 'Choose an active Client Partner for client "%".', client_row.name
        USING ERRCODE = '23514';
    END IF;
    IF recipient_row.role IN ('tech', 'viewer') THEN
      RAISE EXCEPTION 'Tech and Viewer users cannot own clients (client "%").', client_row.name
        USING ERRCODE = '23514';
    END IF;

    client_ids := client_ids || client_value;
    recipient_ids := recipient_ids || recipient_value;
    IF client_row.assigned_am_id IS DISTINCT FROM recipient_value THEN
      moved := moved || jsonb_build_array(jsonb_build_object(
        'client_id', client_value,
        'from_profile_id', client_row.assigned_am_id,
        'to_profile_id', recipient_value
      ));
    END IF;
  END LOOP;

  -- One statement: assignment events fire per row, pipeline snapshots once.
  UPDATE public.clients c
  SET assigned_am_id = a.to_profile_id
  FROM unnest(client_ids, recipient_ids) AS a(client_id, to_profile_id)
  WHERE c.id = a.client_id
    AND c.assigned_am_id IS DISTINCT FROM a.to_profile_id;

  RETURN moved;
END;
$$;

REVOKE ALL ON FUNCTION private.apply_client_assignments(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.apply_client_assignments(jsonb, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- F9: transfer_clients
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.transfer_clients(assignments jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can transfer clients.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(assignments) = 'array' AND jsonb_array_length(assignments) = 0 THEN
    RAISE EXCEPTION 'Choose at least one client to transfer.' USING ERRCODE = '22023';
  END IF;
  -- Each moved client is logged by trg_capture_client_assignment_event (client.reassigned).
  RETURN jsonb_array_length(private.apply_client_assignments(assignments));
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_clients(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_clients(jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- F9: offboard_team_member with a split portfolio
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.offboard_team_member(uuid, uuid);

CREATE OR REPLACE FUNCTION public.offboard_team_member(
  target_user_id uuid,
  reassign_to_id uuid DEFAULT NULL,
  client_assignments jsonb DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor public.profiles%ROWTYPE;
  target public.profiles%ROWTYPE;
  recipient public.profiles%ROWTYPE;
  listed_ids text[];
  plan jsonb;
  moved jsonb;
  moved_clients integer := 0;
  missing_count integer;
  grouped jsonb;
  event_payload jsonb;
BEGIN
  SELECT * INTO actor FROM public.profiles WHERE id = auth.uid();
  IF NOT FOUND OR NOT actor.is_active OR NOT actor.is_manager THEN
    RAISE EXCEPTION 'Only active managers can offboard team members.' USING ERRCODE = '42501';
  END IF;
  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot deactivate your own access.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO target FROM public.profiles WHERE id = target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team member not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT target.is_active THEN
    RAISE EXCEPTION 'This account is already deactivated.' USING ERRCODE = '23514';
  END IF;
  IF target.role IN ('admin', 'manager') AND actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can offboard managers or administrators.' USING ERRCODE = '42501';
  END IF;
  IF target.role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id <> target.id AND p.role = 'admin' AND p.is_active) THEN
    RAISE EXCEPTION 'The last active administrator cannot be deactivated.' USING ERRCODE = '23514';
  END IF;

  IF client_assignments IS NOT NULL AND jsonb_typeof(client_assignments) <> 'array' THEN
    RAISE EXCEPTION 'Client assignments must be a JSON array.' USING ERRCODE = '22023';
  END IF;

  IF reassign_to_id IS NOT NULL THEN
    IF reassign_to_id = target_user_id THEN
      RAISE EXCEPTION 'The portfolio must be assigned to someone else.' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO recipient FROM public.profiles WHERE id = reassign_to_id FOR SHARE;
    IF NOT FOUND OR NOT recipient.is_active THEN
      RAISE EXCEPTION 'Choose an active Client Partner for the portfolio.' USING ERRCODE = '23514';
    END IF;
    IF recipient.role IN ('tech', 'viewer') THEN
      RAISE EXCEPTION 'Tech and Viewer users cannot own a client portfolio.' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Lock the portfolio so it cannot change while it is being split.
  PERFORM 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id FOR UPDATE;

  SELECT coalesce(array_agg(lower(btrim(e.value->>'client_id'))), ARRAY[]::text[])
  INTO listed_ids
  FROM jsonb_array_elements(coalesce(client_assignments, '[]'::jsonb)) AS e
  WHERE jsonb_typeof(e.value) = 'object';

  IF reassign_to_id IS NULL THEN
    SELECT count(*) INTO missing_count
    FROM public.clients c
    WHERE c.assigned_am_id = target_user_id AND NOT (c.id::text = ANY (listed_ids));
    IF missing_count > 0 THEN
      IF client_assignments IS NULL THEN
        RAISE EXCEPTION 'Choose an active Client Partner to receive this portfolio.' USING ERRCODE = '23514';
      END IF;
      RAISE EXCEPTION 'Choose a new owner for every client of this person (% without one).', missing_count
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Listed clients first, then the default owner for everything not listed.
  plan := coalesce(client_assignments, '[]'::jsonb) || coalesce((
    SELECT jsonb_agg(jsonb_build_object('client_id', c.id, 'to_profile_id', reassign_to_id) ORDER BY c.name, c.id)
    FROM public.clients c
    WHERE reassign_to_id IS NOT NULL
      AND c.assigned_am_id = target_user_id
      AND NOT (c.id::text = ANY (listed_ids))
  ), '[]'::jsonb);

  moved := private.apply_client_assignments(plan, target_user_id);
  moved_clients := jsonb_array_length(moved);

  IF EXISTS (SELECT 1 FROM public.clients c WHERE c.assigned_am_id = target_user_id) THEN
    RAISE EXCEPTION 'This person still owns clients. Choose a new owner for every client before deactivating.'
      USING ERRCODE = '23514';
  END IF;

  DELETE FROM public.operational_group_memberships WHERE profile_id = target_user_id;
  UPDATE public.profiles SET role = 'account_manager', is_active = false, deactivated_at = now()
  WHERE id = target_user_id;

  -- Client ids grouped by new owner; counts only if the list would not fit the event.
  SELECT coalesce(jsonb_agg(g.entry ORDER BY g.entry->>'to_profile_id'), '[]'::jsonb) INTO grouped
  FROM (
    SELECT jsonb_build_object(
      'to_profile_id', m.value->>'to_profile_id',
      'clients', count(*),
      'client_ids', jsonb_agg(m.value->>'client_id' ORDER BY m.value->>'client_id')
    ) AS entry
    FROM jsonb_array_elements(moved) AS m
    GROUP BY m.value->>'to_profile_id'
  ) g;
  event_payload := jsonb_build_object(
    'previous_role', target.role,
    'reassigned_to', reassign_to_id,
    'moved_clients', moved_clients,
    'assignments', grouped
  );
  IF octet_length(event_payload::text) > 15000 THEN
    event_payload := jsonb_set(event_payload, '{assignments}', (
      SELECT coalesce(jsonb_agg(x.value - 'client_ids'), '[]'::jsonb) FROM jsonb_array_elements(grouped) AS x
    ));
  END IF;

  INSERT INTO public.activity_events (event_type, actor_id, recipient_id, subject_type, subject_id, payload)
  VALUES ('user.offboarded', auth.uid(), target_user_id, 'profile', target_user_id, event_payload);

  RETURN moved_clients;
END;
$$;

REVOKE ALL ON FUNCTION public.offboard_team_member(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.offboard_team_member(uuid, uuid, jsonb) TO authenticated, service_role;

COMMIT;
