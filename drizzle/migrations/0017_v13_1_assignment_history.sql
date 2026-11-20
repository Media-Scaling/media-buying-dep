-- Media Buying Hub V13.1 — assignment history baseline
--
-- V12.4 made activity_events the canonical immutable event log and already
-- records every new assignment, reassignment and unassignment. V13.1 keeps
-- that single source of truth and adds an explicit baseline only for clients
-- that predate the event log and have no assignment history yet.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_events_assignment_baseline
  ON public.activity_events (client_id, event_type)
  WHERE event_type = 'client.assignment_baseline';

INSERT INTO public.activity_events (
  event_type,
  actor_id,
  recipient_id,
  client_id,
  subject_type,
  subject_id,
  payload
)
SELECT
  'client.assignment_baseline',
  NULL,
  c.assigned_am_id,
  c.id,
  'client',
  c.id,
  jsonb_build_object(
    'previous_assigned_am_id', NULL,
    'assigned_am_id', c.assigned_am_id,
    'baseline', true
  )
FROM public.clients c
WHERE c.assigned_am_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.activity_events ae
    WHERE ae.client_id = c.id
      AND ae.event_type IN (
        'client.assigned',
        'client.reassigned',
        'client.unassigned',
        'client.assignment_baseline'
      )
  )
ON CONFLICT (client_id, event_type)
  WHERE event_type = 'client.assignment_baseline'
  DO NOTHING;

COMMENT ON INDEX public.idx_activity_events_assignment_baseline IS
  'Guarantees a single non-historical baseline marker per client.';

COMMIT;

SELECT
  (
    SELECT COUNT(*)
    FROM public.activity_events
    WHERE event_type = 'client.assignment_baseline'
  ) AS assignment_baselines,
  NOT EXISTS (
    SELECT 1
    FROM public.clients c
    WHERE c.assigned_am_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.activity_events ae
        WHERE ae.client_id = c.id
          AND ae.event_type IN (
            'client.assigned',
            'client.reassigned',
            'client.unassigned',
            'client.assignment_baseline'
          )
      )
  ) AS every_assigned_client_has_history,
  NOT EXISTS (
    SELECT 1
    FROM public.activity_events
    WHERE event_type = 'client.assignment_baseline'
    GROUP BY client_id
    HAVING COUNT(*) > 1
  ) AS baselines_are_unique,
  NOT EXISTS (
    SELECT 1
    FROM public.activity_events
    WHERE event_type = 'client.assignment_baseline'
      AND actor_id IS NOT NULL
  ) AS baselines_do_not_invent_actor;
