import type { Json } from "@/integrations/supabase/types";

export const ASSIGNMENT_EVENT_TYPES = [
  "client.assigned",
  "client.reassigned",
  "client.unassigned",
  "client.assignment_baseline",
] as const;

/**
 * Field, asset and requirement changes logged by the database triggers
 * (migration 0003; requirement.updated from 0014, asset.updated kept for the
 * history written before it).
 */
export const CHANGE_EVENT_TYPES = [
  "client.created",
  "client.updated",
  "asset.updated",
  "requirement.updated",
  "client.phase_changed",
] as const;

/** Ad test runs of the client (migration 0017): started, status changed, deleted. */
export const AD_TEST_RUN_EVENT_TYPES = [
  "ad_test_run.started",
  "ad_test_run.updated",
  "ad_test_run.deleted",
] as const;

export const CLIENT_ACTIVITY_EVENT_TYPES = [
  ...ASSIGNMENT_EVENT_TYPES,
  "client.status_automatically_changed",
  ...CHANGE_EVENT_TYPES,
  ...AD_TEST_RUN_EVENT_TYPES,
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

export type FieldChange = { field: string; label: string; from: string; to: string };

export type ChangeEvent = {
  id: string;
  eventType: (typeof CHANGE_EVENT_TYPES)[number];
  actorId: string | null;
  /** Asset label for asset.updated, requirement name for requirement.updated, otherwise null. */
  asset: string | null;
  /** Stage of the requirement for requirement.updated, otherwise null. */
  stage: string | null;
  /**
   * Set on a client.updated stage change made by the database because every
   * requirement of the stage was approved (0014): the requirement whose
   * approval triggered it.
   */
  automatic: { requirement: string | null; stage: string | null } | null;
  changes: FieldChange[];
  createdAt: string;
};

export type AdTestRunEvent = {
  id: string;
  eventType: (typeof AD_TEST_RUN_EVENT_TYPES)[number];
  actorId: string | null;
  /** The test's angle when the event was logged. */
  angle: string | null;
  /** Run status at start or deletion; the new status for a status change. */
  status: string | null;
  changes: FieldChange[];
  createdAt: string;
};

type ClientActivityEventBase =
  AssignmentHistoryEvent | AutomaticStatusEvent | ChangeEvent | AdTestRunEvent;

export type ClientActivityEvent = ClientActivityEventBase & {
  /** True when the change came through the Claude connector (payload.source, migration 0023). */
  viaClaude: boolean;
};

/** Display names of logged client fields and asset columns. */
export const CHANGE_FIELD_LABEL: Record<string, string> = {
  name: "Client name",
  business: "Business",
  client_partner: "Client Partner",
  client_partner_id: "Client Partner",
  status_id: "Status",
  offer: "Offer",
  niche: "Niche",
  niche_id: "Niche",
  onboarding_form: "Onboarding form",
  ticket: "Ticket",
  close_model: "Close model",
  close_model_id: "Close model",
  monthly_ad_budget: "Monthly ad budget",
  crm: "CRM",
  crm_id: "CRM",
  website_platform: "Website platform",
  ad_account_id: "Ad account ID",
  phase: "Stage",
  expected_launch_date: "Expected ads launch",
  launched_on: "Ads live since",
  missing_from_client: "Missing from client",
  next_step: "Next step",
  links: "Links",
  notes: "Notes",
  status: "Status",
  link: "Link",
};

const ASSET_LABEL: Record<string, string> = {
  intro_deck: "Intro deck",
  landing_ty_page: "Landing + TY page",
  vsl_script: "VSL script",
  vsl_recorded: "VSL recorded",
  ty_video: "TY video",
  emails: "Emails",
  ad_creatives: "Ad creatives",
  iclosed: "iClosed",
  ad_account: "Ad account",
};

function displayValue(value: Json | undefined): string {
  if (value === null || value === undefined || value === "") return "empty";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/** {field: {from, to, from_label?, to_label?}} -> ordered, labelled changes. */
export function toFieldChanges(changes: Json | undefined): FieldChange[] {
  const record = payloadRecord(changes ?? null);
  return Object.entries(record).map(([field, raw]) => {
    const change = payloadRecord(raw ?? null);
    return {
      field,
      label: CHANGE_FIELD_LABEL[field] ?? field,
      from: displayValue(change["from_label"] ?? change["from"]),
      to: displayValue(change["to_label"] ?? change["to"]),
    };
  });
}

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

function toAdTestRunEvent(row: AssignmentEventRow): AdTestRunEvent | null {
  if (!(AD_TEST_RUN_EVENT_TYPES as readonly string[]).includes(row.event_type)) return null;
  const payload = payloadRecord(row.payload);
  const eventType = row.event_type as AdTestRunEvent["eventType"];
  const changes = eventType === "ad_test_run.updated" ? toFieldChanges(payload["changes"]) : [];
  const statusChange = changes.find((change) => change.field === "status");
  return {
    id: row.id,
    eventType,
    actorId: row.actor_id,
    angle: optionalString(payload["angle"]),
    status: statusChange ? statusChange.to : optionalString(payload["status"]),
    changes,
    createdAt: row.created_at,
  };
}

/**
 * One-line title of an ad test run event, e.g. Ad test "Fear of missing out"
 * started (Briefed) or Ad test "Fear of missing out" moved to Winner.
 */
export function adTestRunEventTitle(event: AdTestRunEvent) {
  const subject = `Ad test "${event.angle ?? "Untitled"}"`;
  switch (event.eventType) {
    case "ad_test_run.started":
      return event.status ? `${subject} started (${event.status})` : `${subject} started`;
    case "ad_test_run.updated":
      return event.status ? `${subject} moved to ${event.status}` : `${subject} updated`;
    case "ad_test_run.deleted":
      return `${subject} run deleted`;
  }
}

export function toClientActivityEvent(row: AssignmentEventRow): ClientActivityEvent | null {
  const event = toClientActivityEventBase(row);
  if (!event) return null;
  const viaClaude = payloadRecord(row.payload)["source"] === "claude_connector";
  return { ...event, viaClaude };
}

function toClientActivityEventBase(row: AssignmentEventRow): ClientActivityEventBase | null {
  const assignment = toAssignmentHistoryEvent(row);
  if (assignment) return assignment;
  const adTestRun = toAdTestRunEvent(row);
  if (adTestRun) return adTestRun;
  if ((CHANGE_EVENT_TYPES as readonly string[]).includes(row.event_type)) {
    const payload = payloadRecord(row.payload);
    const eventType = row.event_type as ChangeEvent["eventType"];
    let changes: FieldChange[];
    if (eventType === "client.phase_changed") {
      changes = toFieldChanges({
        phase: { from: payload["previous_phase"] ?? null, to: payload["phase"] ?? null },
      });
    } else if (eventType === "client.created") {
      changes = [];
    } else {
      changes = toFieldChanges(payload["changes"]);
    }
    const asset = optionalString(payload["asset"]);
    const requirement = optionalString(payload["requirement"]);
    const trigger = payloadRecord(payload["trigger"] ?? null);
    const automatic =
      eventType === "client.updated" && payload["automatic"] === true
        ? {
            requirement: optionalString(trigger["requirement"]),
            stage: optionalString(trigger["stage"]),
          }
        : null;
    return {
      id: row.id,
      eventType,
      actorId: row.actor_id,
      asset:
        eventType === "requirement.updated"
          ? requirement
          : asset
            ? (ASSET_LABEL[asset] ?? asset)
            : null,
      stage: eventType === "requirement.updated" ? optionalString(payload["stage"]) : null,
      automatic,
      changes,
      createdAt: row.created_at,
    };
  }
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

/**
 * One-line title of a change event, e.g. "Emails (Build) updated" or "Stage
 * moved to Approval automatically after Emails was approved".
 */
export function changeEventTitle(event: ChangeEvent) {
  switch (event.eventType) {
    case "client.created":
      return "Client created";
    case "asset.updated":
      return `${event.asset ?? "Asset"} updated`;
    case "requirement.updated": {
      const name = event.asset ?? "Requirement";
      const subject = event.stage ? `${name} (${event.stage})` : name;
      const status = event.changes.find((change) => change.field === "status");
      return status && event.changes.length === 1
        ? `${subject} marked ${status.to}`
        : `${subject} updated`;
    }
    case "client.updated":
    case "client.phase_changed": {
      const phase = event.changes.find((change) => change.field === "phase");
      if (event.automatic && phase) {
        return event.automatic.requirement
          ? `Stage moved to ${phase.to} automatically after ${event.automatic.requirement} was approved`
          : `Stage moved to ${phase.to} automatically`;
      }
      return event.changes.length === 1
        ? `${event.changes[0]?.label} changed`
        : `${event.changes.length} fields changed`;
    }
  }
}
