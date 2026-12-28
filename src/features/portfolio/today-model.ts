import { CLIENT_PHASES, matchesClientPartner, type ClientPhase } from "../../lib/am.ts";
import type {
  ActiveClientRequirement,
  RequirementStatus,
} from "../operations/model/requirements.ts";
import type { ClientOverviewRow } from "./client-overview.ts";
import {
  compareByLaunch,
  matchesLaunchFilter,
  type LaunchFields,
  type LaunchFilter,
} from "./launch-model.ts";

/**
 * Today (C21): the daily management board. Every active client with
 * its stage, the progress of that stage and the requirements of the current
 * stage that are still open. The counts come from client_overview; the open
 * items come from client_requirements (already scoped by RLS). Pure, so tests
 * run with `node --experimental-strip-types`.
 */

/**
 * Stage cards, in board order: the 7 delivery stages. Today shows active clients only, so
 * Paused has no card.
 */
export const TODAY_STAGES: readonly ClientPhase[] = CLIENT_PHASES.filter(
  (phase) => phase !== "Paused",
);

/** More than this many days in one stage reads as stuck. */
export const LONG_IN_STAGE_DAYS = 14;
/** This many days or more without an update reads as stale. */
export const STALE_UPDATE_DAYS = 7;

export type TodayOverview = Pick<
  ClientOverviewRow,
  | "client_id"
  | "name"
  | "business"
  | "client_partner"
  | "client_partner_id"
  | "phase"
  | "in_pipeline"
  | "is_inactive"
  | "pipeline_column"
  | "stage_requirements_done"
  | "stage_requirements_total"
  | "days_in_stage"
  | "days_since_update"
  | "expected_launch_date"
  | "launched_on"
  | "launch_status"
  | "days_overdue"
>;

export type TodayRequirement = Pick<
  ActiveClientRequirement,
  "id" | "client_id" | "status" | "applies" | "stage_requirements"
>;

export type OpenItem = { id: string; name: string; status: RequirementStatus };

/** What the "To do now" cell shows. */
export type TodayTodo =
  { kind: "open"; items: OpenItem[] } | { kind: "all-approved" } | { kind: "no-requirements" };

export type TodayRow = {
  clientId: string;
  name: string;
  /** The client's company, shown under the name. */
  business: string | null;
  clientPartner: string | null;
  clientPartnerId: string | null;
  stage: ClientPhase;
  done: number;
  total: number;
  todo: TodayTodo;
  daysInStage: number | null;
  daysSinceUpdate: number;
  /** Launch columns from client_overview (0024), for the chip, filter and sort. */
  launch: LaunchFields;
};

export type TodayFilters = {
  /** "" = every stage. */
  stage: ClientPhase | "";
  /** Client Partner filter value (see matchesClientPartner). */
  clientPartner: string;
  openOnly: boolean;
  /** Launch filter (see matchesLaunchFilter); "" = every client. */
  launch: LaunchFilter;
};

export const NO_TODAY_FILTERS: TodayFilters = {
  stage: "",
  clientPartner: "",
  openOnly: false,
  launch: "",
};

/**
 * The not-approved requirements of each client's current stage that apply to
 * its close model (`applies`, 0027), keyed by client id. Requirements keep their catalog order (sort them first, as
 * activeClientRequirements does).
 */
export function openItemsByClient(
  overview: readonly Pick<TodayOverview, "client_id" | "phase">[],
  requirements: readonly TodayRequirement[],
) {
  const phaseOf = new Map(overview.map((row) => [row.client_id, row.phase]));
  const byClient = new Map<string, OpenItem[]>();
  for (const requirement of requirements) {
    if (requirement.status === "Approved" || !requirement.applies) continue;
    const phase = phaseOf.get(requirement.client_id);
    if (!phase || requirement.stage_requirements.stage !== phase) continue;
    const items = byClient.get(requirement.client_id) ?? [];
    items.push({
      id: requirement.id,
      name: requirement.stage_requirements.name,
      status: requirement.status,
    });
    byClient.set(requirement.client_id, items);
  }
  return byClient;
}

function todoFor(total: number, items: OpenItem[]): TodayTodo {
  if (items.length > 0) return { kind: "open", items };
  return total > 0 ? { kind: "all-approved" } : { kind: "no-requirements" };
}

/** One row per active client (paused and churned clients left out), in launch order. */
export function buildTodayRows(
  overview: readonly TodayOverview[],
  requirements: readonly TodayRequirement[],
): TodayRow[] {
  const open = openItemsByClient(overview, requirements);
  return overview
    .flatMap((row): TodayRow[] => {
      const stage = row.pipeline_column;
      if (!row.in_pipeline || row.is_inactive || !stage || stage === "Paused") return [];
      const total = Number(row.stage_requirements_total) || 0;
      return [
        {
          clientId: row.client_id,
          name: row.name,
          business: row.business?.trim() || null,
          clientPartner: row.client_partner,
          clientPartnerId: row.client_partner_id,
          stage,
          done: Number(row.stage_requirements_done) || 0,
          total,
          todo: todoFor(total, open.get(row.client_id) ?? []),
          daysInStage: row.days_in_stage ?? null,
          daysSinceUpdate: Number(row.days_since_update) || 0,
          launch: {
            expected_launch_date: row.expected_launch_date ?? null,
            launched_on: row.launched_on ?? null,
            launch_status: row.launch_status ?? null,
            days_overdue: row.days_overdue ?? null,
          },
        },
      ];
    })
    .sort(compareTodayRows);
}

/**
 * Launch order (compareByLaunch: expected date, earliest first; then launched
 * clients; then no date), then stage order, then client name.
 */
export function compareTodayRows(a: TodayRow, b: TodayRow) {
  return (
    compareByLaunch(a.launch, b.launch) ||
    TODAY_STAGES.indexOf(a.stage) - TODAY_STAGES.indexOf(b.stage) ||
    a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  );
}

export function hasOpenItems(row: Pick<TodayRow, "todo">) {
  return row.todo.kind === "open";
}

/** Client Partner, "only open items" and Launch: the filters the stage cards count under. */
function matchesScope(row: TodayRow, filters: TodayFilters, today?: string) {
  return (
    matchesClientPartner(row.clientPartnerId, filters.clientPartner) &&
    (!filters.openOnly || hasOpenItems(row)) &&
    matchesLaunchFilter(row.launch, filters.launch, today)
  );
}

/** Rows shown in the table: every filter applied. */
export function filterTodayRows(rows: readonly TodayRow[], filters: TodayFilters, today?: string) {
  return rows.filter(
    (row) => matchesScope(row, filters, today) && (!filters.stage || row.stage === filters.stage),
  );
}

/**
 * Client count per stage card, in board order. The cards follow the Client
 * Partner and "only open items" filters but not the stage filter, so the other
 * cards keep their numbers while one is selected.
 */
export function stageCounts(rows: readonly TodayRow[], filters: TodayFilters, today?: string) {
  const counts = new Map<ClientPhase, number>(TODAY_STAGES.map((stage) => [stage, 0]));
  for (const row of rows) {
    if (matchesScope(row, filters, today)) counts.set(row.stage, (counts.get(row.stage) ?? 0) + 1);
  }
  return TODAY_STAGES.map((stage) => ({ stage, count: counts.get(stage) ?? 0 }));
}

/** Clicking the selected stage card clears the stage filter. */
export function toggleStage(current: TodayFilters["stage"], stage: ClientPhase) {
  return current === stage ? "" : stage;
}

export function isFiltered(filters: TodayFilters) {
  return Boolean(filters.stage || filters.clientPartner || filters.openOnly || filters.launch);
}

/** "In stage" cell: "12 days", or null when the view does not have the value yet. */
export function formatDaysInStage(days: number | null) {
  if (days === null || !Number.isFinite(days)) return null;
  return `${days} ${days === 1 ? "day" : "days"}`;
}

export function isLongInStage(days: number | null) {
  return days !== null && days > LONG_IN_STAGE_DAYS;
}

/** "Last update" cell: "Today" or "3d ago". */
export function formatLastUpdate(days: number) {
  return days <= 0 ? "Today" : `${days}d ago`;
}

export function isStaleUpdate(days: number) {
  return days >= STALE_UPDATE_DAYS;
}
