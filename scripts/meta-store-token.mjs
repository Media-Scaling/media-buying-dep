/**
 * Copies META_ACCESS_TOKEN and META_BUSINESS_ID from .env to Supabase Vault, where the meta-sync Edge Function
 * reads them (migrations 0030 and 0032). Run it again whenever a new token is created.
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
  const businessId = process.env["META_BUSINESS_ID"]?.trim() ?? "";
  if (!token || !url || !/^\d{1,20}$/.test(businessId)) {
    console.error("META_ACCESS_TOKEN, META_BUSINESS_ID and DATABASE_URL are needed in .env.");
    return 1;
  }
  const answer = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${businessId}/client_ad_accounts?limit=1`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    },
  ).then(
    (response) => response.json(),
    () => null,
  );
  if (!Array.isArray(answer?.data)) {
    console.error("This token cannot list the accounts clients shared. Nothing was stored.");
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
      await store("META_BUSINESS_ID", businessId, true);
      await store("META_SYNC_SECRET", randomBytes(32).toString("hex"), false);
    });
  } catch {
    // The database error is dropped on purpose: it may quote the values.
    console.error("The database refused the change. Nothing was stored.");
    return 1;
  } finally {
    await sql.end();
  }
  console.log(
    "Stored in Supabase Vault: META_ACCESS_TOKEN, META_BUSINESS_ID and META_SYNC_SECRET.",
  );
  return 0;
}

process.exitCode = await main();
