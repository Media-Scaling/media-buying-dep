/**
 * End-to-end test of the Claude connector tool handlers (tools.ts) against the real
 * database, inside one transaction that always rolls back. A Postgres-backed `Db` runs each
 * call as a throwaway user with `SET LOCAL ROLE authenticated` and JWT claims that carry an
 * OAuth client_id, as a connector request does, so RLS and the clients triggers apply.
 * No real row is modified.
 *
 * Run: node --experimental-strip-types supabase/functions/mcp/tools.test.ts
 * (needs DATABASE_URL in .env; migrations 0023 and 0024 must be applied). Set
 * MCP_TEST_MIGRATION to a migration file to apply it first inside the transaction.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { comparisonRange } from "../../../src/lib/compare-periods.ts";
import {
  createClient,
  DbError,
  getClient,
  getClientResults,
  listMyClients,
  RESULT_METRICS,
  listOptions,
  loadCaller,
  previousPeriod,
  ToolError,
  updateClient,
  type Db,
  type Row,
  type ToolContext,
} from "./tools.ts";

const root = process.cwd();
const require = createRequire(join(root, "package.json"));
const postgres = require("postgres");
const env = readFileSync(join(root, ".env"), "utf8");
const url = env.match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim();
if (!url) throw new Error("DATABASE_URL missing in .env");

type Tx = {
  unsafe(query: string, params?: unknown[]): Promise<Row[]>;
  savepoint<T>(fn: (sp: Tx) => Promise<T>): Promise<T>;
};

const OAUTH_CLIENT = "zz-test-oauth-client";
const ROLLBACK = new Error("rollback");
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Db over a transaction: each call runs as `userId` in its own savepoint. */
function pgDb(tx: Tx, userId: string): Db {
  async function as<T>(fn: (sp: Tx) => Promise<T>): Promise<T> {
    try {
      return await tx.savepoint(async (sp) => {
        await sp.unsafe("SELECT set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: userId, role: "authenticated", client_id: OAUTH_CLIENT }),
        ]);
        await sp.unsafe("SET LOCAL ROLE authenticated");
        try {
          return await fn(sp);
        } finally {
          await sp.unsafe("RESET ROLE");
        }
      });
    } catch (error) {
      const e = error as { code?: string; message?: string };
      if (e.code) throw new DbError(e.code, e.message ?? "");
      throw error;
    }
  }
  return {
    select: (table, columns, options = {}) =>
      as(async (sp) => {
        const params: unknown[] = [];
        const where: string[] = [];
        for (const [column, value] of Object.entries(options.eq ?? {})) {
          params.push(value);
          where.push(`${ident(column)} = $${params.length}`);
        }
        for (const column of options.isNull ?? []) where.push(`${ident(column)} IS NULL`);
        const cols = columns
          .split(",")
          .map((c) => ident(c.trim()))
          .join(", ");
        const q =
          `SELECT ${cols} FROM public.${ident(table)}` +
          (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
          (options.order ? ` ORDER BY ${ident(options.order)}` : "");
        return sp.unsafe(q, params);
      }),
    insert: (table, values) =>
      as(async (sp) => {
        const keys = Object.keys(values);
        const q = `INSERT INTO public.${ident(table)} (${keys.map(ident).join(", ")}) VALUES (${keys
          .map((_, i) => `$${i + 1}`)
          .join(", ")}) RETURNING id`;
        const rows = await sp.unsafe(
          q,
          keys.map((k) => values[k]),
        );
        return String(rows[0]!["id"]);
      }),
    update: (table, id, values) =>
      as(async (sp) => {
        const keys = Object.keys(values);
        const q = `UPDATE public.${ident(table)} SET ${keys
          .map((k, i) => `${ident(k)} = $${i + 1}`)
          .join(", ")} WHERE id = $${keys.length + 1} RETURNING id`;
        const rows = await sp.unsafe(q, [...keys.map((k) => values[k]), id]);
        return rows.length;
      }),
    rpc: (fn, args) =>
      as(async (sp) => {
        const keys = Object.keys(args);
        const q = `SELECT * FROM public.${ident(fn)}(${keys
          .map((k, i) => `${ident(k)} => $${i + 1}`)
          .join(", ")})`;
        // Arrays as Postgres array literals; the function signature gives them their type.
        const params = keys.map((k) => {
          const value = args[k];
          return Array.isArray(value) ? `{${value.join(",")}}` : value;
        });
        return sp.unsafe(q, params);
      }),
  };
}

async function rejects(promise: Promise<unknown>, pattern: RegExp, label: string) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ToolError, `${label}: expected ToolError, got ${String(error)}`);
    assert.match((error as Error).message, pattern, label);
    console.log(`ok  ${label}: ${(error as Error).message}`);
    return;
  }
  assert.fail(`${label}: expected an error`);
}

function ok(label: string) {
  console.log(`ok  ${label}`);
}

const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
let failed = false;
try {
  await sql.begin(async (tx: Tx) => {
    // Optional: apply a migration that is not in production yet, inside this rolled-back
    // transaction (MCP_TEST_MIGRATION=drizzle/migrations/0027_requirements_by_close_model.sql).
    const pending = process.env["MCP_TEST_MIGRATION"];
    if (pending) {
      const body = readFileSync(join(root, pending), "utf8")
        .split(/\r?\n/)
        .filter((line) => !["BEGIN;", "COMMIT;"].includes(line.trim()))
        .join("\n");
      await tx.unsafe(body);
      console.log(`ok  applied ${pending} inside the transaction`);
    }
    // Fixtures, as the database owner.
    const ids = { cp1: "", cp2: "", mb: "", viewer: "" };
    for (const tag of Object.keys(ids) as (keyof typeof ids)[]) {
      const rows = await tx.unsafe(
        `INSERT INTO auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
         VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                 $1, jsonb_build_object('full_name', $2::text), now(), now()) RETURNING id`,
        [`zz.mcp.${tag}@mediascaling.com`, `ZZ mcp ${tag}`],
      );
      ids[tag] = String(rows[0]!["id"]);
    }
    await tx.unsafe("UPDATE public.profiles SET role = 'client_partner' WHERE id IN ($1, $2)", [
      ids.cp1,
      ids.cp2,
    ]);
    await tx.unsafe("UPDATE public.profiles SET role = 'media_buyer' WHERE id = $1", [ids.mb]);
    const niche = (
      await tx.unsafe(
        "SELECT name FROM public.niches WHERE archived_at IS NULL ORDER BY sort_order LIMIT 1",
      )
    )[0]!["name"] as string;
    const closeModel = (
      await tx.unsafe(
        "SELECT name FROM public.close_models WHERE archived_at IS NULL ORDER BY sort_order LIMIT 1",
      )
    )[0]!["name"] as string;

    const ctx = async (id: string): Promise<ToolContext> => {
      const db = pgDb(tx, id);
      return { db, caller: await loadCaller(db, id), appUrl: "https://hub.test" };
    };
    const cp1 = await ctx(ids.cp1);
    const cp2 = await ctx(ids.cp2);
    const mb = await ctx(ids.mb);
    const viewer = await ctx(ids.viewer);
    assert.equal(cp1.caller.role, "client_partner");
    ok("loadCaller reads the caller's role");

    // create_client as a Client Partner
    const created = await createClient(cp1, {
      name: "  ZZ Mcp Jane ",
      company: "ZZ Mcp Co",
      offer: "vss",
      close_model: closeModel.toLowerCase(),
      niche: niche.toUpperCase(),
      ticket: "$5,000.00",
      monthly_ad_budget: 10000,
      onboarding_form: "missing info",
      expected_launch_date: " 2099-01-05 ",
    });
    assert.equal(created.name, "ZZ Mcp Jane");
    assert.equal(created.offer, "VSS");
    assert.equal(created.close_model, closeModel);
    assert.equal(created.niche, niche);
    assert.equal(created.ticket, 5000);
    assert.equal(created.monthly_ad_budget, 10000);
    assert.equal(created.onboarding_form, "Missing Info");
    assert.equal(created.stage, "Onboarding");
    assert.equal(created.status, "Onboarding");
    assert.equal(created.client_partner, "ZZ mcp cp1");
    assert.equal(created.media_buyer, null);
    assert.equal(created.hub_url, `https://hub.test/clients/${created.id}`);
    assert.equal(created.expected_launch_date, "2099-01-05");
    assert.equal(created.launched_on, null);
    assert.equal(created.launch_status, "on_track");
    assert.equal(created.days_overdue, 0);
    ok("CP create_client: names resolved, Onboarding, default status, CP = caller, no Media Buyer");
    ok("CP create_client sets the expected launch date: on_track");

    const event = (
      await tx.unsafe(
        "SELECT payload FROM public.activity_events WHERE client_id = $1 AND event_type = 'client.created'",
        [created.id],
      )
    )[0]!["payload"] as Row;
    assert.equal(event["source"], "claude_connector");
    assert.equal(event["oauth_client_id"], OAUTH_CLIENT);
    ok("client.created event tagged source = claude_connector");

    await rejects(
      createClient(cp1, {
        name: "zz mcp jane",
        company: "zz mcp co",
        offer: "OSS",
        close_model: closeModel,
      }),
      /already exists/,
      "duplicate refused",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        niche: "Nope",
        close_model: closeModel,
      }),
      /Niche 'Nope' not found\. Options: /,
      "unknown niche lists options",
    );
    await rejects(
      createClient(cp1, { name: "ZZ Mcp X", company: "", offer: "", close_model: closeModel }),
      /Fill in Company, Offer/,
      "missing required fields",
    );
    await rejects(
      createClient(cp1, { name: "ZZ Mcp X", company: "ZZ", offer: "OSS" } as never),
      /^Fill in Close model\. Choose a close model\. It decides the client's checklist\.$/,
      "close model required on create",
    );
    await rejects(
      createClient(cp1, { name: "ZZ Mcp X", company: "ZZ", offer: "OSS", close_model: "Nope" }),
      /Close model 'Nope' not found\. Options: /,
      "unknown close model lists options",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        ticket: "lots",
        close_model: closeModel,
      }),
      /Ticket must be an amount/,
      "bad amount",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        close_model: closeModel,
        client_partner: "ZZ mcp cp2",
      }),
      /Not allowed for your role: Client Partner/,
      "CP cannot create for another CP",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        close_model: closeModel,
        expected_launch_date: "2027-02-30",
      }),
      /Expected ads launch must be a real date like 2027-01-05 \(YYYY-MM-DD\), got '2027-02-30'/,
      "impossible date refused",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        close_model: closeModel,
        expected_launch_date: "next friday",
      }),
      /Expected ads launch must be a real date/,
      "free-text date refused",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        close_model: closeModel,
        launched_on: "2026-01-01",
      } as never),
      /Unknown field\(s\): launched_on/,
      "create_client does not take launched_on",
    );
    await rejects(
      createClient(viewer, {
        name: "ZZ Mcp V",
        company: "ZZ",
        offer: "OSS",
        close_model: closeModel,
      }),
      /Not allowed for your role: Viewers/,
      "viewer cannot create",
    );

    // update_client
    const updated = await updateClient(cp1, created.id, {
      Status: "paused",
      company: "ZZ Mcp Co 2",
      links: "https://example.com/a\nhttps://example.com/b",
      crm: null,
    });
    assert.equal(updated.status, "Paused");
    assert.equal(updated.company, "ZZ Mcp Co 2");
    assert.equal(updated.stage, "Onboarding");
    assert.equal(updated.crm, null);
    ok("CP update_client: status, company and links changed; stage unchanged");
    await rejects(
      updateClient(cp1, created.id, { close_model: null }),
      /^The close model can't be cleared\.$/,
      "close model cannot be cleared",
    );

    await rejects(
      updateClient(cp1, created.id, { stage: "Build" }),
      /Not allowed for your role: Stage/,
      "stage refused",
    );
    await rejects(
      updateClient(cp1, created.id, { media_buyer: "ZZ mcp mb" }),
      /Not allowed for your role: Media Buyer/,
      "Media Buyer refused",
    );
    await rejects(
      updateClient(cp1, created.id, { expected_launch_date: "2099-02-01" }),
      /Not allowed for your role: Only Media Buyers and above can change the expected ads launch\./,
      "CP cannot change the expected launch date",
    );
    await rejects(
      updateClient(cp1, created.id, { launched_on: "2026-01-01" }),
      /Not allowed for your role: Only Media Buyers and above can set the ads live date\./,
      "CP cannot set the launch date",
    );
    await rejects(
      updateClient(cp1, created.id, { colour: "blue" }),
      /Unknown field\(s\): colour/,
      "unknown field refused",
    );
    await rejects(
      updateClient(cp1, created.id, { status: "Gone" }),
      /Status 'Gone' not found\. Options: /,
      "unknown status lists options",
    );
    await rejects(
      updateClient(cp1, created.id, { name: "" }),
      /Name is required/,
      "name cannot be cleared",
    );
    await rejects(
      updateClient(cp2, created.id, { company: "hijack" }),
      /Client not found or not yours/,
      "another CP cannot update",
    );
    await rejects(
      getClient(cp2, { client_id: created.id }),
      /not found or not yours/,
      "another CP cannot read",
    );

    // reads
    const mine = await listMyClients(cp1);
    assert.deepEqual(
      mine.clients.map((c) => c.id),
      [created.id],
    );
    const theirs = await listMyClients(cp2);
    assert.equal(theirs.count, 0);
    ok("list_my_clients is scoped to the caller's clients");
    const byName = await getClient(cp1, { name: "zz mcp co 2" });
    assert.equal(byName.id, created.id);
    ok("get_client by company name");
    const cpOptions = await listOptions(cp1);
    assert.ok(
      Array.isArray(cpOptions["statuses"]) &&
        (cpOptions["statuses"] as string[]).includes("Paused"),
    );
    assert.equal(cpOptions["client_partners"], undefined);
    ok("list_options for a CP: statuses, no Client Partner list");

    // Media Buyer
    await rejects(
      createClient(mb, { name: "ZZ Mcp MB", company: "ZZ", offer: "ISS", close_model: closeModel }),
      /Fill in Client Partner/,
      "media buyer must give a Client Partner",
    );
    const mbClient = await createClient(mb, {
      name: "ZZ Mcp MB",
      company: "ZZ",
      offer: "ISS",
      close_model: closeModel,
      client_partner: "zz mcp cp2",
    });
    assert.equal(mbClient.media_buyer, "ZZ mcp mb");
    assert.equal(mbClient.client_partner, "ZZ mcp cp2");
    ok("media buyer create_client: runs it, Client Partner by user name");
    const mbOptions = await listOptions(mb);
    assert.ok((mbOptions["client_partners"] as string[]).includes("ZZ mcp cp2"));
    ok("list_options for a media buyer includes Client Partners");
    // Launch dates as the client's Media Buyer.
    const today = String((await tx.unsafe("SELECT private.business_today()::text AS d"))[0]!["d"]);
    const shift = (days: number) =>
      new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const overdue = await updateClient(mb, mbClient.id, { expected_launch_date: shift(-4) });
    assert.equal(overdue.expected_launch_date, shift(-4));
    assert.equal(overdue.launch_status, "overdue");
    assert.equal(overdue.days_overdue, 4);
    ok("media buyer update_client expected_launch_date: overdue by 4 days");
    const changeEvent = (
      await tx.unsafe(
        `SELECT payload FROM public.activity_events WHERE client_id = $1 AND event_type = 'client.updated'
           AND payload->'changes' ? 'expected_launch_date'`,
        [mbClient.id],
      )
    )[0]!["payload"] as Row;
    const change = (changeEvent["changes"] as Row)["expected_launch_date"] as Row;
    assert.equal(change["from"], null);
    assert.equal(change["to"], shift(-4));
    assert.equal(typeof change["to_label"], "string");
    assert.equal(changeEvent["source"], "claude_connector");
    ok("expected date change logged with label and connector source");
    const scheduled = await updateClient(mb, mbClient.id, { launched_on: shift(7) });
    assert.equal(scheduled.launched_on, shift(7));
    assert.equal(scheduled.launch_status, "launched");
    assert.equal(scheduled.days_overdue, 0);
    ok("future launch date accepted (scheduled start): launched, not overdue");
    await rejects(
      updateClient(mb, mbClient.id, { launched_on: "2100-01-01" }),
      /The ads live date must be between 2020-01-01 and 2099-12-31\./,
      "launch date after 2099 refused",
    );
    const launched = await updateClient(mb, mbClient.id, { launched_on: shift(-1) });
    assert.equal(launched.launched_on, shift(-1));
    assert.equal(launched.launch_status, "launched");
    assert.equal(launched.days_overdue, 0);
    ok("media buyer sets launched_on: launched");
    const mbList = await listMyClients(mb);
    const listed = mbList.clients.find((c) => c.id === mbClient.id)!;
    assert.equal(listed.launch_status, "launched");
    assert.equal(listed.expected_launch_date, shift(-4));
    ok("list_my_clients includes the launch fields");
    const cleared = await updateClient(mb, mbClient.id, {
      launched_on: null,
      expected_launch_date: "",
    });
    assert.equal(cleared.launch_status, "no_date");
    ok("null and empty clear both dates: no_date");

    const cp2Sees = await listMyClients(cp2);
    assert.deepEqual(
      cp2Sees.clients.map((c) => c.id),
      [mbClient.id],
    );
    ok("the new client's Client Partner sees it");

    // previousPeriod: the Reports "Previous period" rule (src/lib/compare-periods.ts).
    const cases: [string, string, string, string, string][] = [
      ["full month", "2026-11-01", "2026-11-30", "2026-10-01", "2026-10-31"],
      ["full February", "2027-02-01", "2027-02-28", "2027-01-01", "2027-01-31"],
      ["full March after a short February", "2027-03-01", "2027-03-31", "2027-02-01", "2027-02-28"],
      ["leap February", "2028-02-01", "2028-02-29", "2028-01-01", "2028-01-31"],
      ["month to date (shape, not today)", "2026-12-01", "2026-12-07", "2026-11-01", "2026-11-07"],
      ["month to date clamped", "2027-03-01", "2027-03-30", "2027-02-01", "2027-02-28"],
      ["one day on the 1st", "2026-12-01", "2026-12-01", "2026-11-01", "2026-11-01"],
      ["other range", "2026-12-03", "2026-12-09", "2026-11-26", "2026-12-02"],
      ["across months", "2026-11-20", "2026-12-05", "2026-11-04", "2026-11-19"],
      [
        "starts on the 1st, ends next month",
        "2026-11-01",
        "2026-12-05",
        "2026-09-27",
        "2026-10-31",
      ],
    ];
    for (const [label, from, to, prevFrom, prevTo] of cases) {
      assert.deepEqual(previousPeriod(from, to), { from: prevFrom, to: prevTo }, label);
    }
    ok("previousPeriod: full month, month to date, other ranges");
    // Same answer as the Reports picker over every range in 2027-2028 starting on days 1-3
    // or 27-31 (month edges) with lengths 1-62.
    let compared = 0;
    for (let start = Date.UTC(2027, 0, 1); start < Date.UTC(2029, 0, 1); start += 86_400_000) {
      const from = new Date(start).toISOString().slice(0, 10);
      const dayOfMonth = Number(from.slice(8));
      if (dayOfMonth > 3 && dayOfMonth < 27) continue;
      for (let length = 1; length <= 62; length++) {
        const to = new Date(start + (length - 1) * 86_400_000).toISOString().slice(0, 10);
        assert.deepEqual(
          previousPeriod(from, to),
          comparisonRange({ from, to }, "previous_period"),
          `${from}..${to}`,
        );
        compared++;
      }
    }
    ok(`previousPeriod equals the Reports comparisonRange on ${compared} ranges`);

    // get_client_results. Throwaway reports on cp1's client, as the database owner:
    // a week, a one-day report inside it (overlap rule) and the week before. Dates avoid the
    // 1st so the week compares with the 7 days right before it.
    const report = (values: Row) => {
      const keys = Object.keys(values);
      return tx.unsafe(
        `INSERT INTO public.performance_reports (client_id, ${keys.map(ident).join(", ")})
         VALUES ($1, ${keys.map((_, i) => `$${i + 2}`).join(", ")})`,
        [created.id, ...keys.map((k) => values[k])],
      );
    };
    await report({
      period: "2026-10-02",
      period_end: "2026-10-08",
      spend: 700,
      impressions: 7000,
      clicks: 140,
      page_views: 70,
      leads: 14,
      booked_calls: 7,
      sales: 2,
      revenue: 5000,
    });
    await report({
      period: "2026-10-04",
      period_end: "2026-10-04",
      spend: 200,
      impressions: 2000,
      clicks: 30,
      leads: 4,
      booked_calls: 2,
    });
    await report({
      period: "2026-09-25",
      period_end: "2026-10-01",
      spend: 350,
      impressions: 5000,
      clicks: 100,
      page_views: 50,
      leads: 7,
      booked_calls: 3,
      sales: 1,
      revenue: 2000,
    });

    const week = await getClientResults(cp1, {
      client_id: created.id,
      from: "2026-10-02",
      to: "2026-10-08",
    });
    assert.deepEqual(week.period, { from: "2026-10-02", to: "2026-10-08", days: 7 });
    assert.deepEqual(week.previous_period, { from: "2026-09-25", to: "2026-10-01", days: 7 });
    ok("other range: previous period = same length right before (Oct 2-8 vs Sep 25-Oct 1)");
    assert.equal(week.client.name, "ZZ Mcp Jane");
    assert.deepEqual(week.reports_count, { current: 2, previous: 1 });
    assert.deepEqual(week.days_with_reports, { current: 7, previous: 7 });
    assert.equal(week.note, null);
    // The one-day report sits inside the week: the week still counts $700, not $900.
    assert.equal(week.metrics.spend.current, 700);
    assert.equal(week.metrics.spend.previous, 350);
    assert.equal(week.metrics.spend.change_pct, 100);
    ok("overlapping reports are not double counted (spend 700, previous 350, +100%)");

    const reference = (
      await cp1.db.rpc("performance_by_client", {
        p_from: "2026-10-02",
        p_to: "2026-10-08",
        p_compare_from: "2026-09-25",
        p_compare_to: "2026-10-01",
      })
    ).find((row) => String(row["client_id"]) === created.id)!;
    const toNum = (value: unknown) => (value === null ? null : Number(value));
    for (const key of Object.keys(RESULT_METRICS) as (keyof typeof RESULT_METRICS)[]) {
      assert.equal(week.metrics[key].current, toNum(reference[key]), `current ${key}`);
      assert.equal(week.metrics[key].previous, toNum(reference[`compare_${key}`]), `prev ${key}`);
    }
    assert.notEqual(week.metrics.roas.current, null);
    assert.notEqual(week.metrics.close_rate.current, null);
    ok("every metric matches performance_by_client (the Reports function) for both periods");

    const viewerSees = await getClientResults(viewer, {
      name: "zz mcp co 2",
      from: "2026-10-02",
      to: "2026-10-08",
    });
    assert.deepEqual(viewerSees.metrics, week.metrics);
    ok("client by company name; a viewer reads the same numbers");

    const partial = await getClientResults(cp1, {
      client_id: created.id,
      from: "2026-10-02",
      to: "2026-10-11",
    });
    assert.deepEqual(partial.previous_period, { from: "2026-09-22", to: "2026-10-01", days: 10 });
    assert.match(partial.note ?? "", /^Partial: reports cover 7 of 10 days between 2026-10-02/);
    assert.match(partial.note ?? "", /Previous period: Partial: reports cover 7 of 10 days/);
    ok(`partial period noted: ${partial.note}`);

    const empty = await getClientResults(cp1, {
      client_id: created.id,
      from: "2025-01-02",
      to: "2025-01-08",
    });
    assert.deepEqual(empty.reports_count, { current: 0, previous: 0 });
    for (const metric of Object.values(empty.metrics)) {
      assert.deepEqual(metric, { current: null, previous: null, change_pct: null });
    }
    assert.match(
      empty.note ?? "",
      /^No reports logged for ZZ Mcp Jane \(ZZ Mcp Co 2\) between 2025-01-02 and 2025-01-08\. Previous period: No reports logged for .* between 2024-12-26 and 2025-01-01\.$/,
    );
    ok(`no reports: null metrics, never zeros: ${empty.note}`);

    const firstWeek = await getClientResults(cp1, {
      client_id: created.id,
      from: "2026-09-25",
      to: "2026-10-01",
    });
    assert.equal(firstWeek.metrics.spend.current, 350);
    assert.equal(firstWeek.metrics.spend.previous, null);
    assert.equal(firstWeek.metrics.spend.change_pct, null);
    assert.match(firstWeek.note ?? "", /^Previous period: No reports logged for /);
    ok("data now, none before: previous null, change null");

    // Full month through the tool: October vs the full month of September (31 vs 30 days).
    const october = await getClientResults(cp1, {
      client_id: created.id,
      from: "2026-10-01",
      to: "2026-10-31",
    });
    assert.deepEqual(october.period, { from: "2026-10-01", to: "2026-10-31", days: 31 });
    assert.deepEqual(october.previous_period, { from: "2026-09-01", to: "2026-09-30", days: 30 });
    // The Oct 2-8 week (700) plus Oct 1 of the Sep 25-Oct 1 report (350 / 7 = 50).
    assert.equal(october.metrics.spend.current, 750);
    // Sep 25-30 of the Sep 25-Oct 1 report: 6/7 of 350.
    assert.equal(october.metrics.spend.previous, 300);
    assert.match(
      october.note ?? "",
      /^Partial: reports cover 8 of 31 days .* Previous period: Partial: reports cover 6 of 30 days/,
    );
    ok(`full month through the tool: Oct vs Sep 1-30: ${october.note}`);
    const octoberToDate = await getClientResults(cp1, {
      client_id: created.id,
      from: "2026-10-01",
      to: "2026-10-08",
    });
    assert.deepEqual(octoberToDate.previous_period, {
      from: "2026-09-01",
      to: "2026-09-08",
      days: 8,
    });
    ok("month-to-date shape through the tool: Oct 1-8 vs Sep 1-8");

    await rejects(
      getClientResults(cp2, { client_id: created.id, from: "2026-10-02", to: "2026-10-08" }),
      /^Client not found or not yours\.$/,
      "another CP cannot read results",
    );
    await rejects(
      getClientResults(cp2, { name: "ZZ Mcp Jane", from: "2026-10-02", to: "2026-10-08" }),
      /No client of yours matches/,
      "another CP cannot find the client by name",
    );
    await rejects(
      getClientResults(cp1, { client_id: created.id, to: "2026-10-07" }),
      /from is required \(YYYY-MM-DD\)\. Ask the user which period/,
      "period required",
    );
    await rejects(
      getClientResults(cp1, { client_id: created.id, from: "2026-02-30", to: "2026-03-07" }),
      /from must be a real date like 2027-01-05 \(YYYY-MM-DD\), got '2026-02-30'/,
      "impossible date refused",
    );
    await rejects(
      getClientResults(cp1, { client_id: created.id, from: "last week", to: "2026-03-07" }),
      /from must be a real date/,
      "free-text date refused",
    );
    await rejects(
      getClientResults(cp1, { client_id: created.id, from: "2026-10-07", to: "2026-10-01" }),
      /The period ends before it starts: from 2026-10-07 is after to 2026-10-01\./,
      "inverted period refused",
    );
    await rejects(
      getClientResults(cp1, { client_id: created.id, from: "2020-01-01", to: "2026-01-01" }),
      /The period is 2193 days long; the maximum is 731\./,
      "over-long period refused",
    );

    throw ROLLBACK;
  });
} catch (error) {
  if (error !== ROLLBACK) {
    failed = true;
    console.error("FAIL", error);
  }
}
await sql.end();
console.log(failed ? "FAILED (rolled back)" : "all checks passed (rolled back)");
process.exit(failed ? 1 : 0);
