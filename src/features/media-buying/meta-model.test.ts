import assert from "node:assert/strict";
import {
  canUseMeta,
  formatDayGroups,
  isMissingObjectError,
  metaAccountLabel,
  metaDaysByClient,
  metaEventOptions,
  metaProblemText,
  metaSyncAllOutcome,
  metaSyncOutcome,
  periodSource,
  reportEntryPlan,
  sumMetaPeriods,
  syncAllMessage,
  toClientMetaStatus,
  toDaySourceRow,
  toMetaAccountOptions,
  updatedAgoText,
  type DaySource,
} from "./meta-model.ts";

const status = (row: Record<string, unknown> = {}) =>
  toClientMetaStatus({
    client_id: "c1",
    ad_account_id: "act_1",
    state: "connected",
    currency: "USD",
    last_success_at: "2026-03-10T12:00:00Z",
    available_action_types: ["lead"],
    meta_fields: ["spend", "impressions", "clicks", "page_views", "leads"],
    ...row,
  });
const day = (value: string, source: DaySource, closed: boolean | null = true) =>
  toDaySourceRow({ day: value, source, day_closed: closed });

// Normalizers: missing and unknown values never look connected.
assert.equal(toClientMetaStatus({ client_id: "c1" }).state, "not_connected");
assert.deepEqual(toClientMetaStatus({ client_id: "c1" }).available_action_types, []);
assert.equal(toDaySourceRow({ day: "2026-03-01", source: "?" }).source, "none");

// Not in the database yet vs a real failure.
assert.equal(isMissingObjectError({ code: "PGRST205" }), true);
assert.equal(isMissingObjectError({ code: "PGRST202" }), true);
assert.equal(isMissingObjectError({ code: "57014" }), false);
assert.equal(isMissingObjectError(null), false);

// A failed sync keeps the imported days; another currency never counts.
assert.equal(canUseMeta(status()), true);
assert.equal(canUseMeta(status({ state: "error" })), true);
assert.equal(canUseMeta(status({ state: "error", currency: "EUR" })), false);
assert.equal(canUseMeta(status({ state: "error", currency: null })), false);
assert.equal(canUseMeta(status({ state: "wrong_currency", currency: "EUR" })), false);
assert.equal(canUseMeta(status({ state: "never_synced" })), false);

// Period source.
assert.equal(periodSource({ metaDays: 0, coveredDays: 0, reportCount: 0 }), "none");
assert.equal(periodSource({ metaDays: 0, coveredDays: 7, reportCount: 1 }), "manual");
assert.equal(periodSource({ metaDays: 7, coveredDays: 7, reportCount: 0 }), "meta");
assert.equal(periodSource({ metaDays: 5, coveredDays: 7, reportCount: 1 }), "mixed");
// Typed booked calls on days Meta covers.
assert.equal(periodSource({ metaDays: 7, coveredDays: 7, reportCount: 1 }), "mixed");

// Last update.
const now = new Date("2026-03-10T12:00:00Z");
assert.equal(updatedAgoText("2026-03-10T11:40:00Z", now), "Updated 20 min ago");
assert.equal(updatedAgoText("2026-03-10T11:59:40Z", now), "Updated just now");
assert.equal(updatedAgoText("2026-03-10T12:00:30Z", now), "Updated just now");
assert.equal(updatedAgoText("2026-03-10T10:59:00Z", now), "Updated 1 hour ago");
assert.equal(updatedAgoText("2026-03-08T11:00:00Z", now), "Updated 2 days ago");
assert.equal(updatedAgoText(null, now), null);
assert.equal(updatedAgoText("nope", now), null);

// Imported days per client: only the current account ("1" and "act_1" are the same).
const counted = metaDaysByClient(
  [
    status({ ad_account_id: "1" }),
    status({ client_id: "c2", ad_account_id: "act_2", last_success_at: "2026-03-09T12:00:00Z" }),
    status({ client_id: "c3", ad_account_id: "act_3", state: "wrong_currency", currency: "EUR" }),
  ],
  [
    { client_id: "c1", ad_account_id: "act_1" },
    { client_id: "c1", ad_account_id: "act_1" },
    { client_id: "c1", ad_account_id: "act_9" },
    { client_id: "c2", ad_account_id: "act_2" },
    { client_id: "c3", ad_account_id: "act_3" },
  ],
);
assert.equal(counted.get("c1")?.metaDays, 2);
assert.equal(counted.has("c3"), false);
assert.deepEqual(sumMetaPeriods(counted.values()), {
  metaDays: 3,
  lastSuccessAt: "2026-03-09T12:00:00Z",
});
assert.deepEqual(sumMetaPeriods([]), { metaDays: 0, lastSuccessAt: null });

// Entry form.
const plan = (days: ReturnType<typeof day>[] | null, row: Record<string, unknown> = {}) =>
  reportEntryPlan({
    periodStart: "2026-03-01",
    periodEnd: "2026-03-03",
    status: status(row),
    days,
  });
const allMeta = [
  day("2026-03-01", "meta"),
  day("2026-03-02", "meta"),
  day("2026-03-03", "meta", false),
];

const locked = plan(allMeta);
assert.deepEqual([...locked.locked], ["spend", "impressions", "clicks", "page_views", "leads"]);
assert.equal(
  locked.notice?.detail,
  "Enter only booked calls, sales and revenue. Mar 3 is still partial.",
);
assert.equal(locked.notSent.size, 0);
const withPurchases = plan(allMeta, {
  purchase_action_type: "purchase",
  meta_fields: ["spend", "impressions", "clicks", "page_views", "leads", "sales", "revenue"],
});
assert.equal(withPurchases.locked.has("sales"), true);
assert.equal(withPurchases.locked.has("revenue"), true);
assert.equal(withPurchases.locked.has("booked_calls"), false);

// Events the account never sent stay typed; without a purchase event, sales get no hint.
const spendOnly = plan(allMeta, { meta_fields: ["spend", "impressions", "clicks"] });
assert.deepEqual([...spendOnly.locked], ["spend", "impressions", "clicks"]);
assert.deepEqual([...spendOnly.notSent], ["page_views", "leads"]);
assert.match(
  spendOnly.notice?.detail ?? "",
  /^Enter only page views, leads, booked calls, sales and revenue\./,
);
assert.deepEqual(
  [...plan(allMeta, { purchase_action_type: "purchase" }).notSent],
  ["sales", "revenue"],
);

const none = plan([day("2026-03-01", "manual"), day("2026-03-02", "none")]);
assert.equal(none.locked.size, 0);
assert.equal(none.notice?.title, "Meta didn't import this period. Enter it manually.");

// A day missing from the answer is not imported, so the period is mixed.
const mixed = plan([day("2026-03-01", "meta"), day("2026-03-02", "manual")]);
assert.equal(mixed.locked.size, 0);
assert.equal(mixed.notice?.title, "Meta imported Mar 1. Meta wins on that day.");

// Unavailable, not connected or invalid period: the form works as before.
for (const open of [
  plan(null),
  plan(allMeta, { state: "wrong_currency", currency: "EUR" }),
  plan([], { state: "not_connected" }),
  reportEntryPlan({
    periodStart: "2026-03-01",
    periodEnd: "2026-03-03",
    status: null,
    days: allMeta,
  }),
  reportEntryPlan({
    periodStart: "2026-03-03",
    periodEnd: "2026-03-01",
    status: status(),
    days: allMeta,
  }),
]) {
  assert.equal(open.locked.size, 0);
  assert.equal(open.notice, null);
}

assert.equal(
  formatDayGroups(["2026-03-05", "2026-03-01", "2026-03-02", "2026-02-28"]),
  "Feb 28 – Mar 2, Mar 5",
);

// Connection block.
assert.equal(metaProblemText(status()), null);
assert.equal(metaProblemText(status({ state: "error", last_error: "No access." })), "No access.");
assert.match(
  metaProblemText(status({ state: "wrong_currency", currency: "EUR" })) ?? "",
  /in EUR\. Only accounts in USD/,
);
assert.deepEqual(metaEventOptions(["lead", "b", "lead"], "a"), ["a", "b", "lead"]);
assert.deepEqual(metaEventOptions([], null), []);

assert.deepEqual(metaSyncOutcome({ clients: [{ client_id: "c1", ok: true }] }, "c1"), { ok: true });
assert.deepEqual(
  metaSyncOutcome({ clients: [{ client_id: "c1", ok: false, error: "Expired." }] }, "c1"),
  { ok: false, error: "Expired." },
);
assert.equal(metaSyncOutcome({ clients: [] }, "c1").ok, false);
assert.equal(metaSyncOutcome(null, "c1").ok, false);

// Sync all: clients that failed for the same reason share a line.
const nameOf = (id: string) => `Client ${id}`;
const all = metaSyncAllOutcome({
  synced: 1,
  failed: 3,
  clients: [
    { client_id: "1", ok: true, rows: 4 },
    { client_id: "2", ok: false, error: "Expired." },
    { client_id: "3", ok: false, error: "Expired." },
    { client_id: "4", ok: false },
  ],
});
assert.ok(all);
assert.deepEqual(syncAllMessage(all, nameOf), {
  title: "1 client updated, 3 failed",
  detail: "Client 2, Client 3: Expired.\nClient 4: The sync failed.",
});
assert.deepEqual(syncAllMessage({ updated: 5, failed: [] }, nameOf), {
  title: "5 clients updated",
  detail: null,
});
assert.match(syncAllMessage({ updated: 0, failed: [] }, nameOf).title, /No client/);
assert.equal(metaSyncAllOutcome({ error: "x" }), null);

// Account picker.
const accounts = toMetaAccountOptions([
  { ad_account_id: "act_2", name: "Zed", currency: "EUR", client_id: "2" },
  { ad_account_id: "act_1", name: "Alpha", currency: "USD", client_id: null },
  { name: "No id" },
]);
assert.deepEqual(
  accounts?.map((account) => metaAccountLabel(account, "1", nameOf)),
  ["Alpha · USD", "Zed · EUR · used by Client 2"],
);
assert.equal(metaAccountLabel(accounts![1]!, "2", nameOf), "Zed · EUR", "its own client");
assert.equal(toMetaAccountOptions({ synced: 1, clients: [] }), null);

console.log("meta model checks passed");
