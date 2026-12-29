/**
 * Media Buying Hub: reads daily campaign numbers from Meta and stores them in
 * meta_daily_insights, meta_imported_days and meta_connections (migration 0029). Read only
 * on Meta's side.
 *
 * POST /functions/v1/meta-sync, no body. Caller: an active admin or manager (user access
 * token in Authorization) or the holder of META_SYNC_SECRET (header x-meta-sync-secret).
 * Everyone else gets 401 or 403 before any work.
 *
 * Secrets: META_ACCESS_TOKEN and META_SYNC_SECRET come from Supabase Vault through
 * meta_sync_config() (migration 0030); `npm run meta:store-token` writes them.
 * Docs: docs/DATA_MODEL.md section 20. Logic: ./sync.ts and ./meta.ts.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createSupabaseContext } from "npm:@supabase/server@1.10.0";
import { createAdminClient } from "npm:@supabase/server@1.10.0/core";

import { createMetaClient } from "./meta.ts";
import { authorize, syncAll, type Connection, type SyncClient, type SyncStore } from "./sync.ts";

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
  return data as { access_token: string | null; sync_secret: string | null };
}

/** Service role: bypasses RLS. Call it only after authorize() said yes. */
function adminStore(admin: AdminClient): SyncStore {
  return {
    async listClients() {
      const { data, error } = await admin
        .from("client_overview")
        .select("client_id, ad_account_id")
        .eq("is_churned", false)
        .not("ad_account_id", "is", null)
        .order("client_id");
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

Deno.serve(async (req) => {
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

    const token = (await loadSecrets(admin)).access_token?.trim();
    if (!token) return json(503, { error: "The Meta token is not stored yet." });

    const clients = await syncAll({
      meta: createMetaClient({ token, fetch: (url, init) => fetch(url, init) }),
      store: adminStore(admin),
      log: (message, error) => console.error(message, error),
    });
    const failed = clients.filter((client) => !client.ok).length;
    return json(200, { synced: clients.length - failed, failed, clients });
  } catch (error) {
    console.error("meta-sync failed", error);
    return json(500, { error: "The sync could not run. See the function logs." });
  }
});
