/**
 * Local check of the Meta connection. Reads only: nothing is written to Meta or to the Hub.
 *
 *   npm run meta:check                    every client's ad account (ids from the database)
 *   npm run meta:check -- <account id>    one account, 123 or act_123
 *
 * Needs META_ACCESS_TOKEN in .env, and DATABASE_URL when no account id is given. Prints the
 * account, the last 30 days by campaign and by day, and every action type found, to compare
 * with Ads Manager and to choose the lead and purchase events.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { accountStatusLabel, createMetaClient } from "../supabase/functions/meta-sync/meta.ts";
import { dayInTimeZone } from "../supabase/functions/meta-sync/sync.ts";

const DAYS = 30;
const METRICS = ["spend", "impressions", "clicks", "link_clicks", "landing_page_views"];

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Sum of the numbers Meta sent. Null when it sent none, so "no data" is not shown as 0. */
function total(values) {
  const sent = values.filter((value) => value !== null && value !== undefined);
  return sent.length ? sent.reduce((sum, value) => sum + value, 0) : null;
}

const show = (value, digits = 0) =>
  value === null
    ? "no data"
    : value.toLocaleString("en-US", {
        minimumFractionDigits: digits,
        maximumFractionDigits: Math.max(digits, 2),
      });

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const name = key(row);
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return groups;
}

const totals = (rows) =>
  Object.fromEntries(
    METRICS.map((metric) => [
      metric,
      show(total(rows.map((row) => row[metric])), metric === "spend" ? 2 : 0),
    ]),
  );

function printActionTypes(rows) {
  const counts = new Map();
  for (const row of rows) {
    for (const field of ["actions", "action_values"]) {
      for (const [type, value] of Object.entries(row[field] ?? {})) {
        const entry = counts.get(type) ?? { actions: null, action_values: null };
        entry[field] = (entry[field] ?? 0) + value;
        counts.set(type, entry);
      }
    }
  }
  if (!counts.size) return console.log("Action types: none in this period.");
  console.log("Action types (choose the lead and purchase events from this list):");
  console.table(
    [...counts]
      .sort(([, a], [, b]) => (b.actions ?? 0) - (a.actions ?? 0))
      .map(([type, entry]) => ({
        action_type: type,
        count: show(entry.actions),
        value: show(entry.action_values, 2),
      })),
  );
}

async function check(meta, label, accountId) {
  console.log(`\n=== ${label} ===`);
  const account = await meta.getAccount(accountId);
  if (!account.ok) {
    console.log(`Error: ${account.error.message}`);
    return account.error;
  }
  const { id, name, currency, timezone_name: zone, account_status: status } = account.data;
  console.log(`${name ?? "No name"} (${id})`);
  console.log(`Currency: ${currency ?? "not reported"}. Time zone: ${zone ?? "not reported"}.`);
  console.log(`Status: ${accountStatusLabel(status)}.`);

  const until = dayInTimeZone(new Date(), zone ?? "UTC");
  const since = new Date(Date.parse(`${until}T00:00:00Z`) - (DAYS - 1) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const insights = await meta.getDailyInsights(id, since, until);
  if (!insights.ok) {
    console.log(`Error: ${insights.error.message}`);
    return insights.error;
  }
  const rows = insights.data;
  console.log(`\nPeriod: ${since} to ${until} (today is still open).`);
  if (!rows.length) {
    console.log("Meta returned no campaign activity in this period.");
    return null;
  }
  console.log("Total:");
  console.table([totals(rows)]);
  console.log("By campaign:");
  console.table(
    [...groupBy(rows, (row) => row.campaign_id)].map(([campaign, group]) => ({
      campaign: group[0].campaign_name ?? campaign,
      ...totals(group),
    })),
  );
  console.log("By day:");
  console.table(
    [...groupBy(rows, (row) => row.day)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, group]) => ({ day, ...totals(group) })),
  );
  printActionTypes(rows);
  return null;
}

/** Every client with an ad account id, read in a read-only transaction. */
async function accountsFromDatabase(url) {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15 });
  try {
    return await sql.begin(
      "read only",
      (tx) => tx`
        SELECT name, business, ad_account_id FROM public.clients
        WHERE btrim(coalesce(ad_account_id, '')) <> '' ORDER BY name`,
    );
  } finally {
    await sql.end();
  }
}

async function main() {
  const token = process.env["META_ACCESS_TOKEN"]?.trim();
  if (!token) {
    console.error(
      "META_ACCESS_TOKEN is missing. Add the Meta system user token (ads_read) to the .env file " +
        "as META_ACCESS_TOKEN=... and run this again. Never paste the token in chat or commit it.",
    );
    return 1;
  }
  const given = process.argv[2];
  let accounts;
  if (given) {
    accounts = [{ label: given, id: given }];
  } else {
    const url = process.env["DATABASE_URL"];
    if (!url) {
      console.error("DATABASE_URL is missing in .env. Add it, or give one ad account id.");
      return 1;
    }
    accounts = (await accountsFromDatabase(url)).map((client) => ({
      label: `${client.name} (${client.business})`,
      id: client.ad_account_id,
    }));
    if (!accounts.length) {
      console.log("No client has an ad account ID in the Hub yet.");
      return 0;
    }
  }

  const meta = createMetaClient({ token, fetch: (url, init) => fetch(url, init) });
  let failed = 0;
  for (const { label, id } of accounts) {
    const error = await check(meta, label, id);
    if (!error) continue;
    failed += 1;
    if (error.affectsAllAccounts) {
      console.log("Stopped: this problem affects every account.");
      break;
    }
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
