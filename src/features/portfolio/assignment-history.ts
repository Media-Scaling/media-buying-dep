import type { Json } from "@/integrations/supabase/types";

export const ASSIGNMENT_EVENT_TYPES = [
  "client.assigned",
  "client.reassigned",
  "client.unassigned",
  "client.assignment_baseline",
] as const;

export const CLIENT_ACTIVITY_EVENT_TYPES = [
  ...ASSIGNMENT_EVENT_TYPES,
  "client.status_automatically_changed",
] as const;

export type AssignmentEventType = (typeof ASSIGNMENT_EVENT_TYPES)[number];

export type AssignmentHistoryEvent = {
  id: string;
  eventType: AssignmentEventType;
  actorId: string | null;
  previousAmId: string | null;
  assignedAmId: string | null;
  reason: string | null;
  createdAt: string;
};

export type AutomaticStatusEvent = {
  id: string;
  eventType: "client.status_automatically_changed";
  actorId: string | null;
  previousStatusName: string | null;
  statusName: string | null;
  reason: string | null;
  createdAt: string;
};

export type ClientActivityEvent = AssignmentHistoryEvent | AutomaticStatusEvent;

type AssignmentEventRow = {
  id: string;
  event_type: string;
  actor_id: string | null;
  payload: Json;
  created_at: string;
};

function payloadRecord(payload: Json): Record<string, Json | undefined> {
  if (!payload || Array.isArray(payload) || typeof payload !== "object") return {};
  return payload;
}

function optionalString(value: Json | undefined): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function toAssignmentHistoryEvent(row: AssignmentEventRow): AssignmentHistoryEvent | null {
  if (!ASSIGNMENT_EVENT_TYPES.includes(row.event_type as AssignmentEventType)) return null;

  const payload = payloadRecord(row.payload);
  return {
    id: row.id,
    eventType: row.event_type as AssignmentEventType,
    actorId: row.actor_id,
    previousAmId: optionalString(payload["previous_assigned_am_id"]),
    assignedAmId: optionalString(payload["assigned_am_id"]),
    reason: optionalString(payload["reason"]),
    createdAt: row.created_at,
  };
}

export function toClientActivityEvent(row: AssignmentEventRow): ClientActivityEvent | null {
  const assignment = toAssignmentHistoryEvent(row);
  if (assignment) return assignment;
  if (row.event_type !== "client.status_automatically_changed") return null;

  const payload = payloadRecord(row.payload);
  return {
    id: row.id,
    eventType: "client.status_automatically_changed",
    actorId: row.actor_id,
    previousStatusName: optionalString(payload["previous_status_name"]),
    statusName: optionalString(payload["status_name"]),
    reason: optionalString(payload["reason"]),
    createdAt: row.created_at,
  };
}
