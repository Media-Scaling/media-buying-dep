import type { ClientOverviewRow } from "../../features/portfolio/client-overview.ts";
import type { AdTestWithClient } from "../../features/operations/model/test-slot.ts";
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
export type ClientSection = "assets" | "ad-tests" | "performance";

export type SearchResult = {
  /** Unique across groups (used for option ids and React keys). */
  id: string;
  group: SearchGroupKey;
  clientId: string;
  section?: ClientSection | undefined;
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

export type SearchAdTest = Pick<
  AdTestWithClient,
  "id" | "client_id" | "client_name" | "hook" | "angle" | "campaign" | "ad_set" | "status"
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
export type SearchRequirement = Pick<ActiveClientRequirement, "id" | "client_id" | "status"> & {
  stage_requirements: Pick<
    ActiveClientRequirement["stage_requirements"],
    "name" | "stage" | "sort_order"
  >;
};

/** Client requirements (shown as "Assets"): requirement name + client name. */
export function searchAssets(
  rows: readonly SearchRequirement[],
  clientsById: ReadonlyMap<string, SearchClient>,
  term: string,
): SearchResult[] {
  const tokens = tokenize(term);
  if (tokens.length === 0) return [];
  const ranked: Ranked[] = [];
  for (const row of rows) {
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
        section: "assets",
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

export function adTestTitle(test: Pick<SearchAdTest, "hook" | "angle" | "campaign" | "ad_set">) {
  return (
    test.hook?.trim() ||
    test.angle?.trim() ||
    test.campaign?.trim() ||
    test.ad_set?.trim() ||
    "Untitled ad test"
  );
}

export function searchAdTests(
  tests: readonly SearchAdTest[],
  clientsById: ReadonlyMap<string, SearchClient>,
  term: string,
): SearchResult[] {
  const tokens = tokenize(term);
  if (tokens.length === 0) return [];
  const ranked: Ranked[] = [];
  for (const test of tests) {
    const client = clientsById.get(test.client_id);
    const clientName = clientDisplayName(client) ?? test.client_name;
    const title = adTestTitle(test);
    const score = scoreMatch(
      tokens,
      {
        own: [test.hook, test.angle, test.campaign, test.ad_set, test.status, "ad tests"]
          .filter(Boolean)
          .join(" "),
        context: `${client?.name ?? test.client_name} ${client?.business ?? ""}`,
        title,
      },
      true,
    );
    if (score === null) continue;
    const secondary = [test.angle, test.campaign, test.ad_set]
      .map((value) => value?.trim())
      .find((value) => value && value !== title);
    ranked.push({
      result: {
        id: `ad-test:${test.id}`,
        group: "adTests",
        clientId: test.client_id,
        section: "ad-tests",
        title,
        detail: [clientName, secondary].filter(Boolean).join(" · "),
        badge: test.status,
        avatarName: clientName,
      },
      score,
      inactive: client?.is_inactive ?? false,
      order: `${clientName} ${title}`,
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
        section: "performance",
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
