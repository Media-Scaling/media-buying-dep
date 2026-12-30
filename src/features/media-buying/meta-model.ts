import { formatUsDateRange } from "../../lib/us-format.ts";
import { addDays } from "../../lib/compare-periods.ts";
import { eachDay, REPORT_METRIC_FIELDS, type ReportMetricKey } from "./report-form.ts";

/**
 * Meta numbers next to the typed reports (docs/DATA_MODEL.md section 20). The
 * database decides which source each client and day uses; this file only words
 * and labels that decision. Pure, so tests run in Node.
 */

export type MetaState = "not_connected" | "never_synced" | "connected" | "error" | "wrong_currency";

/** Columns of client_meta_status every screen reads (one row per client). */
export type MetaStatusSummary = {
  client_id: string;
  ad_account_id: string | null;
  state: MetaState;
  currency: string | null;
  last_success_at: string | null;
};

/** The whole client_meta_status row (client page). */
export type ClientMetaStatus = MetaStatusSummary & {
  last_error: string | null;
  account_name: string | null;
  timezone_name: string | null;
  lead_action_type: string | null;
  purchase_action_type: string | null;
  available_action_types: string[];
  /** Report fields Meta gives for this client. A field it never sent is not here. */
  meta_fields: string[];
};

export type DaySource = "meta" | "manual" | "none";
/** One day of performance_day_sources. day_closed is false while the day is still partial. */
export type DaySourceRow = { day: string; source: DaySource; day_closed: boolean | null };

type Raw = Record<string, unknown>;

const STATES: readonly MetaState[] = [
  "not_connected",
  "never_synced",
  "connected",
  "error",
  "wrong_currency",
];

function text(value: unknown) {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function textList(value: unknown) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

export function toMetaStatusSummary(row: Raw): MetaStatusSummary {
  return {
    client_id: String(row["client_id"]),
    ad_account_id: text(row["ad_account_id"]),
    state: STATES.find((state) => state === row["state"]) ?? "not_connected",
    currency: text(row["currency"]),
    last_success_at: text(row["last_success_at"]),
  };
}

export function toClientMetaStatus(row: Raw): ClientMetaStatus {
  return {
    ...toMetaStatusSummary(row),
    last_error: text(row["last_error"]),
    account_name: text(row["account_name"]),
    timezone_name: text(row["timezone_name"]),
    lead_action_type: text(row["lead_action_type"]),
    purchase_action_type: text(row["purchase_action_type"]),
    available_action_types: textList(row["available_action_types"]),
    meta_fields: textList(row["meta_fields"]),
  };
}

export function toDaySourceRow(row: Raw): DaySourceRow {
  const source = row["source"];
  return {
    day: String(row["day"]).slice(0, 10),
    source: source === "meta" || source === "manual" ? source : "none",
    day_closed: typeof row["day_closed"] === "boolean" ? row["day_closed"] : null,
  };
}

/**
 * The object is not in the database (or not in the API's schema cache) yet:
 * the screens work without Meta instead of showing an error.
 */
export function isMissingObjectError(error: { code?: string | null } | null | undefined) {
  return ["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code ?? "");
}

/**
 * Whether days already imported for this client can count. A failed last sync
 * does not remove them; a currency that is not USD, or not known, does.
 */
export function canUseMeta(status: Pick<MetaStatusSummary, "state" | "currency">) {
  return (status.state === "connected" || status.state === "error") && status.currency === "USD";
}

// --- Source label ---

export type PeriodSource = "meta" | "manual" | "mixed" | "none";

export const SOURCE_LABEL: Record<PeriodSource, string> = {
  meta: "Meta",
  manual: "Manual",
  mixed: "Meta + manual",
  none: "No data",
};

/**
 * Where a period's numbers come from. `metaDays` and `coveredDays` count the
 * same thing (days, or client days across clients). A typed report next to
 * Meta days still gives booked calls and sales, so it makes the period mixed.
 */
export function periodSource(input: {
  metaDays: number;
  coveredDays: number;
  reportCount: number;
}): PeriodSource {
  const { metaDays, coveredDays, reportCount } = input;
  if (metaDays > 0) return coveredDays > metaDays || reportCount > 0 ? "mixed" : "meta";
  return coveredDays > 0 || reportCount > 0 ? "manual" : "none";
}

/** "Updated 20 min ago"; null without a valid time. */
export function updatedAgoText(iso: string | null | undefined, now: Date = new Date()) {
  const time = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(time)) return null;
  const minutes = Math.floor((now.getTime() - time) / 60_000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `Updated ${days} ${days === 1 ? "day" : "days"} ago`;
}

/** Imported days and last update of one client in a period. */
export type ClientMetaPeriod = { metaDays: number; lastSuccessAt: string | null };

function accountKey(id: string | null) {
  return (id ?? "").trim().toLowerCase().replace(/^act_/, "");
}

/** Meta days per client, counting only each client's current, usable ad account. */
export function metaDaysByClient(
  statuses: readonly MetaStatusSummary[],
  importedDays: ReadonlyArray<{ client_id: string; ad_account_id: string }>,
) {
  const usable = new Map(
    statuses.filter(canUseMeta).map((status) => [status.client_id, status] as const),
  );
  const out = new Map<string, ClientMetaPeriod>();
  for (const { client_id, ad_account_id } of importedDays) {
    const status = usable.get(client_id);
    if (!status || accountKey(status.ad_account_id) !== accountKey(ad_account_id)) continue;
    const entry = out.get(client_id);
    if (entry) entry.metaDays += 1;
    else out.set(client_id, { metaDays: 1, lastSuccessAt: status.last_success_at });
  }
  return out;
}

/**
 * Totals across clients. The update time is the oldest one, so the label never
 * says the numbers are fresher than they are.
 */
export function sumMetaPeriods(periods: Iterable<ClientMetaPeriod>): ClientMetaPeriod {
  let metaDays = 0;
  let oldest: string | null = null;
  for (const period of periods) {
    metaDays += period.metaDays;
    const at = period.lastSuccessAt;
    if (at && (oldest === null || Date.parse(at) < Date.parse(oldest))) oldest = at;
  }
  return { metaDays, lastSuccessAt: oldest };
}

// --- Report entry form ---

/** Meta sends these for every imported day; the others only when meta_fields lists them. */
const ALWAYS_FROM_META: readonly ReportMetricKey[] = ["spend", "impressions", "clicks"];

export const NOT_SENT_HINT = "Meta doesn't send this for this account yet.";

export type ReportEntryPlan = {
  /** Fields Meta gives for the whole period: read-only and never saved from the form. */
  locked: ReadonlySet<ReportMetricKey>;
  /** Fields expected from Meta that the account never sent: typed, with NOT_SENT_HINT. */
  notSent: ReadonlySet<ReportMetricKey>;
  notice: { title: string; detail: string | null } | null;
};

const OPEN_ENTRY: ReportEntryPlan = { locked: new Set(), notSent: new Set(), notice: null };

/** ["2026-03-01", "2026-03-02", "2026-03-05"] -> "Mar 1–2, Mar 5". */
export function formatDayGroups(days: readonly string[]) {
  const groups: Array<{ from: string; to: string }> = [];
  for (const day of [...days].sort()) {
    const last = groups.at(-1);
    if (last && addDays(last.to, 1) === day) last.to = day;
    else groups.push({ from: day, to: day });
  }
  return groups
    .map((group) => formatUsDateRange(group.from, group.to, { withYear: false }))
    .join(", ");
}

/**
 * What the entry form lets the user type for a period. Without a status or day
 * sources (not loaded, not available) everything stays editable, as before Meta.
 */
export function reportEntryPlan(input: {
  periodStart: string | null;
  periodEnd: string | null;
  status: Pick<
    ClientMetaStatus,
    "state" | "currency" | "purchase_action_type" | "meta_fields"
  > | null;
  days: readonly DaySourceRow[] | null;
}): ReportEntryPlan {
  const { periodStart, periodEnd, status, days } = input;
  if (!periodStart || !periodEnd || periodEnd < periodStart) return OPEN_ENTRY;
  if (!status || !days || !canUseMeta(status)) return OPEN_ENTRY;

  const period = eachDay(periodStart, periodEnd);
  const byDay = new Map(days.map((row) => [row.day, row]));
  const imported = period.filter((day) => byDay.get(day)?.source === "meta");
  const partial = imported.filter((day) => byDay.get(day)?.day_closed === false);
  const partialText =
    partial.length > 0
      ? `${formatDayGroups(partial)} ${partial.length === 1 ? "is" : "are"} still partial.`
      : null;

  if (imported.length === 0) {
    return {
      ...OPEN_ENTRY,
      notice: { title: "Meta didn't import this period. Enter it manually.", detail: null },
    };
  }
  if (imported.length === period.length) {
    // Without a purchase event, sales and revenue are typed by choice, not missing.
    const expected: ReportMetricKey[] = ["page_views", "leads"];
    if (status.purchase_action_type !== null) expected.push("sales", "revenue");
    const locked = new Set<ReportMetricKey>([
      ...ALWAYS_FROM_META,
      ...expected.filter((key) => status.meta_fields.includes(key)),
    ]);
    const typed = REPORT_METRIC_FIELDS.filter((field) => !locked.has(field.key)).map((field) =>
      field.label.toLowerCase(),
    );
    return {
      locked,
      notSent: new Set(expected.filter((key) => !locked.has(key))),
      notice: {
        title: "Meta imported this period.",
        detail: [`Enter only ${new Intl.ListFormat("en-GB").format(typed)}.`, partialText]
          .filter(Boolean)
          .join(" "),
      },
    };
  }
  return {
    ...OPEN_ENTRY,
    notice: {
      title: `Meta imported ${formatDayGroups(imported)}. Meta wins on ${imported.length === 1 ? "that day" : "those days"}.`,
      detail: [
        "Enter the totals of the whole period: only what Meta did not import is added.",
        partialText,
      ]
        .filter(Boolean)
        .join(" "),
    },
  };
}

// --- Connection block ---

export const META_STATE_DISPLAY: Record<
  MetaState,
  { label: string; tone: "green" | "grey" | "red" }
> = {
  not_connected: { label: "Not connected", tone: "grey" },
  never_synced: { label: "Not synced yet", tone: "grey" },
  connected: { label: "Connected", tone: "green" },
  error: { label: "Error", tone: "red" },
  wrong_currency: { label: "Wrong currency", tone: "red" },
};

/** Why the account's numbers are not (all) used, or null. */
export function metaProblemText(status: ClientMetaStatus) {
  if (status.state === "wrong_currency") {
    return `${status.currency ? `This account is in ${status.currency}. ` : ""}Only accounts in USD are used, so its numbers don't count.`;
  }
  if (status.state === "error") return status.last_error ?? "The last sync failed.";
  return null;
}

/** Events to choose from; the saved one stays listed even if Meta stopped sending it. */
export function metaEventOptions(available: readonly string[], current: string | null) {
  return [...new Set(current ? [...available, current] : available)].sort();
}

export type SyncAllOutcome = {
  updated: number;
  failed: Array<{ client_id: string; error: string }>;
};

/** What a sync of every client did, or null when the response has another shape. */
export function metaSyncAllOutcome(response: unknown): SyncAllOutcome | null {
  const clients = (response as { clients?: unknown } | null)?.clients;
  if (!Array.isArray(clients)) return null;
  const failed: SyncAllOutcome["failed"] = [];
  for (const client of clients as Raw[]) {
    if (client["ok"] === true) continue;
    failed.push({
      client_id: String(client["client_id"]),
      error: text(client["error"]) ?? "The sync failed.",
    });
  }
  return { updated: clients.length - failed.length, failed };
}

/** The toast after "Sync all from Meta": counts, then one line per reason with its clients. */
export function syncAllMessage(outcome: SyncAllOutcome, nameOf: (clientId: string) => string) {
  const { updated, failed } = outcome;
  if (updated === 0 && failed.length === 0) {
    return { title: "No client has an Ad account ID to sync.", detail: null };
  }
  const title = `${updated} ${updated === 1 ? "client" : "clients"} updated`;
  if (failed.length === 0) return { title, detail: null };
  const byReason = new Map<string, string[]>();
  for (const { client_id, error } of failed) {
    byReason.set(error, [...(byReason.get(error) ?? []), nameOf(client_id)]);
  }
  return {
    title: `${title}, ${failed.length} failed`,
    detail: [...byReason].map(([error, names]) => `${names.join(", ")}: ${error}`).join("\n"),
  };
}

/** An ad account the Meta token can read. client_id = the client that already uses it. */
export type MetaAccountOption = {
  ad_account_id: string;
  name: string | null;
  currency: string | null;
  client_id: string | null;
};

/** The account list of meta-sync, by name; null when the response is not a list. */
export function toMetaAccountOptions(response: unknown): MetaAccountOption[] | null {
  if (!Array.isArray(response)) return null;
  return (response as Raw[])
    .flatMap((row) => {
      const id = text(row["ad_account_id"]);
      return id
        ? [
            {
              ad_account_id: id,
              name: text(row["name"]),
              currency: text(row["currency"]),
              client_id: text(row["client_id"]),
            },
          ]
        : [];
    })
    .sort((a, b) => (a.name ?? a.ad_account_id).localeCompare(b.name ?? b.ad_account_id));
}

/** "Name · USD · used by Company" for one account in the picker. */
export function metaAccountLabel(
  account: MetaAccountOption,
  clientId: string,
  nameOf: (clientId: string) => string,
) {
  return [
    account.name ?? account.ad_account_id,
    account.currency,
    account.client_id && account.client_id !== clientId
      ? `used by ${nameOf(account.client_id)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What a sync of one client did, from the meta-sync response. */
export function metaSyncOutcome(
  response: unknown,
  clientId: string,
): { ok: true } | { ok: false; error: string } {
  const clients = (response as { clients?: unknown } | null)?.clients;
  const result = Array.isArray(clients)
    ? (clients as Array<{ client_id?: string; ok?: boolean; error?: string }>).find(
        (client) => client?.client_id === clientId,
      )
    : undefined;
  if (!result) {
    return { ok: false, error: "This client was not synced. Check its status and Ad account ID." };
  }
  if (result.ok === true) return { ok: true };
  return { ok: false, error: result.error ?? "The sync failed." };
}
