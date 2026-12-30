/**
 * Sync logic of the `meta-sync` Edge Function. Runtime-neutral like ./meta.ts: the database
 * is behind `SyncStore`, so the Node test runs it with fakes.
 */
import {
  normalizeAccountId,
  type DailyInsight,
  type MetaAccount,
  type MetaClient,
  type MetaError,
} from "./meta.ts";

/** Meta can still change a day for 28 days, so every sync reads them again. */
export const RESYNC_DAYS = 28;
/** Days read the first time, and the most any sync reads. */
export const FIRST_SYNC_DAYS = 90;
/** Accounts read at the same time. */
export const PARALLEL_ACCOUNTS = 4;

export type SyncClient = { client_id: string; ad_account_id: string };

export type Connection = {
  client_id: string;
  ad_account_id: string;
  last_success_at: string | null;
};

/** Columns written to meta_connections. Columns left out keep their value. */
export type ConnectionUpdate = {
  client_id: string;
  ad_account_id: string;
  status: "connected" | "error";
  last_error: string | null;
  last_attempt_at: string;
  last_success_at?: string | null;
  account_name?: string | null;
  currency?: string | null;
  timezone_name?: string | null;
  lead_action_type?: null;
  purchase_action_type?: null;
};

/** Days read in one sync. closedThrough = the last day already over in the account's zone. */
export type SyncWindow = { since: string; until: string; closedThrough: string };

export interface SyncStore {
  /** Clients that are not churned and have an ad account ID. */
  listClients(): Promise<SyncClient[]>;
  listConnections(): Promise<Connection[]>;
  saveConnection(update: ConnectionUpdate): Promise<void>;
  /**
   * Calls replace_meta_insights: stores the rows and marks every day of the window as
   * imported, in one transaction. Only for a complete read. Returns the rows stored.
   */
  replaceInsights(client: SyncClient, window: SyncWindow, rows: DailyInsight[]): Promise<number>;
}

/** Sent when the ad account changed: the events chosen for the old one may not exist here. */
const FORGET_EVENTS = { lead_action_type: null, purchase_action_type: null } as const;

export type ClientResult =
  | {
      client_id: string;
      ad_account_id: string;
      ok: true;
      since: string;
      until: string;
      rows: number;
    }
  | { client_id: string; ad_account_id: string; ok: false; error: string };

const DAY_MS = 86_400_000;

function addDays(day: string, amount: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY_MS).toISOString().slice(0, 10);
}

/** The calendar day of an instant in a time zone. Throws when the zone is unknown. */
export function dayInTimeZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * First sync of an account: 90 days. After that: 28 days, plus the days since the last
 * success, so a sync that was down for a while leaves no hole (up to 90 days).
 */
export function syncWindow(now: Date, timeZone: string, lastSuccessAt: string | null): SyncWindow {
  const until = dayInTimeZone(now, timeZone);
  let days = FIRST_SYNC_DAYS;
  if (lastSuccessAt !== null) {
    const last = dayInTimeZone(new Date(lastSuccessAt), timeZone);
    const missed = Math.max(0, Math.round((Date.parse(until) - Date.parse(last)) / DAY_MS));
    days = Math.min(FIRST_SYNC_DAYS, RESYNC_DAYS + missed);
  }
  return { since: addDays(until, 1 - days), until, closedThrough: addDays(until, -1) };
}

function isTimeZone(value: string | null): value is string {
  if (value === null) return false;
  try {
    dayInTimeZone(new Date(0), value);
    return true;
  } catch {
    return false;
  }
}

/** Syncs every client, a few at a time. One client failing never stops the others. */
export async function syncAll(deps: {
  meta: MetaClient;
  store: SyncStore;
  now?: () => Date;
  /** Server log for database failures. Never receives the token. */
  log?: (message: string, error: unknown) => void;
}): Promise<ClientResult[]> {
  const { meta, store } = deps;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});

  const clients = await store.listClients();
  const connections = new Map((await store.listConnections()).map((c) => [c.client_id, c]));
  /** Token or shared limit failure: the accounts not read yet get it without calling Meta. */
  let blocked: MetaError | null = null;
  /** Read through a function: another account may set it during any await. */
  const stopped = (): MetaError | null => blocked;

  const syncOne = async ({
    client_id,
    ad_account_id: typedId,
  }: SyncClient): Promise<ClientResult> => {
    const id = normalizeAccountId(typedId);
    const accountId = id.ok ? id.data : typedId.trim();
    const attemptedAt = now().toISOString();
    const known = connections.get(client_id);
    const sameAccount = known?.ad_account_id === accountId;

    const fail = async (error: string, account?: MetaAccount): Promise<ClientResult> => {
      try {
        await store.saveConnection({
          client_id,
          ad_account_id: accountId,
          status: "error",
          last_error: error,
          last_attempt_at: attemptedAt,
          // A new account must not keep the details of the old one.
          ...(account || !sameAccount
            ? {
                account_name: account?.name ?? null,
                currency: account?.currency ?? null,
                timezone_name: account?.timezone_name ?? null,
              }
            : {}),
          ...(sameAccount ? {} : { last_success_at: null, ...FORGET_EVENTS }),
        });
      } catch (saveError) {
        log(`meta-sync: could not save the error of client ${client_id}`, saveError);
      }
      return { client_id, ad_account_id: accountId, ok: false, error };
    };

    try {
      if (!id.ok) {
        return await fail(id.error.message);
      }
      let stop = stopped();
      if (stop) return await fail(stop.message);
      const account = await meta.getAccount(accountId);
      if (!account.ok) {
        if (account.error.affectsAllAccounts) blocked = account.error;
        return await fail(account.error.message);
      }
      const timeZone = account.data.timezone_name;
      if (!isTimeZone(timeZone)) {
        // Without the zone we cannot tell which days are over, so nothing is imported.
        return await fail("Meta did not send a usable time zone for this account.", account.data);
      }
      stop = stopped();
      if (stop) return await fail(stop.message, account.data);
      // Taken before the read: a day that ends during the read still counts as open.
      const window = syncWindow(
        now(),
        timeZone,
        sameAccount ? (known?.last_success_at ?? null) : null,
      );
      const insights = await meta.getDailyInsights(accountId, window.since, window.until);
      if (!insights.ok) {
        if (insights.error.affectsAllAccounts) blocked = insights.error;
        return await fail(insights.error.message, account.data);
      }
      const rows = await store.replaceInsights(
        { client_id, ad_account_id: accountId },
        window,
        insights.data,
      );
      await store.saveConnection({
        client_id,
        ad_account_id: accountId,
        status: "connected",
        last_error: null,
        last_attempt_at: attemptedAt,
        last_success_at: attemptedAt,
        account_name: account.data.name,
        currency: account.data.currency,
        timezone_name: timeZone,
        ...(sameAccount ? {} : FORGET_EVENTS),
      });
      return {
        client_id,
        ad_account_id: accountId,
        ok: true,
        since: window.since,
        until: window.until,
        rows,
      };
    } catch (error) {
      log(`meta-sync: client ${client_id} failed`, error);
      return await fail("The Hub could not save this account's data. The next sync tries again.");
    }
  };

  // Each worker takes the next client; results keep the order of the clients.
  const results = new Array<ClientResult>(clients.length);
  let next = 0;
  const worker = async () => {
    while (next < clients.length) {
      const index = next++;
      results[index] = await syncOne(clients[index]!);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_ACCOUNTS }, worker));
  return results;
}

export type AccountOption = {
  ad_account_id: string;
  name: string | null;
  currency: string | null;
  timezone_name: string | null;
  /** The Hub client already using the account. */
  client_id: string | null;
};

/** The accounts the token can read, with the client that already uses each one. */
export function accountOptions(accounts: MetaAccount[], clients: SyncClient[]): AccountOption[] {
  const usedBy = new Map<string, string>();
  for (const client of clients) {
    const id = normalizeAccountId(client.ad_account_id);
    if (id.ok && !usedBy.has(id.data)) usedBy.set(id.data, client.client_id);
  }
  return accounts.map(({ id, name, currency, timezone_name }) => ({
    ad_account_id: id,
    name,
    currency,
    timezone_name,
    client_id: usedBy.get(id) ?? null,
  }));
}

/** Compares two secrets in constant time (digests first, so length does not leak either). */
export async function secretsMatch(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

export type Access = { ok: true } | { ok: false; status: 401 | 403; message: string };

/**
 * Who may start a sync: the holder of META_SYNC_SECRET, or a signed-in active admin or
 * manager. A wrong secret is refused even with a valid user token.
 */
export async function authorize(input: {
  givenSecret: string | null;
  expectedSecret: string | undefined;
  /** Profile of the verified caller, read as that user. Null when there is no valid token. */
  loadProfile: () => Promise<{ role: string; is_active: boolean } | null>;
}): Promise<Access> {
  if (input.givenSecret !== null) {
    if (input.expectedSecret && (await secretsMatch(input.givenSecret, input.expectedSecret))) {
      return { ok: true };
    }
    return { ok: false, status: 401, message: "Not signed in or wrong secret." };
  }
  const profile = await input.loadProfile();
  if (!profile) return { ok: false, status: 401, message: "Not signed in or wrong secret." };
  if (!profile.is_active || (profile.role !== "admin" && profile.role !== "manager")) {
    return { ok: false, status: 403, message: "Only active admins and managers can sync Meta." };
  }
  return { ok: true };
}

export type SyncRequest =
  | { ok: true; action: "sync"; /** Null = every client. */ clientId: string | null }
  | { ok: true; action: "accounts" }
  | { ok: false; message: string };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Optional JSON body: nothing or {} syncs every client, { client_id } only that one, and
 * { action: "accounts" } lists the ad accounts. Anything unknown is refused, so a mistake
 * never turns into a full sync.
 */
export function parseSyncRequest(body: string): SyncRequest {
  if (body.trim() === "") return { ok: true, action: "sync", clientId: null };
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return { ok: false, message: "The body must be JSON." };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: "The body must be a JSON object." };
  }
  if ("action" in value) {
    if (value.action === "accounts") return { ok: true, action: "accounts" };
    return { ok: false, message: "Unknown action." };
  }
  if (!("client_id" in value)) return { ok: true, action: "sync", clientId: null };
  const { client_id: clientId } = value;
  if (typeof clientId !== "string" || !UUID.test(clientId)) {
    return { ok: false, message: "client_id must be a client id." };
  }
  return { ok: true, action: "sync", clientId };
}

/** CORS headers for a browser call. Only the Hub's own origins may read the answer. */
export function corsHeaders(
  origin: string | null,
  allowedOrigins: readonly string[],
): Record<string, string> {
  if (origin === null || !allowedOrigins.includes(origin)) return { Vary: "Origin" };
  return {
    Vary: "Origin",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    // The headers @supabase/supabase-js may send (its own cors.ts lists them).
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
    "Access-Control-Max-Age": "3600",
  };
}
