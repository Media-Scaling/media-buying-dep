/**
 * Meta Marketing API client, read only. Runtime-neutral: no Deno or npm imports and `fetch`
 * is injected, so it runs in the Edge Function, in scripts/meta-check.mjs and in the Node
 * test (meta.test.ts).
 *
 * Rules: GET requests only. The token travels in the Authorization header and never appears
 * in a URL, a log or an error message. A number Meta does not send is null, never 0.
 */

/** The only place that names the Graph API version. */
export const GRAPH_VERSION = "v27.0";
const GRAPH_HOST = "graph.facebook.com";
const GRAPH_ROOT = `https://${GRAPH_HOST}/${GRAPH_VERSION}`;

const REQUEST_TIMEOUT_MS = 30_000;
/** Waits before the 1st and 2nd retry of a transient failure. */
const RETRY_WAITS_MS = [1_000, 4_000];
const PAGE_SIZE = 200;
const MAX_PAGES = 200;

const INSIGHT_FIELDS = [
  "campaign_id",
  "campaign_name",
  "spend",
  "impressions",
  "clicks",
  "inline_link_clicks",
  "actions",
  "action_values",
  "date_start",
  "date_stop",
].join(",");

/**
 * Meta leaves archived and deleted campaigns out of level=campaign unless they are asked
 * for. Without this filter, archiving a campaign would erase its past spend from the Hub.
 */
const CAMPAIGN_STATUSES = ["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "IN_PROCESS", "WITH_ISSUES"];

export type MetaErrorKind =
  "invalid_input" | "token" | "permission" | "rate_limit" | "transient" | "other";

export type MetaError = {
  kind: MetaErrorKind;
  /** Plain English, safe to store and show. Never contains the token. */
  message: string;
  /** Meta's error code, when it sent one. */
  code: number | null;
  /** True when every other account would fail the same way, so the caller should stop. */
  affectsAllAccounts: boolean;
};

export type MetaResult<T> = { ok: true; data: T } | { ok: false; error: MetaError };

export type MetaAccount = {
  /** act_123 */
  id: string;
  name: string | null;
  currency: string | null;
  timezone_name: string | null;
  /** Meta's numeric code. See accountStatusLabel. */
  account_status: number | null;
};

/** Values by Meta action type, e.g. { lead: 3, landing_page_view: 40 }. */
export type ActionMap = Record<string, number>;

/** One campaign on one day (a day in the ad account's time zone). */
export type DailyInsight = {
  day: string;
  campaign_id: string;
  campaign_name: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  link_clicks: number | null;
  landing_page_views: number | null;
  actions: ActionMap | null;
  action_values: ActionMap | null;
};

export type FetchLike = (
  url: string,
  init: {
    method: "GET";
    headers: Record<string, string>;
    redirect: "error";
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type MetaClient = {
  getAccount(accountId: string): Promise<MetaResult<MetaAccount>>;
  /**
   * Every ad account that clients shared with the Business Manager. All pages or an error. An
   * admin system user can read them without being assigned to each one.
   */
  listAccounts(businessId: string): Promise<MetaResult<MetaAccount[]>>;
  /** Daily rows per campaign, both dates (YYYY-MM-DD) included. All pages or an error. */
  getDailyInsights(
    accountId: string,
    since: string,
    until: string,
  ): Promise<MetaResult<DailyInsight[]>>;
};

type Json = Record<string, unknown>;

function failure(
  kind: MetaErrorKind,
  message: string,
  code: number | null = null,
  affectsAllAccounts = false,
): { ok: false; error: MetaError } {
  return { ok: false, error: { kind, message, code, affectsAllAccounts } };
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** Meta sends most numbers as strings. Missing or unreadable means null, never 0. */
function numberOrNull(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** `123` and `act_123` both become `act_123`. Anything else is refused. */
export function normalizeAccountId(value: string): MetaResult<string> {
  const match = /^(?:act_)?(\d{1,20})$/.exec(value.trim());
  if (!match) {
    return failure(
      "invalid_input",
      "The ad account ID is not valid. Use only the number, like 123456789, or act_123456789.",
    );
  }
  return { ok: true, data: `act_${match[1]}` };
}

/** True only for a real calendar day written as YYYY-MM-DD. */
export function isRealDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const ACCOUNT_STATUS: Record<number, string> = {
  1: "Active",
  2: "Disabled",
  3: "Unsettled",
  7: "Pending risk review",
  8: "Pending settlement",
  9: "In grace period",
  100: "Pending closure",
  101: "Closed",
};

export function accountStatusLabel(status: number | null): string {
  if (status === null) return "Not reported";
  return ACCOUNT_STATUS[status] ?? `Unknown (${status})`;
}

function isRateLimit(code: number | null, httpStatus: number) {
  if (httpStatus === 429) return true;
  if (code === null) return false;
  return [4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80099);
}

function mapError(body: unknown, httpStatus: number, redact: (text: string) => string) {
  const raw = isObject(body) && isObject(body["error"]) ? body["error"] : {};
  const code = numberOrNull(raw["code"]);
  const subcode = numberOrNull(raw["error_subcode"]);

  if (isRateLimit(code, httpStatus)) {
    return failure(
      "rate_limit",
      "Meta's request limit was reached. Wait for the next sync; do not retry now.",
      code,
      // 4 = the app, 17 = the token's user: both are shared by every account.
      code === 4 || code === 17 || code === null,
    );
  }
  if (code === 190 || code === 102) {
    return failure(
      "token",
      "The Meta access token is invalid or expired. Create a new one and update META_ACCESS_TOKEN.",
      code,
      true,
    );
  }
  // 100/33: the object does not exist or this token cannot see it.
  if (
    code === 3 ||
    code === 10 ||
    (code !== null && code >= 200 && code <= 299) ||
    (code === 100 && subcode === 33)
  ) {
    return failure(
      "permission",
      "No access to this ad account. Check the ID, and that the account is shared with the " +
        "Business Manager and assigned to the system user with ads_read.",
      code,
    );
  }
  if (httpStatus >= 500 || raw["is_transient"] === true || code === 1 || code === 2) {
    return failure(
      "transient",
      "Meta is not responding correctly right now. The next sync tries again.",
      code,
    );
  }
  const said = textOrNull(raw["message"]);
  return failure(
    "other",
    `Meta refused the request (HTTP ${httpStatus}${code === null ? "" : `, code ${code}`})` +
      (said ? `: ${redact(said).slice(0, 300)}` : "."),
    code,
  );
}

/** A paging link we may follow, without any token in it. Null when it leaves Meta's API. */
export function safeNextUrl(next: string): string | null {
  let url: URL;
  try {
    url = new URL(next);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.host !== GRAPH_HOST || url.username || url.password) {
    return null;
  }
  url.searchParams.delete("access_token");
  url.hash = "";
  return url.toString();
}

/** Null when Meta sent no list at all, so "nothing reported" stays different from 0. */
function actionMap(value: unknown): ActionMap | null {
  if (!Array.isArray(value)) return null;
  const map: ActionMap = {};
  for (const item of value) {
    if (!isObject(item)) continue;
    const type = textOrNull(item["action_type"]);
    const amount = numberOrNull(item["value"]);
    if (type !== null && amount !== null) map[type] = amount;
  }
  return Object.keys(map).length ? map : null;
}

function toInsight(row: unknown, since: string, until: string): DailyInsight | null {
  if (!isObject(row)) return null;
  const day = row["date_start"];
  const campaignId = textOrNull(row["campaign_id"]);
  if (!isRealDay(day) || row["date_stop"] !== day || campaignId === null) return null;
  if (day < since || day > until) return null;
  const actions = actionMap(row["actions"]);
  return {
    day,
    campaign_id: campaignId,
    campaign_name: textOrNull(row["campaign_name"]),
    spend: numberOrNull(row["spend"]),
    impressions: numberOrNull(row["impressions"]),
    clicks: numberOrNull(row["clicks"]),
    link_clicks: numberOrNull(row["inline_link_clicks"]),
    landing_page_views: actions?.["landing_page_view"] ?? null,
    actions,
    action_values: actionMap(row["action_values"]),
  };
}

const ACCOUNT_FIELDS = "name,currency,timezone_name,account_status";

const toAccount = (id: string, row: Json): MetaAccount => ({
  id,
  name: textOrNull(row["name"]),
  currency: textOrNull(row["currency"]),
  timezone_name: textOrNull(row["timezone_name"]),
  account_status: numberOrNull(row["account_status"]),
});

export function createMetaClient(options: {
  token: string;
  fetch: FetchLike;
  /** Injected by the tests so retries do not wait. */
  sleep?: (ms: number) => Promise<void>;
}): MetaClient {
  const token = options.token.trim();
  const sleep = options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const redact = (text: string) =>
    (token ? text.split(token).join("[token]") : text).replace(
      /access_token=[^&\s"']+/gi,
      "access_token=[token]",
    );

  async function getOnce(url: string): Promise<MetaResult<Json>> {
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await options.fetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // The original error is dropped on purpose: it may quote the request headers.
      return failure("transient", "Could not reach Meta. The next sync tries again.");
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Not JSON: handled below by the status and shape checks.
    }
    if (!response.ok || (isObject(body) && body["error"] !== undefined)) {
      return mapError(body, response.status, redact);
    }
    if (!isObject(body)) return failure("other", "Meta sent an answer the Hub cannot read.");
    return { ok: true, data: body };
  }

  async function get(url: string): Promise<MetaResult<Json>> {
    let result = await getOnce(url);
    for (const wait of RETRY_WAITS_MS) {
      if (result.ok || result.error.kind !== "transient") break;
      await sleep(wait);
      result = await getOnce(url);
    }
    return result;
  }

  /** Every item of a list, following Meta's paging. A failed page fails the whole read. */
  async function getAllPages(firstUrl: string): Promise<MetaResult<unknown[]>> {
    const items: unknown[] = [];
    const visited = new Set<string>();
    let url: string | null = firstUrl;
    while (url !== null) {
      if (visited.has(url) || visited.size >= MAX_PAGES) {
        return failure("other", "Meta's list of results did not end. Nothing was saved.");
      }
      visited.add(url);
      const page: MetaResult<Json> = await get(url);
      if (!page.ok) return page;
      const data = page.data["data"];
      if (!Array.isArray(data)) {
        return failure("other", "Meta sent an answer the Hub cannot read.");
      }
      items.push(...data);
      const paging = page.data["paging"];
      const next = isObject(paging) ? paging["next"] : undefined;
      if (next === undefined || next === null) {
        url = null;
      } else {
        url = typeof next === "string" ? safeNextUrl(next) : null;
        if (url === null) {
          return failure("other", "Meta sent a next-page link outside its API. Not followed.");
        }
      }
    }
    return { ok: true, data: items };
  }

  return {
    async getAccount(accountId) {
      const id = normalizeAccountId(accountId);
      if (!id.ok) return id;
      const result = await get(`${GRAPH_ROOT}/${id.data}?fields=${ACCOUNT_FIELDS}`);
      if (!result.ok) return result;
      return { ok: true, data: toAccount(id.data, result.data) };
    },

    async listAccounts(businessId) {
      if (!/^\d{1,20}$/.test(businessId)) {
        return failure("invalid_input", "The Business Manager ID is not stored or not valid.");
      }
      const query = new URLSearchParams({ fields: ACCOUNT_FIELDS, limit: String(PAGE_SIZE) });
      const items = await getAllPages(`${GRAPH_ROOT}/${businessId}/client_ad_accounts?${query}`);
      if (!items.ok) return items;
      const accounts = new Map<string, MetaAccount>();
      for (const item of items.data) {
        const id = isObject(item) ? normalizeAccountId(textOrNull(item["id"]) ?? "") : null;
        if (!isObject(item) || !id?.ok) {
          return failure("other", "Meta sent an ad account the Hub cannot read.");
        }
        accounts.set(id.data, toAccount(id.data, item));
      }
      return { ok: true, data: [...accounts.values()] };
    },

    async getDailyInsights(accountId, since, until) {
      const id = normalizeAccountId(accountId);
      if (!id.ok) return id;
      if (!isRealDay(since) || !isRealDay(until) || since > until) {
        return failure("invalid_input", "The period is not valid. Use YYYY-MM-DD, start first.");
      }
      const query = new URLSearchParams({
        level: "campaign",
        time_increment: "1",
        use_unified_attribution_setting: "true",
        fields: INSIGHT_FIELDS,
        time_range: JSON.stringify({ since, until }),
        filtering: JSON.stringify([
          { field: "campaign.effective_status", operator: "IN", value: CAMPAIGN_STATUSES },
        ]),
        limit: String(PAGE_SIZE),
      });

      const items = await getAllPages(`${GRAPH_ROOT}/${id.data}/insights?${query}`);
      if (!items.ok) return items;
      // Keyed by campaign and day: a row repeated across pages counts once.
      const rows = new Map<string, DailyInsight>();
      for (const item of items.data) {
        const insight = toInsight(item, since, until);
        if (!insight) return failure("other", "Meta sent a result row the Hub cannot read.");
        rows.set(`${insight.campaign_id}|${insight.day}`, insight);
      }
      return { ok: true, data: [...rows.values()] };
    },
  };
}
