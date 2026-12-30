/**
 * Copies META_ACCESS_TOKEN from .env to Supabase Vault, where the meta-sync Edge Function
 * reads it (migration 0030). Run it again whenever a new token is created.
 *
 *   npm run meta:store-token
 *
 * Asks Meta first whether the token works, so a bad paste never replaces a good token. Creates
 * META_SYNC_SECRET (random) the first time. Never prints a secret.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

import { GRAPH_VERSION } from "../supabase/functions/meta-sync/meta.ts";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

async function main() {
  const token = process.env["META_ACCESS_TOKEN"]?.trim();
  const url = process.env["DATABASE_URL"];
  if (!token || !url) {
    console.error("META_ACCESS_TOKEN and DATABASE_URL are needed in .env.");
    return 1;
  }
  const answer = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/me/permissions`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  }).then(
    (response) => response.json(),
    () => null,
  );
  const canRead = answer?.data?.some(
    (item) => item.permission === "ads_read" && item.status === "granted",
  );
  if (!canRead) {
    console.error("Meta did not accept this token with ads_read. Nothing was stored.");
    return 1;
  }

  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15 });
  try {
    await sql.begin(async (tx) => {
      const store = async (name, value, replace) => {
        const [found] = await tx`SELECT id FROM vault.secrets WHERE name = ${name}`;
        if (!found) await tx`SELECT vault.create_secret(${value}, ${name})`;
        else if (replace) await tx`SELECT vault.update_secret(${found.id}, ${value})`;
      };
      await store("META_ACCESS_TOKEN", token, true);
      await store("META_SYNC_SECRET", randomBytes(32).toString("hex"), false);
    });
  } catch {
    // The database error is dropped on purpose: it may quote the values.
    console.error("The database refused the change. Nothing was stored.");
    return 1;
  } finally {
    await sql.end();
  }
  console.log("Stored in Supabase Vault: META_ACCESS_TOKEN and META_SYNC_SECRET.");
  return 0;
}

process.exitCode = await main();
