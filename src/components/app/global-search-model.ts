import type { ClientOverviewRow } from "../../features/portfolio/client-overview.ts";
import {
  adTestDisplayStatus,
  adTestTitle,
  type AdTestOverview,
} from "../../features/operations/model/test-slot.ts";
import type { ActiveClientRequirement } from "../../features/operations/model/requirements.ts";
import { stageIndex } from "../../features/operations/model/requirements.ts";
import { formatRangeLabel } from "../../features/media-buying/period-display.ts";

/**
 * Pure matching for the global search (no React, no Supabase), so it can be
 * tested with `node --experimental-strip-types`. Every result group is built
 * from data the viewer could already read (RLS applies to each query).
 */

export const MAX_PER_GROUP = 5;

export type SearchGroupKey = "clients" | "assets" | "adTests" | "reports";

export const SEARCH_GROUPS: ReadonlyArray<{ key: SearchGroupKey; label: string }> = [
  { key: "clients", label: "Clients" },
  { key: "assets", label: "Assets" },
  { key: "adTests", label: "Ad tests" },
  { key: "reports", label: "Reports" },
];

/** Client page tab each result opens (`?section=` on /clients/$clientId). */
export type ClientSection = "requirements" | "ad-tests" | "results";

export type SearchResult = {
  /** Unique across groups (used for option ids and React keys). */
  id: string;
  group: SearchGroupKey;
  /** Client page to open; null for an ad test (it opens on the Ad tests page). */
  clientId: string | null;
  section?: ClientSection | undefined;
  /** Ad test to open on the Ad tests page (`?test=`). */
  testId?: string | undefined;
  title: string;
  /** Shown under the title, already joined. */
  detail: string;
  /** Short trailing label (status, inactive client). */
  badge?: string | undefined;
  /** Name used for the client avatar. */
  avatarName: string;
};

/** Client fields the search needs (a subset of client_overview). */
export type SearchClient = Pick<
  ClientOverviewRow,
  | "client_id"
  | "name"
  | "business"
  | "client_partner"
  | "niche_name"
  | "is_inactive"
  | "status_name"
>;

/** Report fields the search needs (performance_reports). */
export type SearchReport = { id: string; client_id: string; period: string; period_end: string };

/** Ad test fields the search needs (ad_test_overview). */
export type SearchAdTest = Pick<
  AdTestOverview,
  | "test_id"
  | "angle"
  | "hook"
  | "status"
  | "is_archived"
  | "is_running"
  | "open_run_client_id"
  | "open_run_client_name"
  | "open_run_campaign"
  | "open_run_ad_set"
  | "last_finished_client_name"
>;

export function normalize(value: string | null | undefined) {
  return (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function tokenize(term: string) {
  return normalize(term).split(/\s+/).filter(Boolean);
}

function words(text: string) {
  return text.split(/[^a-z0-9]+/).filter(Boolean);
}

type Haystack = {
  /** The item's own text: title and its own fields (not the client name). */
  own: string;
  /** Context such as the client name, CP or niche. */
  context: string;
  /** The title alone, for "starts with" ranking. */
  title: string;
};

/**
 * Lower is better; null when some token matches nothing. A token that starts
 * a word of the item's own text scores best, then a word of the context, then
 * a substring anywhere. With `requireOwn`, at least one token must hit the
 * item's own text, so a bare client name doesn't list all of its assets.
 */
export function scoreMatch(tokens: readonly string[], hay: Haystack, requireOwn: boolean) {
  if (tokens.length === 0) return null;
  const own = normalize(hay.own);
  const context = normalize(hay.context);
  const ownWords = words(own);
  const contextWords = words(context);
  let score = 0;
  let hitOwn = false;
  for (const token of tokens) {
    if (ownWords.some((word) => word.startsWith(token))) {
      hitOwn = true;
    } else if (contextWords.some((word) => word.startsWith(token))) {
      score += 1;
    } else if (own.includes(token)) {
      hitOwn = true;
      score += 2;
    } else if (context.includes(token)) {
      score += 3;
    } else {
      return null;
    }
  }
  if (requireOwn && !hitOwn) return null;
  if (normalize(hay.title).startsWith(tokens.join(" "))) score -= 1;
  return score;
}

export function clientDisplayName(client: Pick<SearchClient, "name" | "business"> | undefined) {
  if (!client) return null;
  return client.business || client.name;
}

type Ranked = { result: SearchResult; score: number; inactive: boolean; order: string };

function top(ranked: Ranked[], compareOrder: (a: string, b: string) => number) {
  return ranked
    .sort(
      (a, b) =>
        a.score - b.score ||
        Number(a.inactive) - Number(b.inactive) ||
        compareOrder(a.order, b.order),
    )
    .slice(0, MAX_PER_GROUP)
    .map((item) => item.result);
}

const alphabetical = (a: string, b: string) => a.localeCompare(b);
/** Newest period first (order holds period_end as YYYY-MM-DD). */
const newestFirst = (a: string, b: string) => b.localeCompare(a);

export function searchClients(clients: readonly SearchClient[], term: string): SearchResult[] {
  const tokens = tokenize(term);
  const ranked: Ranked[] = [];
  for (const client of clients) {
    const title = clientDisplayName(client) ?? "";
    const score = scoreMatch(
      tokens,
      {
        own: `${client.name} ${client.business ?? ""}`,
        context: `${client.client_partner ?? ""} ${client.niche_name ?? ""}`,
        title,
      },
      false,
    );
    if (score === null) continue;
    const detail = [
      client.business ? client.name : null,
      client.client_partner?.trim() || "Unassigned",
      client.niche_name,
    ].filter(Boolean);
    ranked.push({
      result: {
        id: `client:${client.client_id}`,
        group: "clients",
        clientId: client.client_id,
        title,
        detail: detail.join(" · "),
        badge: client.is_inactive ? client.status_name : undefined,
        avatarName: title,
      },
      score,
      inactive: client.is_inactive,
      order: title,
    });
  }
  return top(ranked, alphabetical);
}

/** Requirement fields the search needs (client_requirements + stage_requirements). */
export type SearchRequirement = Pick<
  ActiveClientRequirement,
  "id" | "client_id" | "status" | "applies"
> & {
  stage_requirements: Pick<
    ActiveClientRequirement["stage_requirements"],
    "name" | "stage" | "sort_order"
  >;
};

/**
 * Client requirements (shown as "Assets"): requirement name + client name. Rows
 * that don't apply to the client's close model (0027) are left out.
 */
export function searchAssets(
  rows: readonly SearchRequirement[],
  clientsById: ReadonlyMap<string, SearchClient>,
  term: string,
): SearchResult[] {
  const tokens = tokenize(term);
  if (tokens.length === 0) return [];
  const ranked: Ranked[] = [];
  for (const row of rows) {
    if (!row.applies) continue;
    const client = clientsById.get(row.client_id);
    const clientName = clientDisplayName(client) ?? "Client";
    const { name: label, stage, sort_order: sortOrder } = row.stage_requirements;
    const score = scoreMatch(
      tokens,
      {
        own: `${label} assets requirements ${stage}`,
        context: `${client?.name ?? ""} ${client?.business ?? ""}`,
        title: label,
      },
      true,
    );
    if (score === null) continue;
    ranked.push({
      result: {
        id: `asset:${row.id}`,
        group: "assets",
        clientId: row.client_id,
        section: "requirements",
        title: label,
        detail: `${clientName} · ${stage}`,
        badge: row.status,
        avatarName: clientName,
      },
      score,
      inactive: client?.is_inactive ?? false,
      order: `${clientName} ${stageIndex(stage)} ${String(sortOrder).padStart(6, "0")}`,
    });
  }
  return top(ranked, alphabetical);
}

export { adTestTitle };

/**
 * Ad tests are ideas shared by every client: angle, hook and the open run's
 * campaign and ad set are the test's own text; the client running it (or the
 * last one that did) is context. A result opens the test on the Ad tests page.
 */
export function searchAdTests(
  tests: readonly SearchAdTest[],
  clientsById: ReadonlyMap<string, SearchClient>,
  term: string,
): SearchResult[] {
  const tokens = tokenize(term);
  if (tokens.length === 0) return [];
  const ranked: Ranked[] = [];
  for (const test of tests) {
    const runClient = test.open_run_client_id
      ? clientsById.get(test.open_run_client_id)
      : undefined;
    const clientName =
      clientDisplayName(runClient) ?? test.open_run_client_name ?? test.last_finished_client_name;
    const title = adTestTitle(test);
    const status = adTestDisplayStatus(test);
    const score = scoreMatch(
      tokens,
      {
        own: [
          test.angle,
          test.hook,
          test.open_run_campaign,
          test.open_run_ad_set,
          status,
          "ad tests",
        ]
          .filter(Boolean)
          .join(" "),
        context: `${clientName ?? ""} ${runClient?.name ?? ""}`,
        title,
      },
      true,
    );
    if (score === null) continue;
    const secondary = [test.hook, test.open_run_campaign, test.open_run_ad_set]
      .map((value) => value?.trim())
      .find((value) => value && value !== title);
    ranked.push({
      result: {
        id: `ad-test:${test.test_id}`,
        group: "adTests",
        clientId: null,
        testId: test.test_id,
        title,
        detail: [clientName, secondary].filter(Boolean).join(" · "),
        badge: status,
        avatarName: clientName ?? title,
      },
      score,
      inactive: test.is_archived,
      order: title,
    });
  }
  return top(ranked, alphabetical);
}

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Nov 1 to 23", "October 2026", "Oct 28 to Nov 3" (see formatRangeLabel). */
export function reportLabel(report: Pick<SearchReport, "period" | "period_end">, year?: number) {
  return formatRangeLabel({ from: report.period, to: report.period_end }, year);
}

export function searchReports(
  reports: readonly SearchReport[],
  clientsById: ReadonlyMap<string, SearchClient>,
  term: string,
  currentYear = new Date().getFullYear(),
): SearchResult[] {
  const tokens = tokenize(term);
  if (tokens.length === 0) return [];
  const ranked: Ranked[] = [];
  for (const report of reports) {
    const client = clientsById.get(report.client_id);
    const clientName = clientDisplayName(client) ?? "Client";
    const label = reportLabel(report, currentYear);
    const fromMonth = MONTHS_LONG[Number(report.period.slice(5, 7)) - 1] ?? "";
    const toMonth = MONTHS_LONG[Number(report.period_end.slice(5, 7)) - 1] ?? "";
    const score = scoreMatch(
      tokens,
      {
        own: `${label} ${fromMonth} ${toMonth} ${report.period_end.slice(0, 4)} reports`,
        context: `${client?.name ?? ""} ${client?.business ?? ""}`,
        title: label,
      },
      true,
    );
    if (score === null) continue;
    ranked.push({
      result: {
        id: `report:${report.id}`,
        group: "reports",
        clientId: report.client_id,
        section: "results",
        title: label,
        detail: clientName,
        avatarName: clientName,
      },
      score,
      inactive: client?.is_inactive ?? false,
      order: report.period_end,
    });
  }
  return top(ranked, newestFirst);
}
