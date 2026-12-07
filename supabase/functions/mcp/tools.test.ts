/**
 * End-to-end test of the Claude connector tool handlers (tools.ts) against the real
 * database, inside one transaction that always rolls back. A Postgres-backed `Db` runs each
 * call as a throwaway user with `SET LOCAL ROLE authenticated` and JWT claims that carry an
 * OAuth client_id, as a connector request does, so RLS and the clients triggers apply.
 * No real row is modified.
 *
 * Run: node --experimental-strip-types supabase/functions/mcp/tools.test.ts
 * (needs DATABASE_URL in .env; migrations 0023 and 0024 must be applied).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  createClient,
  DbError,
  getClient,
  listMyClients,
  listOptions,
  loadCaller,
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
      niche: niche.toUpperCase(),
      ticket: "$5,000.00",
      monthly_ad_budget: 10000,
      onboarding_form: "missing info",
      expected_launch_date: " 2099-01-05 ",
    });
    assert.equal(created.name, "ZZ Mcp Jane");
    assert.equal(created.offer, "VSS");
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
      createClient(cp1, { name: "zz mcp jane", company: "zz mcp co", offer: "OSS" }),
      /already exists/,
      "duplicate refused",
    );
    await rejects(
      createClient(cp1, { name: "ZZ Mcp X", company: "ZZ", offer: "OSS", niche: "Nope" }),
      /Niche 'Nope' not found\. Options: /,
      "unknown niche lists options",
    );
    await rejects(
      createClient(cp1, { name: "ZZ Mcp X", company: "", offer: "" }),
      /Fill in Company, Offer/,
      "missing required fields",
    );
    await rejects(
      createClient(cp1, { name: "ZZ Mcp X", company: "ZZ", offer: "OSS", ticket: "lots" }),
      /Ticket must be an amount/,
      "bad amount",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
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
        expected_launch_date: "2027-02-30",
      }),
      /Expected launch date must be a real date like 2027-01-05 \(YYYY-MM-DD\), got '2027-02-30'/,
      "impossible date refused",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        expected_launch_date: "next friday",
      }),
      /Expected launch date must be a real date/,
      "free-text date refused",
    );
    await rejects(
      createClient(cp1, {
        name: "ZZ Mcp X",
        company: "ZZ",
        offer: "OSS",
        launched_on: "2026-01-01",
      } as never),
      /Unknown field\(s\): launched_on/,
      "create_client does not take launched_on",
    );
    await rejects(
      createClient(viewer, { name: "ZZ Mcp V", company: "ZZ", offer: "OSS" }),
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
      /Not allowed for your role: Only Media Buyers and above can change the expected launch date\./,
      "CP cannot change the expected launch date",
    );
    await rejects(
      updateClient(cp1, created.id, { launched_on: "2026-01-01" }),
      /Not allowed for your role: Only Media Buyers and above can set the launch date\./,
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
      createClient(mb, { name: "ZZ Mcp MB", company: "ZZ", offer: "ISS" }),
      /Fill in Client Partner/,
      "media buyer must give a Client Partner",
    );
    const mbClient = await createClient(mb, {
      name: "ZZ Mcp MB",
      company: "ZZ",
      offer: "ISS",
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
      /The launch date must be between 2020-01-01 and 2099-12-31\./,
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
