/**
 * Unit tests of the Meta client and the sync logic, with a fake fetch and a fake store.
 * No network, no token, no database. Run: npm run test:meta
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  accountStatusLabel,
  createMetaClient,
  GRAPH_VERSION,
  normalizeAccountId,
  safeNextUrl,
  type DailyInsight,
  type FetchLike,
  type MetaClient,
  type MetaResult,
} from "./meta.ts";
import {
  accountOptions,
  authorize,
  corsHeaders,
  PARALLEL_ACCOUNTS,
  parseSyncRequest,
  syncAll,
  syncWindow,
  type Connection,
  type ConnectionUpdate,
  type SyncClient,
  type SyncStore,
  type SyncWindow,
} from "./sync.ts";

const TOKEN = "FAKE-TOKEN-FOR-TESTS";
const API = `https://graph.facebook.com/${GRAPH_VERSION}`;

type Reply = { status?: number; body?: unknown; throws?: string };

/** Answers the replies in order (the last one repeats) and records every request. */
function fake(...replies: Reply[]) {
  const requests: { url: string; method: string; authorization: string | undefined }[] = [];
  const waits: number[] = [];
  const fetch: FetchLike = async (url, init) => {
    const reply = replies[Math.min(requests.length, replies.length - 1)]!;
    requests.push({ url, method: init.method, authorization: init.headers["Authorization"] });
    if (reply.throws) throw new Error(reply.throws);
    const status = reply.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => reply.body };
  };
  const meta = createMetaClient({
    token: TOKEN,
    fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  return { meta, requests, waits };
}

function errorOf<T>(result: MetaResult<T>) {
  assert.equal(result.ok, false);
  if (result.ok) throw new Error("unreachable");
  return result.error;
}

function dataOf<T>(result: MetaResult<T>) {
  if (!result.ok) assert.fail(result.error.message);
  return result.data;
}

const row = (day: string, campaign: string, extra: Record<string, unknown> = {}) => ({
  campaign_id: campaign,
  campaign_name: `Campaign ${campaign}`,
  date_start: day,
  date_stop: day,
  ...extra,
});

const metaError = (code: number, extra: Record<string, unknown> = {}) => ({
  error: { message: `Bad token ${TOKEN} access_token=abc123`, code, ...extra },
});

test("account id: 123 and act_123 are accepted, anything else is refused", () => {
  assert.deepEqual(normalizeAccountId("123"), { ok: true, data: "act_123" });
  assert.deepEqual(normalizeAccountId(" act_123 "), { ok: true, data: "act_123" });
  for (const bad of ["", "act_", "act_12a", "12 3", "../me", "123?x=1", "act_act_1", "١٢٣"]) {
    assert.match(errorOf(normalizeAccountId(bad)).message, /ad account ID is not valid/);
  }
});

test("a bad account id never reaches the network", async () => {
  const { meta, requests } = fake({ body: {} });
  assert.equal(errorOf(await meta.getAccount("me")).kind, "invalid_input");
  assert.equal(
    errorOf(await meta.getDailyInsights("me", "2026-12-01", "2026-12-02")).kind,
    "invalid_input",
  );
  assert.equal(
    errorOf(await meta.getDailyInsights("1", "2026-12-03", "2026-12-02")).kind,
    "invalid_input",
  );
  assert.equal(requests.length, 0);
});

test("getAccount reads the account, and missing fields stay null", async () => {
  const { meta, requests } = fake({ body: { name: "ZZ Ads", currency: "USD", account_status: 1 } });
  assert.deepEqual(dataOf(await meta.getAccount("123")), {
    id: "act_123",
    name: "ZZ Ads",
    currency: "USD",
    timezone_name: null,
    account_status: 1,
  });
  assert.equal(
    requests[0]!.url,
    `${API}/act_123?fields=name,currency,timezone_name,account_status`,
  );
  assert.equal(accountStatusLabel(1), "Active");
  assert.equal(accountStatusLabel(null), "Not reported");
  assert.equal(accountStatusLabel(42), "Unknown (42)");
});

test("insights request: campaign level, daily, unified attribution, every campaign status", async () => {
  const { meta, requests } = fake({ body: { data: [] } });
  assert.deepEqual(dataOf(await meta.getDailyInsights("123", "2026-12-01", "2026-12-28")), []);
  const url = new URL(requests[0]!.url);
  assert.equal(url.pathname, `/${GRAPH_VERSION}/act_123/insights`);
  assert.equal(url.searchParams.get("level"), "campaign");
  assert.equal(url.searchParams.get("time_increment"), "1");
  assert.equal(url.searchParams.get("use_unified_attribution_setting"), "true");
  assert.deepEqual(JSON.parse(url.searchParams.get("time_range")!), {
    since: "2026-12-01",
    until: "2026-12-28",
  });
  const [filter] = JSON.parse(url.searchParams.get("filtering")!);
  assert.equal(filter.field, "campaign.effective_status");
  assert.ok(filter.value.includes("ARCHIVED") && filter.value.includes("DELETED"));
});

test("null and 0 stay different", async () => {
  const { meta } = fake({
    body: {
      data: [
        row("2026-12-01", "1", {
          spend: "12.34",
          impressions: "0",
          inline_link_clicks: "7",
          actions: [
            { action_type: "landing_page_view", value: "5" },
            { action_type: "lead", value: "0" },
          ],
          action_values: [{ action_type: "purchase", value: "99.5" }],
        }),
        row("2026-12-01", "2", { spend: "", clicks: "abc", actions: [] }),
      ],
    },
  });
  const [full, empty] = dataOf(await meta.getDailyInsights("1", "2026-12-01", "2026-12-01"));
  assert.deepEqual(full, {
    day: "2026-12-01",
    campaign_id: "1",
    campaign_name: "Campaign 1",
    spend: 12.34,
    impressions: 0,
    clicks: null,
    link_clicks: 7,
    landing_page_views: 5,
    actions: { landing_page_view: 5, lead: 0 },
    action_values: { purchase: 99.5 },
  });
  assert.deepEqual(empty, {
    day: "2026-12-01",
    campaign_id: "2",
    campaign_name: "Campaign 2",
    spend: null,
    impressions: null,
    clicks: null,
    link_clicks: null,
    landing_page_views: null,
    actions: null,
    action_values: null,
  });
});

test("paging: every page is read, tokens are stripped, a repeated row counts once", async () => {
  const { meta, requests } = fake(
    {
      body: {
        data: [row("2026-12-01", "1", { spend: "1" })],
        paging: { next: `${API}/act_1/insights?after=B&access_token=${TOKEN}` },
      },
    },
    {
      body: {
        data: [row("2026-12-01", "1", { spend: "1" }), row("2026-12-02", "1", { spend: "2" })],
      },
    },
  );
  const rows = dataOf(await meta.getDailyInsights("1", "2026-12-01", "2026-12-02"));
  assert.deepEqual(
    rows.map((r) => [r.day, r.spend]),
    [
      ["2026-12-01", 1],
      ["2026-12-02", 2],
    ],
  );
  assert.equal(requests[1]!.url, `${API}/act_1/insights?after=B`);
});

test("paging: a link to another host is not followed and the read fails", async () => {
  for (const next of [
    "https://evil.example/x",
    "http://graph.facebook.com/x",
    "https://graph.facebook.com.evil.example/x",
    "https://graph.facebook.com:8443/x",
    "https://user:pass@graph.facebook.com/x",
    "nonsense",
  ]) {
    assert.equal(safeNextUrl(next), null, next);
    const { meta, requests } = fake({
      body: { data: [row("2026-12-01", "1")], paging: { next } },
    });
    const error = errorOf(await meta.getDailyInsights("1", "2026-12-01", "2026-12-01"));
    assert.match(error.message, /outside its API/);
    assert.equal(requests.length, 1);
  }
});

test("paging: a loop and a failed later page are errors, never a partial result", async () => {
  const loop = fake({ body: { data: [], paging: { next: `${API}/act_1/insights?after=A` } } });
  assert.match(
    errorOf(await loop.meta.getDailyInsights("1", "2026-12-01", "2026-12-01")).message,
    /did not end/,
  );
  const broken = fake(
    {
      body: {
        data: [row("2026-12-01", "1")],
        paging: { next: `${API}/act_1/insights?after=B` },
      },
    },
    { status: 400, body: metaError(80000) },
  );
  assert.equal(
    errorOf(await broken.meta.getDailyInsights("1", "2026-12-01", "2026-12-01")).kind,
    "rate_limit",
  );
});

test("unreadable answers are errors, never an empty result", async () => {
  for (const body of [
    null,
    {},
    { data: "x" },
    { data: [row("2026-11-30", "1")] },
    { data: [{ campaign_id: "1", date_start: "2026-12-01", date_stop: "2026-12-07" }] },
    { data: [{ date_start: "2026-12-01", date_stop: "2026-12-01" }] },
  ]) {
    const { meta } = fake({ body });
    assert.equal(
      errorOf(await meta.getDailyInsights("1", "2026-12-01", "2026-12-07")).kind,
      "other",
      JSON.stringify(body),
    );
  }
});

test("errors are mapped to a kind and a plain message", async () => {
  const cases: [Reply, string, boolean][] = [
    [{ status: 401, body: metaError(190) }, "token", true],
    [{ status: 403, body: metaError(200) }, "permission", false],
    [{ status: 403, body: metaError(10) }, "permission", false],
    [{ status: 400, body: metaError(100, { error_subcode: 33 }) }, "permission", false],
    [{ status: 400, body: metaError(4) }, "rate_limit", true],
    [{ status: 400, body: metaError(17) }, "rate_limit", true],
    [{ status: 400, body: metaError(32) }, "rate_limit", false],
    [{ status: 400, body: metaError(613) }, "rate_limit", false],
    [{ status: 400, body: metaError(80004) }, "rate_limit", false],
    [{ status: 429, body: null }, "rate_limit", true],
    [{ status: 400, body: metaError(100) }, "other", false],
  ];
  for (const [reply, kind, shared] of cases) {
    const { meta, requests } = fake(reply);
    const error = errorOf(await meta.getAccount("1"));
    assert.equal(error.kind, kind, JSON.stringify(reply));
    assert.equal(error.affectsAllAccounts, shared, JSON.stringify(reply));
    assert.equal(requests.length, 1, "not retried");
  }
});

test("transient failures are retried at most twice, with growing waits", async () => {
  for (const reply of [
    { status: 503, body: null },
    { status: 400, body: metaError(2, { is_transient: true }) },
    { throws: "socket closed" },
  ]) {
    const { meta, requests, waits } = fake(reply);
    assert.equal(errorOf(await meta.getAccount("1")).kind, "transient");
    assert.equal(requests.length, 3);
    assert.ok(waits.length === 2 && waits[1]! > waits[0]!);
  }
  const recovered = fake({ status: 500, body: null }, { body: { name: "ZZ" } });
  assert.equal(dataOf(await recovered.meta.getAccount("1")).name, "ZZ");
  assert.equal(recovered.requests.length, 2);
});

test("the token is only in the header: never in a URL or an error; GET only", async () => {
  const replies: Reply[] = [
    { status: 400, body: metaError(100) },
    { status: 401, body: metaError(190) },
    { throws: `failed with Bearer ${TOKEN}` },
    { body: { data: [], paging: { next: `${API}/act_1/insights?access_token=${TOKEN}` } } },
  ];
  for (const reply of replies) {
    const { meta, requests } = fake(reply);
    const error = errorOf(await meta.getDailyInsights("1", "2026-12-01", "2026-12-01"));
    assert.ok(!JSON.stringify(error).includes(TOKEN));
    assert.ok(!error.message.includes("abc123"));
    for (const request of requests) {
      assert.ok(!request.url.includes(TOKEN) && !request.url.includes("access_token"));
      assert.equal(request.method, "GET");
      assert.equal(request.authorization, `Bearer ${TOKEN}`);
    }
  }
});

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

const NOW = new Date("2026-12-29T03:30:00Z");

test("window: first sync 90 days, then 28 plus the days missed, in the account's zone", () => {
  assert.deepEqual(syncWindow(NOW, "America/New_York", null), {
    since: "2026-09-30",
    until: "2026-12-28",
    closedThrough: "2026-12-27",
  });
  assert.deepEqual(syncWindow(NOW, "UTC", "2026-12-29T01:00:00Z"), {
    since: "2026-12-02",
    until: "2026-12-29",
    closedThrough: "2026-12-28",
  });
  assert.equal(syncWindow(NOW, "UTC", "2026-12-19T01:00:00Z").since, "2026-11-22");
  assert.equal(syncWindow(NOW, "UTC", "2026-01-01T01:00:00Z").since, "2026-10-01");
});

const insight = (day: string): DailyInsight => ({
  day,
  campaign_id: "1",
  campaign_name: null,
  spend: 1,
  impressions: null,
  clicks: null,
  link_clicks: null,
  landing_page_views: null,
  actions: null,
  action_values: null,
});

function fakeStore(clients: SyncClient[], connections: Connection[] = [], failFor?: string) {
  const saved: ConnectionUpdate[] = [];
  const replaced: { client: SyncClient; window: SyncWindow; rows: number }[] = [];
  const store: SyncStore = {
    listClients: async () => clients,
    listConnections: async () => connections,
    saveConnection: async (update) => {
      saved.push(update);
    },
    replaceInsights: async (client, window, rows) => {
      if (client.client_id === failFor) throw new Error("db down");
      replaced.push({ client, window, rows: rows.length });
      return rows.length;
    },
  };
  return { store, saved, replaced };
}

type Script = {
  account?: MetaResult<never>;
  insights?: MetaResult<DailyInsight[]>;
  timezone?: string | null;
};

/** A Meta client scripted per account id; accounts not listed work and have no ads. */
function fakeMeta(scripts: Record<string, Script> = {}) {
  const calls: string[] = [];
  const meta: MetaClient = {
    async getAccount(id) {
      calls.push(id);
      const script = scripts[id];
      if (script?.account) return script.account;
      const timezone_name = script?.timezone === undefined ? "UTC" : script.timezone;
      return {
        ok: true,
        data: { id, name: `Name ${id}`, currency: "USD", timezone_name, account_status: 1 },
      };
    },
    listAccounts: async () => ({ ok: true, data: [] }),
    getDailyInsights: async (id) => scripts[id]?.insights ?? { ok: true, data: [] },
  };
  return { meta, calls };
}

const refused = (kind: "token" | "permission", affectsAllAccounts: boolean) => ({
  ok: false as const,
  error: { kind, message: `${kind} problem`, code: null, affectsAllAccounts },
});

test("a day with no ads is still imported: zero rows go to the store with the full window", async () => {
  const { store, saved, replaced } = fakeStore([{ client_id: "a", ad_account_id: "1" }]);
  const results = await syncAll({ meta: fakeMeta().meta, store, now: () => NOW });
  assert.deepEqual(replaced, [
    {
      client: { client_id: "a", ad_account_id: "act_1" },
      window: { since: "2026-10-01", until: "2026-12-29", closedThrough: "2026-12-28" },
      rows: 0,
    },
  ]);
  assert.equal(results[0]!.ok, true);
  assert.equal(saved[0]!.status, "connected");
  assert.equal(saved[0]!.last_success_at, NOW.toISOString());
});

test("a failed read marks nothing as imported, and never stops the other clients", async () => {
  const { store, saved, replaced } = fakeStore(
    ["1", "2", "typo", "4", "5", "6"].map((id) => ({ client_id: `c${id}`, ad_account_id: id })),
    [{ client_id: "c1", ad_account_id: "act_1", last_success_at: "2026-12-28T00:00:00Z" }],
    "c5",
  );
  const { meta } = fakeMeta({
    act_1: { account: refused("permission", false) },
    act_2: { insights: refused("permission", false) },
    act_4: { timezone: null },
    act_6: { insights: { ok: true, data: [insight("2026-12-01")] } },
  });
  const results = await syncAll({ meta, store, now: () => NOW });
  assert.deepEqual(
    results.map((r) => [r.client_id, r.ok]),
    [
      ["c1", false],
      ["c2", false],
      ["ctypo", false],
      ["c4", false],
      ["c5", false],
      ["c6", true],
    ],
  );
  assert.deepEqual(
    replaced.map((r) => r.client.client_id),
    ["c6"],
  );
  // The last success of the same account is kept; an account never read has none.
  const savedFor = (id: string) => saved.find((update) => update.client_id === id)!;
  assert.ok(!("last_success_at" in savedFor("c1")));
  assert.equal(savedFor("c2").last_success_at, null);
  assert.equal(savedFor("ctypo").ad_account_id, "typo");
});

const many = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ client_id: `c${i}`, ad_account_id: `${i + 1}` }));

test("a dead token stops new calls to Meta and is recorded on every client", async () => {
  const { store, saved } = fakeStore(many(10));
  const { meta, calls } = fakeMeta({ act_1: { account: refused("token", true) } });
  const read: string[] = [];
  const getDailyInsights = meta.getDailyInsights;
  meta.getDailyInsights = (id, since, until) => {
    read.push(id);
    return getDailyInsights(id, since, until);
  };
  const results = await syncAll({ meta, store, now: () => NOW });
  // Only the accounts already started; none of them goes on to read its numbers.
  assert.equal(calls.length, PARALLEL_ACCOUNTS);
  assert.deepEqual(read, []);
  assert.ok(results.every((r) => !r.ok && r.error === "token problem"));
  assert.equal(saved.length, 10);
});

test("accounts run a few at a time, results keep the client order, a failure stops nobody", async () => {
  const { store, replaced } = fakeStore(many(10));
  const { meta } = fakeMeta({ act_3: { account: refused("permission", false) } });
  let running = 0;
  let most = 0;
  meta.getDailyInsights = async (id) => {
    most = Math.max(most, ++running);
    // The first accounts take the longest, so they finish out of order.
    await new Promise((done) => setTimeout(done, 12 - Number(id.slice(4))));
    running--;
    return { ok: true, data: [] };
  };
  const results = await syncAll({ meta, store, now: () => NOW });
  assert.equal(most, PARALLEL_ACCOUNTS);
  assert.deepEqual(
    results.map((r) => r.client_id),
    many(10).map((c) => c.client_id),
  );
  assert.deepEqual(
    results.filter((r) => !r.ok).map((r) => r.client_id),
    ["c2"],
  );
  assert.equal(replaced.length, 9);
});

test("listAccounts reads every page once and fails on an unreadable account", async () => {
  const { meta, requests } = fake(
    {
      body: {
        data: [{ id: "act_1", account_id: "1", name: "ZZ A", currency: "USD" }],
        paging: { next: `${API}/77/client_ad_accounts?after=B&access_token=${TOKEN}` },
      },
    },
    { body: { data: [{ id: "act_2", name: "ZZ B", timezone_name: "UTC" }, { id: "act_1" }] } },
  );
  const accounts = dataOf(await meta.listAccounts("77"));
  assert.deepEqual(
    accounts.map((a) => a.id),
    ["act_1", "act_2"],
  );
  assert.equal(new URL(requests[0]!.url).pathname, `/${GRAPH_VERSION}/77/client_ad_accounts`);
  assert.equal(requests[1]!.url, `${API}/77/client_ad_accounts?after=B`);
  assert.equal(errorOf(await fake({ body: { data: [{}] } }).meta.listAccounts("77")).kind, "other");
  const dead = fake({ status: 401, body: metaError(190) });
  assert.equal(errorOf(await dead.meta.listAccounts("77")).kind, "token");
  assert.equal(errorOf(await dead.meta.listAccounts("")).kind, "invalid_input");
});

test("the account list names the client that uses each account, however the ID was typed", () => {
  const account = (id: string) => ({
    id,
    name: `ZZ ${id}`,
    currency: "USD",
    timezone_name: "UTC",
    account_status: 1,
  });
  assert.deepEqual(
    accountOptions(
      [account("act_1"), account("act_2")],
      [
        { client_id: "x", ad_account_id: "typo" },
        { client_id: "a", ad_account_id: " 2 " },
      ],
    ),
    [
      {
        ad_account_id: "act_1",
        name: "ZZ act_1",
        currency: "USD",
        timezone_name: "UTC",
        client_id: null,
      },
      {
        ad_account_id: "act_2",
        name: "ZZ act_2",
        currency: "USD",
        timezone_name: "UTC",
        client_id: "a",
      },
    ],
  );
});

test("a changed ad account starts again with 90 days", async () => {
  const { store, saved, replaced } = fakeStore(
    [{ client_id: "a", ad_account_id: "act_2" }],
    [{ client_id: "a", ad_account_id: "act_1", last_success_at: NOW.toISOString() }],
  );
  await syncAll({ meta: fakeMeta().meta, store, now: () => NOW });
  assert.equal(replaced[0]!.window.since, "2026-10-01");
  assert.equal(saved[0]!.lead_action_type, null);
  assert.equal(saved[0]!.purchase_action_type, null);
});

test("the chosen events survive a sync of the same account, failed or not", async () => {
  const { store, saved } = fakeStore(
    ["1", "2"].map((id) => ({ client_id: id, ad_account_id: id })),
    ["1", "2"].map((id) => ({ client_id: id, ad_account_id: `act_${id}`, last_success_at: null })),
  );
  const { meta } = fakeMeta({ act_2: { account: refused("permission", false) } });
  await syncAll({ meta, store, now: () => NOW });
  assert.equal(saved.length, 2);
  assert.ok(saved.every((s) => !("lead_action_type" in s) && !("purchase_action_type" in s)));
});

test("body: empty or {} is every client, a valid client_id is one, anything else is refused", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  assert.deepEqual(parseSyncRequest(""), { ok: true, action: "sync", clientId: null });
  assert.deepEqual(parseSyncRequest("{}"), { ok: true, action: "sync", clientId: null });
  assert.deepEqual(parseSyncRequest(JSON.stringify({ client_id: id })), {
    ok: true,
    action: "sync",
    clientId: id,
  });
  assert.deepEqual(parseSyncRequest('{"action":"accounts"}'), { ok: true, action: "accounts" });
  const bad = [
    "x",
    "null",
    "[]",
    '"a"',
    '{"client_id":null}',
    '{"action":"sync"}',
    '{"action":null}',
    '{"client_id":""}',
    '{"client_id":1}',
  ];
  for (const body of bad) assert.equal(parseSyncRequest(body).ok, false, body);
});

test("CORS: only the listed origins are allowed", () => {
  const allowed = ["https://hub.example"];
  const headers = corsHeaders("https://hub.example", allowed);
  assert.equal(headers["Access-Control-Allow-Origin"], "https://hub.example");
  assert.match(headers["Access-Control-Allow-Headers"]!, /authorization/);
  for (const origin of [null, "null", "https://evil.example", "https://hub.example.evil.example"]) {
    assert.deepEqual(corsHeaders(origin, allowed), { Vary: "Origin" });
  }
});

test("only the secret or an active admin or manager may sync", async () => {
  const caller = (role: string, is_active = true) => ({
    givenSecret: null,
    expectedSecret: "s3cret",
    loadProfile: async () => ({ role, is_active }),
  });
  const nobody = async () => null;
  assert.equal((await authorize(caller("admin"))).ok, true);
  assert.equal((await authorize(caller("manager"))).ok, true);
  for (const input of [
    caller("media_buyer"),
    caller("client_partner"),
    caller("viewer"),
    caller("admin", false),
  ]) {
    const access = await authorize(input);
    assert.ok(!access.ok && access.status === 403);
  }
  const secret = (givenSecret: string | null, expectedSecret: string | undefined) =>
    authorize({ givenSecret, expectedSecret, loadProfile: nobody });
  assert.equal((await secret("s3cret", "s3cret")).ok, true);
  for (const access of [
    await secret("wrong", "s3cret"),
    await secret("", ""),
    await secret("", undefined),
    await secret("undefined", undefined),
    await secret(null, "s3cret"),
  ]) {
    assert.ok(!access.ok && access.status === 401);
  }
});
