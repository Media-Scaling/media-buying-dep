/**
 * Media Buying Hub: reads daily campaign numbers from Meta and stores them in
 * meta_daily_insights, meta_imported_days and meta_connections (migration 0029). Read only
 * on Meta's side.
 *
 * POST /functions/v1/meta-sync. No body syncs every client; { "client_id": "..." } only that
 * one; { "action": "accounts" } stores nothing and lists the ad accounts clients shared with the
 * Business Manager. The Ad account ID on the client's profile is the only link between a client
 * and an account. The database calls it every hour (migration 0032).
 * Caller: an active admin or manager (user access token in Authorization) or the holder
 * of META_SYNC_SECRET (header x-meta-sync-secret). Everyone else gets 401 or 403 before any
 * work. Browsers may call it only from the Hub's origins (CORS).
 *
 * Secrets: META_ACCESS_TOKEN, META_SYNC_SECRET and META_BUSINESS_ID come from Supabase Vault through
 * meta_sync_config() (migration 0030); `npm run meta:store-token` writes them.
 * Docs: docs/DATA_MODEL.md section 20. Logic: ./sync.ts and ./meta.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createSupabaseContext } from "npm:@supabase/server@1.10.0";
import { createAdminClient } from "npm:@supabase/server@1.10.0/core";

import { createMetaClient } from "./meta.ts";
import {
  accountOptions,
  authorize,
  corsHeaders,
  parseSyncRequest,
  syncAll,
  type Connection,
  type SyncClient,
  type SyncStore,
} from "./sync.ts";

/** Production and `npm run dev`. */
const APP_ORIGINS = [
  new URL(Deno.env.get("HUB_APP_URL") ?? "https://media-buying-dep-media-scaling.vercel.app")
    .origin,
  "http://localhost:8080",
];

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The caller's own profile, read with their token under RLS. Null when not signed in. */
async function loadProfile(req: Request) {
  const { data: context, error: authError } = await createSupabaseContext(req, { auth: "user" });
  if (authError || !context.userClaims?.id) return null;
  const { data, error } = await context.supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", context.userClaims.id)
    .maybeSingle();
  if (error) throw error;
  return data as { role: string; is_active: boolean } | null;
}

type AdminClient = ReturnType<typeof createAdminClient>;

async function loadSecrets(admin: AdminClient) {
  const { data, error } = await admin.rpc("meta_sync_config").single();
  if (error) throw error;
  return data as {
    access_token: string | null;
    sync_secret: string | null;
    business_id: string | null;
  };
}

/** Service role: bypasses RLS. Call it only after authorize() said yes. */
function adminStore(admin: AdminClient, clientId: string | null): SyncStore {
  return {
    async listClients() {
      let query = admin
        .from("client_overview")
        .select("client_id, ad_account_id")
        .eq("is_churned", false)
        .not("ad_account_id", "is", null);
      if (clientId !== null) query = query.eq("client_id", clientId);
      const { data, error } = await query.order("client_id");
      if (error) throw error;
      return (data as SyncClient[]).filter((client) => client.ad_account_id.trim() !== "");
    },
    async listConnections() {
      const { data, error } = await admin
        .from("meta_connections")
        .select("client_id, ad_account_id, last_success_at");
      if (error) throw error;
      return data as Connection[];
    },
    async saveConnection(update) {
      const { error } = await admin
        .from("meta_connections")
        .upsert(update, { onConflict: "client_id" });
      if (error) throw error;
    },
    async replaceInsights(client, window, rows) {
      const { data, error } = await admin.rpc("replace_meta_insights", {
        p_client_id: client.client_id,
        p_ad_account_id: client.ad_account_id,
        p_since: window.since,
        p_until: window.until,
        p_closed_through: window.closedThrough,
        p_rows: rows,
      });
      if (error) throw error;
      return Number(data);
    },
  };
}

/** Every client with an ad account, churned ones included: they still hold the account. */
async function listAccountUsers(admin: AdminClient): Promise<SyncClient[]> {
  const { data, error } = await admin
    .from("clients")
    .select("client_id:id, ad_account_id")
    .not("ad_account_id", "is", null)
    .order("id");
  if (error) throw error;
  return data as SyncClient[];
}

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  try {
    // Before authorize() the service role reads only the secret to compare with.
    const admin = createAdminClient();
    const givenSecret = req.headers.get("x-meta-sync-secret");
    const expected = givenSecret === null ? null : (await loadSecrets(admin)).sync_secret;
    const access = await authorize({
      givenSecret,
      expectedSecret: expected ?? undefined,
      loadProfile: () => loadProfile(req),
    });
    if (!access.ok) return json(access.status, { error: access.message });

    const request = parseSyncRequest(await req.text());
    if (!request.ok) return json(400, { error: request.message });

    const secrets = await loadSecrets(admin);
    const token = secrets.access_token?.trim();
    const businessId = secrets.business_id?.trim() ?? "";
    if (!token) return json(503, { error: "The Meta token is not stored yet." });

    const meta = createMetaClient({ token, fetch: (url, init) => fetch(url, init) });
    if (request.action === "accounts") {
      const [accounts, used] = await Promise.all([
        meta.listAccounts(businessId),
        listAccountUsers(admin),
      ]);
      if (!accounts.ok) return json(502, { error: accounts.error.message });
      return json(200, accountOptions(accounts.data, used));
    }

    const clients = await syncAll({
      meta,
      store: adminStore(admin, request.clientId),
      log: (message, error) => console.error(message, error),
    });
    if (request.clientId !== null && clients.length === 0) {
      return json(404, { error: "This client was not found, is churned or has no ad account ID." });
    }
    const failed = clients.filter((client) => !client.ok).length;
    return json(200, { synced: clients.length - failed, failed, clients });
  } catch (error) {
    console.error("meta-sync failed", error);
    return json(500, { error: "The sync could not run. See the function logs." });
  }
}

Deno.serve(async (req) => {
  const response =
    req.method === "OPTIONS" ? new Response(null, { status: 204 }) : await handle(req);
  const cors = corsHeaders(req.headers.get("origin"), APP_ORIGINS);
  for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
  return response;
});
