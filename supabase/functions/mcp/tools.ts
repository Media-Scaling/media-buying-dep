/**
 * Tool logic of the Claude connector (MCP server). Runtime-neutral: no Deno or npm imports,
 * so it runs in the Edge Function and in the Node test (tools.test.ts).
 *
 * Every read and write goes through `Db`, which the Edge Function backs with a Supabase
 * client scoped to the caller's own access token. RLS and the clients triggers
 * (trg_05_protect_managed_client_fields and the others) decide what each role may do; the
 * checks here only turn input into clear, fixable messages for Claude.
 */

export type Row = Record<string, unknown>;

export type SelectOptions = {
  /** column = value */
  eq?: Record<string, string | boolean>;
  /** column IS NULL */
  isNull?: string[];
  /** ascending order by this column */
  order?: string;
};

/** The few database operations the tools need. Implementations throw DbError. */
export interface Db {
  select(table: string, columns: string, options?: SelectOptions): Promise<Row[]>;
  /** Inserts one row and returns its id. */
  insert(table: string, values: Row): Promise<string>;
  /** Updates the row with this id and returns how many rows changed (0 or 1). */
  update(table: string, id: string, values: Row): Promise<number>;
  /** Calls a public database function with named arguments and returns its rows. */
  rpc(fn: string, args: Row): Promise<Row[]>;
}

export class DbError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** An error Claude can act on: the message says what was wrong and how to fix it. */
export class ToolError extends Error {}

export type Role = "admin" | "manager" | "media_buyer" | "client_partner" | "viewer";
export type Caller = { id: string; role: Role; fullName: string | null; email: string | null };

export const OFFERS = ["OSS", "VSS", "ISS"] as const;
export const ONBOARDING_FORMS = ["Filled", "Sent", "Missing Info"] as const;

const DEFAULT_APP_URL = "https://media-buying-dep-media-scaling.vercel.app";
const NOT_FOUND = "Client not found or not yours.";
const DUPLICATE = "A client with this name and company already exists.";
const CLOSE_MODEL_REQUIRED = "Choose a close model. It decides the client's checklist.";
const CLOSE_MODEL_NOT_CLEARED = "The close model can't be cleared.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ROLE_LABEL: Record<Role, string> = {
  admin: "Admin",
  manager: "Manager",
  media_buyer: "Media Buyer",
  client_partner: "Client Partner",
  viewer: "Viewer",
};

// ---------------------------------------------------------------------------
// Caller
// ---------------------------------------------------------------------------

/** The signed-in Hub user behind the access token. */
export async function loadCaller(db: Db, userId: string | null | undefined): Promise<Caller> {
  if (!userId)
    throw new ToolError("You are not signed in. Reconnect the Media Buying Hub connector.");
  const rows = await db.select("profiles", "id, full_name, email, role, is_active", {
    eq: { id: userId },
  });
  const row = rows[0];
  if (!row)
    throw new ToolError("Your Hub user was not found. Sign in to the Hub once, then retry.");
  if (row["is_active"] !== true) {
    throw new ToolError("Your Hub user is deactivated. Ask a Hub admin to restore it.");
  }
  return {
    id: String(row["id"]),
    role: String(row["role"]) as Role,
    fullName: (row["full_name"] as string | null) ?? null,
    email: (row["email"] as string | null) ?? null,
  };
}

function requireWriter(caller: Caller) {
  if (caller.role === "viewer") {
    throw new ToolError(
      "Not allowed for your role: Viewers can only read. Ask a Hub admin for the Client Partner role.",
    );
  }
}

// ---------------------------------------------------------------------------
// Lists (niches, close models, CRMs, statuses, Client Partners)
// ---------------------------------------------------------------------------

type Option = { id: string; name: string };

function normalize(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

async function activeList(db: Db, table: "niches" | "close_models" | "crms"): Promise<Option[]> {
  const rows = await db.select(table, "id, name", { isNull: ["archived_at"], order: "sort_order" });
  return rows.map((row) => ({ id: String(row["id"]), name: String(row["name"]) }));
}

async function activeStatuses(db: Db): Promise<Option[]> {
  const rows = await db.select("client_statuses", "id, name", {
    eq: { is_active: true },
    order: "display_order",
  });
  return rows.map((row) => ({ id: String(row["id"]), name: String(row["name"]) }));
}

/** Client Partner choices for admins, managers and media buyers: list entries and CP users. */
async function clientPartnerChoices(db: Db) {
  const entries = (
    await db.select("client_partners", "id, name, profile_id", {
      isNull: ["archived_at"],
      order: "sort_order",
    })
  ).map((row) => ({
    id: String(row["id"]),
    name: String(row["name"]),
    profileId: (row["profile_id"] as string | null) ?? null,
  }));
  const users = (
    await db.select("profiles", "id, full_name, email", {
      eq: { role: "client_partner", is_active: true },
      order: "full_name",
    })
  ).map((row) => ({
    id: String(row["id"]),
    name: String(row["full_name"] ?? row["email"] ?? ""),
    email: String(row["email"] ?? ""),
  }));
  return { entries, users };
}

function pick(options: Option[], value: string, label: string): Option {
  const wanted = normalize(value);
  const found = options.find((option) => normalize(option.name) === wanted);
  if (found) return found;
  const names = options.map((option) => option.name).join(", ") || "none";
  throw new ToolError(`${label} '${value.trim()}' not found. Options: ${names}.`);
}

// ---------------------------------------------------------------------------
// Field parsing
// ---------------------------------------------------------------------------

/** Detail fields the connector can write, by input key. Order = output order. */
const FIELD_LABELS = {
  name: "Name",
  company: "Company",
  offer: "Offer",
  niche: "Niche",
  ticket: "Ticket",
  close_model: "Close model",
  crm: "CRM",
  monthly_ad_budget: "Monthly ad budget",
  ad_account_id: "Ad account ID",
  onboarding_form: "Onboarding form",
  status: "Status",
  links: "Links",
  expected_launch_date: "Expected ads launch",
  launched_on: "Ads live since",
} as const;

type FieldKey = keyof typeof FIELD_LABELS;

const FIELD_ALIASES: Record<string, FieldKey> = { business: "company" };

/** Fields that exist on a client but are not writable through the connector. */
const BLOCKED_FIELDS: Record<string, string> = {
  stage: "Stage",
  phase: "Stage",
  media_buyer: "Media Buyer",
  assigned_am_id: "Media Buyer",
  client_partner: "Client Partner",
  client_partner_id: "Client Partner",
  client_partner_user_id: "Client Partner",
  requirements: "Requirements",
};

function fieldKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function text(value: unknown, label: string, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" && typeof value !== "number") {
    throw new ToolError(`${label} must be text.`);
  }
  const result = String(value).trim();
  if (result.length > max) throw new ToolError(`${label} is too long (max ${max} characters).`);
  return result === "" ? null : result;
}

function requiredText(value: unknown, label: string, max: number): string {
  const result = text(value, label, max);
  if (!result) throw new ToolError(`${label} is required and cannot be empty.`);
  return result;
}

/** Accepts 5000, "5000", "$5,000.00". Empty or null clears the amount. */
export function parseAmount(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      throw new ToolError(`${label} must be zero or a positive amount.`);
    }
    return value;
  }
  if (typeof value !== "string") throw new ToolError(`${label} must be an amount like 5000.`);
  const raw = value.trim().replace(/[$,\s]/g, "");
  if (raw === "") return null;
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new ToolError(
      `${label} must be an amount like 5000 or "$5,000.00" (USD), got '${value}'.`,
    );
  }
  return Number(raw);
}

/**
 * Accepts a calendar date as YYYY-MM-DD. Empty or null clears it. Who may set it, and the
 * allowed range, is decided by the database (trg_07_client_launch_dates, migration 0024).
 */
export function parseDate(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new ToolError(`${label} must be a date like 2027-01-05 (YYYY-MM-DD).`);
  }
  const raw = value.trim();
  if (raw === "") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const date = match ? new Date(Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!)) : null;
  if (!date || date.toISOString().slice(0, 10) !== raw) {
    throw new ToolError(
      `${label} must be a real date like 2027-01-05 (YYYY-MM-DD), got '${value}'.`,
    );
  }
  return raw;
}

function enumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T | null {
  const result = text(value, label, 100);
  if (result === null) return null;
  const found = allowed.find((item) => normalize(item) === normalize(result));
  if (!found)
    throw new ToolError(`${label} '${result}' not found. Options: ${allowed.join(", ")}.`);
  return found;
}

/**
 * Turns connector fields into a clients payload, resolving names to ids.
 * `null` or "" clears an optional field. Lists are loaded only when needed.
 */
async function detailsPayload(db: Db, fields: Partial<Record<FieldKey, unknown>>): Promise<Row> {
  const payload: Row = {};
  for (const key of Object.keys(fields) as FieldKey[]) {
    const value = fields[key];
    const label = FIELD_LABELS[key];
    switch (key) {
      case "name":
        payload["name"] = requiredText(value, label, 200);
        break;
      case "company":
        payload["business"] = requiredText(value, label, 200);
        break;
      case "offer": {
        const offer = enumValue(value, OFFERS, label);
        if (!offer) throw new ToolError("Offer is required. Options: OSS, VSS, ISS.");
        payload["offer"] = offer;
        break;
      }
      case "onboarding_form":
        payload["onboarding_form"] = enumValue(value, ONBOARDING_FORMS, label);
        break;
      case "ticket":
      case "monthly_ad_budget":
        payload[key] = parseAmount(value, label);
        break;
      case "ad_account_id":
        payload["ad_account_id"] = text(value, label, 200);
        break;
      case "links":
        payload["links"] = text(value, label, 5000);
        break;
      case "expected_launch_date":
      case "launched_on":
        payload[key] = parseDate(value, label);
        break;
      case "niche": {
        const name = text(value, label, 200);
        payload["niche_id"] = name ? pick(await activeList(db, "niches"), name, label).id : null;
        break;
      }
      case "close_model": {
        // Required on create and never cleared (0027): it decides the client's checklist.
        const name = text(value, label, 200);
        if (!name) throw new ToolError(CLOSE_MODEL_NOT_CLEARED);
        payload["close_model_id"] = pick(await activeList(db, "close_models"), name, label).id;
        break;
      }
      case "crm": {
        const name = text(value, label, 200);
        payload["crm_id"] = name ? pick(await activeList(db, "crms"), name, label).id : null;
        break;
      }
      case "status": {
        const name = text(value, label, 200);
        if (!name) throw new ToolError("Status cannot be empty.");
        payload["status_id"] = pick(await activeStatuses(db), name, label).id;
        break;
      }
    }
  }
  return payload;
}

/** Splits free-form input into known fields, rejecting blocked and unknown keys. */
function readFields(input: Row, allowed: readonly FieldKey[]): Partial<Record<FieldKey, unknown>> {
  const fields: Partial<Record<FieldKey, unknown>> = {};
  const unknown: string[] = [];
  for (const [rawKey, value] of Object.entries(input)) {
    if (value === undefined) continue;
    const key = fieldKey(rawKey);
    const canonical = (FIELD_ALIASES[key] ?? key) as FieldKey;
    if (BLOCKED_FIELDS[key]) {
      throw new ToolError(
        `Not allowed for your role: ${BLOCKED_FIELDS[key]}. It cannot be changed through the connector; the Media Buying team changes it in the Hub.`,
      );
    }
    if (!allowed.includes(canonical)) {
      unknown.push(rawKey);
      continue;
    }
    fields[canonical] = value;
  }
  if (unknown.length > 0) {
    throw new ToolError(
      `Unknown field(s): ${unknown.join(", ")}. Fields you can set: ${allowed.join(", ")}.`,
    );
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Database errors
// ---------------------------------------------------------------------------

/** Turns a database error into a message Claude can act on. */
export function explainDbError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (!(error instanceof DbError)) {
    return new ToolError(
      `Unexpected error: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const message = error.message ?? "";
  if (error.code === "23505" && message.includes("clients_identity_unique")) {
    return new ToolError(DUPLICATE);
  }
  if (error.code === "42501") {
    if (/row-level security/i.test(message)) {
      return new ToolError("Not allowed for your role: you can only change your own clients.");
    }
    return new ToolError(`Not allowed for your role: ${message}`);
  }
  if (["23514", "23503", "23502", "22P02", "22003", "22023", "P0002"].includes(error.code)) {
    return new ToolError(message);
  }
  return new ToolError(`Database error (${error.code}): ${message}`);
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const OVERVIEW_COLUMNS =
  "client_id, name, business, offer, niche_name, ticket, close_model_name, crm_name, " +
  "monthly_ad_budget, ad_account_id, onboarding_form, status_name, phase, client_partner, " +
  "assigned_am_id, links, last_update, created_at, expected_launch_date, launched_on, " +
  "launch_status, days_overdue";

export type ClientSummary = {
  id: string;
  name: string;
  company: string | null;
  status: string | null;
  stage: string | null;
  client_partner: string | null;
  media_buyer: string | null;
  last_update: string | null;
  /** YYYY-MM-DD or null: expected ads launch, the day the ads should go live. */
  expected_launch_date: string | null;
  /**
   * YYYY-MM-DD or null: ads live since, the day the ads went live (left Go live) or are
   * scheduled to start.
   */
  launched_on: string | null;
  /**
   * Ads launch status: launched (ads live) | overdue (ads launch overdue) | on_track |
   * no_date (no ads launch date). From client_overview, migration 0024.
   */
  launch_status: string | null;
  days_overdue: number;
};

export type ClientDetails = ClientSummary & {
  offer: string | null;
  niche: string | null;
  ticket: number | null;
  close_model: string | null;
  crm: string | null;
  monthly_ad_budget: number | null;
  ad_account_id: string | null;
  onboarding_form: string | null;
  links: string | null;
  created_at: string | null;
  hub_url: string;
};

function str(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function num(value: unknown): number | null {
  return value === null || value === undefined || value === "" ? null : Number(value);
}

/** A date column as YYYY-MM-DD (supabase-js returns a string; postgres.js a Date at UTC midnight). */
function day(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

async function mediaBuyerNames(db: Db): Promise<Map<string, string>> {
  const rows = await db.select("profiles", "id, full_name, email");
  return new Map(rows.map((row) => [String(row["id"]), String(row["full_name"] ?? row["email"])]));
}

function summary(row: Row, buyers: Map<string, string>): ClientSummary {
  const buyerId = str(row["assigned_am_id"]);
  return {
    id: String(row["client_id"]),
    name: String(row["name"]),
    company: str(row["business"]),
    status: str(row["status_name"]),
    stage: str(row["phase"]),
    client_partner: str(row["client_partner"]),
    media_buyer: buyerId ? (buyers.get(buyerId) ?? null) : null,
    last_update: str(row["last_update"]),
    expected_launch_date: day(row["expected_launch_date"]),
    launched_on: day(row["launched_on"]),
    launch_status: str(row["launch_status"]),
    days_overdue: num(row["days_overdue"]) ?? 0,
  };
}

function details(row: Row, buyers: Map<string, string>, appUrl: string): ClientDetails {
  const base = summary(row, buyers);
  return {
    ...base,
    offer: str(row["offer"]),
    niche: str(row["niche_name"]),
    ticket: num(row["ticket"]),
    close_model: str(row["close_model_name"]),
    crm: str(row["crm_name"]),
    monthly_ad_budget: num(row["monthly_ad_budget"]),
    ad_account_id: str(row["ad_account_id"]),
    onboarding_form: str(row["onboarding_form"]),
    links: str(row["links"]),
    created_at: str(row["created_at"]),
    hub_url: `${appUrl.replace(/\/$/, "")}/clients/${base.id}`,
  };
}

async function clientById(db: Db, id: string, appUrl: string): Promise<ClientDetails | null> {
  const rows = await db.select("client_overview", OVERVIEW_COLUMNS, { eq: { client_id: id } });
  const row = rows[0];
  if (!row) return null;
  return details(row, await mediaBuyerNames(db), appUrl);
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export type ToolContext = { db: Db; caller: Caller; appUrl?: string };

/** list_my_clients: the clients the caller can see (RLS scopes it per role). */
export async function listMyClients(ctx: ToolContext, search?: string | null) {
  const rows = await ctx.db.select("client_overview", OVERVIEW_COLUMNS, { order: "name" });
  const term = search ? normalize(search) : "";
  const matching = term
    ? rows.filter((row) =>
        [row["name"], row["business"]].some((value) =>
          normalize(String(value ?? "")).includes(term),
        ),
      )
    : rows;
  const buyers = await mediaBuyerNames(ctx.db);
  return {
    you: { name: ctx.caller.fullName, role: ROLE_LABEL[ctx.caller.role] },
    count: matching.length,
    clients: matching.map((row) => summary(row, buyers)),
  };
}

type ClientRef = { id: string; name: string; company: string | null };
type ClientInput = { client_id?: string | null; name?: string | null };

/**
 * Finds one client the caller can see, by id or by a name/company that matches exactly one
 * client. Used by get_client and get_client_results.
 */
async function resolveClient(db: Db, input: ClientInput): Promise<ClientRef> {
  const ref = (row: Row): ClientRef => ({
    id: String(row["client_id"]),
    name: String(row["name"]),
    company: str(row["business"]),
  });
  const id = input.client_id?.trim();
  if (id) {
    if (!UUID.test(id)) throw new ToolError("client_id must be a client id from list_my_clients.");
    const rows = await db.select("client_overview", "client_id, name, business", {
      eq: { client_id: id },
    });
    if (!rows[0]) throw new ToolError(NOT_FOUND);
    return ref(rows[0]);
  }
  const name = input.name?.trim();
  if (!name) throw new ToolError("Give client_id or name.");
  const rows = await db.select("client_overview", "client_id, name, business", {
    order: "name",
  });
  const wanted = normalize(name);
  const exact = rows.filter(
    (row) =>
      normalize(String(row["name"] ?? "")) === wanted ||
      normalize(String(row["business"] ?? "")) === wanted,
  );
  const matches =
    exact.length > 0
      ? exact
      : rows.filter((row) =>
          [row["name"], row["business"]].some((value) =>
            normalize(String(value ?? "")).includes(wanted),
          ),
        );
  if (matches.length === 0) throw new ToolError(`No client of yours matches '${name}'.`);
  if (matches.length > 1) {
    const list = matches
      .map((row) => `${row["name"]} (${row["business"] ?? "no company"}): ${row["client_id"]}`)
      .join("; ");
    throw new ToolError(`More than one client matches '${name}'. Retry with client_id: ${list}.`);
  }
  return ref(matches[0]!);
}

/** get_client: one client by id, or by name/company when the match is unique. */
export async function getClient(ctx: ToolContext, input: ClientInput) {
  const { id } = await resolveClient(ctx.db, input);
  const client = await clientById(ctx.db, id, ctx.appUrl ?? DEFAULT_APP_URL);
  if (!client) throw new ToolError(NOT_FOUND);
  return client;
}

/** list_options: the names Claude may use for list fields. */
export async function listOptions(ctx: ToolContext) {
  const [niches, closeModels, crms, statuses] = await Promise.all([
    activeList(ctx.db, "niches"),
    activeList(ctx.db, "close_models"),
    activeList(ctx.db, "crms"),
    activeStatuses(ctx.db),
  ]);
  const result: Row = {
    you: { name: ctx.caller.fullName, role: ROLE_LABEL[ctx.caller.role] },
    offers: [...OFFERS],
    niches: niches.map((item) => item.name),
    close_models: closeModels.map((item) => item.name),
    crms: crms.map((item) => item.name),
    statuses: statuses.map((item) => item.name),
    onboarding_forms: [...ONBOARDING_FORMS],
  };
  if (ctx.caller.role !== "client_partner" && ctx.caller.role !== "viewer") {
    const { entries, users } = await clientPartnerChoices(ctx.db);
    const names = new Set(entries.map((entry) => entry.name));
    for (const user of users) names.add(user.name);
    result["client_partners"] = [...names];
  }
  return result;
}

export type CreateClientInput = {
  name: string;
  company: string;
  offer: string;
  client_partner?: string | null;
  niche?: string | null;
  ticket?: number | string | null;
  /** Required (0027): name from list_options. It decides the client's checklist. */
  close_model: string;
  crm?: string | null;
  monthly_ad_budget?: number | string | null;
  ad_account_id?: string | null;
  onboarding_form?: string | null;
  links?: string | null;
  expected_launch_date?: string | null;
};

const CREATE_FIELDS: readonly FieldKey[] = [
  "name",
  "company",
  "offer",
  "niche",
  "ticket",
  "close_model",
  "crm",
  "monthly_ad_budget",
  "ad_account_id",
  "onboarding_form",
  "links",
  "expected_launch_date",
];

/**
 * create_client: same rules as the web New client form. Starts in Onboarding with the
 * default status. A Client Partner is always the new client's Client Partner and sets no
 * Media Buyer; a Media Buyer runs the clients they create; admins and managers set the
 * Media Buyer later in the Hub. A close model is required for every role (0027).
 */
export async function createClient(ctx: ToolContext, input: CreateClientInput) {
  const { db, caller } = ctx;
  requireWriter(caller);
  const { client_partner: partnerInput, ...rest } = input;
  const missing: string[] = (
    [
      ["name", "Name"],
      ["company", "Company"],
      ["offer", "Offer"],
      ["close_model", "Close model"],
    ] as const
  )
    .filter(([key]) => !String(rest[key] ?? "").trim())
    .map(([, label]) => label);
  const isClientPartner = caller.role === "client_partner";
  if (!isClientPartner && !String(partnerInput ?? "").trim()) missing.push("Client Partner");
  if (missing.length > 0) {
    const closeModelHint = missing.includes("Close model") ? ` ${CLOSE_MODEL_REQUIRED}` : "";
    throw new ToolError(`Fill in ${missing.join(", ")}.${closeModelHint}`);
  }

  const fields = readFields(rest as Row, CREATE_FIELDS);
  try {
    const payload = await detailsPayload(db, fields);

    // Same duplicate check as the web form (the database also enforces it globally).
    const visible = await db.select("clients", "id, name, business");
    const key = `${normalize(String(payload["name"]))}|${normalize(String(payload["business"]))}`;
    if (
      visible.some(
        (row) =>
          `${normalize(String(row["name"] ?? ""))}|${normalize(String(row["business"] ?? ""))}` ===
          key,
      )
    ) {
      throw new ToolError(DUPLICATE);
    }

    payload["phase"] = "Onboarding";
    if (isClientPartner) {
      if (partnerInput && String(partnerInput).trim()) {
        const mine = [caller.fullName, caller.email].filter(Boolean).map((v) => normalize(v!));
        if (!mine.includes(normalize(String(partnerInput)))) {
          throw new ToolError(
            "Not allowed for your role: Client Partner. You are always the Client Partner of the clients you create.",
          );
        }
      }
      // The database sets the caller as Client Partner and the default Onboarding status.
      payload["assigned_am_id"] = null;
    } else {
      const { entries, users } = await clientPartnerChoices(db);
      const wanted = normalize(String(partnerInput));
      const entry = entries.find((item) => normalize(item.name) === wanted);
      const user = users.find(
        (item) => normalize(item.name) === wanted || normalize(item.email) === wanted,
      );
      if (entry) payload["client_partner_id"] = entry.id;
      else if (user) payload["client_partner_user_id"] = user.id;
      else {
        const names = [...new Set([...entries.map((e) => e.name), ...users.map((u) => u.name)])];
        throw new ToolError(
          `Client Partner '${String(partnerInput).trim()}' not found. Options: ${names.join(", ") || "none"}.`,
        );
      }
      // Same rule as newClientMediaBuyerId in the web app.
      payload["assigned_am_id"] = caller.role === "media_buyer" ? caller.id : null;
    }

    const id = await db.insert("clients", payload);
    const client = await clientById(db, id, ctx.appUrl ?? DEFAULT_APP_URL);
    if (!client) throw new ToolError("The client was created but cannot be read back.");
    return client;
  } catch (error) {
    throw explainDbError(error);
  }
}

const UPDATE_FIELDS: readonly FieldKey[] = Object.keys(FIELD_LABELS) as FieldKey[];

/**
 * update_client: Details fields (not Stage, Media Buyer or Client Partner), Status, Links and
 * the ads launch dates. The database refuses an ads launch date change from a Client Partner
 * ("Only Media Buyers and above ...").
 */
export async function updateClient(ctx: ToolContext, clientId: string, input: Row) {
  const { db, caller } = ctx;
  requireWriter(caller);
  const id = clientId?.trim();
  if (!id || !UUID.test(id))
    throw new ToolError("client_id must be a client id from list_my_clients.");
  if (!input || typeof input !== "object" || Object.keys(input).length === 0) {
    throw new ToolError(`Give at least one field to change: ${UPDATE_FIELDS.join(", ")}.`);
  }
  const fields = readFields(input, UPDATE_FIELDS);
  try {
    const visible = await db.select("clients", "id, name, business", { eq: { id } });
    const current = visible[0];
    if (!current) throw new ToolError(NOT_FOUND);
    const payload = await detailsPayload(db, fields);

    if ("name" in payload || "business" in payload) {
      const name = normalize(String(payload["name"] ?? current["name"] ?? ""));
      const business = normalize(String(payload["business"] ?? current["business"] ?? ""));
      const others = await db.select("clients", "id, name, business");
      if (
        others.some(
          (row) =>
            String(row["id"]) !== id &&
            normalize(String(row["name"] ?? "")) === name &&
            normalize(String(row["business"] ?? "")) === business,
        )
      ) {
        throw new ToolError(DUPLICATE);
      }
    }

    const changed = await db.update("clients", id, payload);
    if (changed === 0) {
      throw new ToolError(
        "Not allowed for your role: you can see this client but cannot change it.",
      );
    }
    const client = await clientById(db, id, ctx.appUrl ?? DEFAULT_APP_URL);
    if (!client) throw new ToolError(NOT_FOUND);
    return client;
  } catch (error) {
    throw explainDbError(error);
  }
}

// ---------------------------------------------------------------------------
// Results (performance reports)
// ---------------------------------------------------------------------------

/**
 * Metrics of get_client_results, in output order, with their unit. Names are the columns of
 * public.performance_by_client (migrations 0008, 0009, 0015, 0031); the formulas live there
 * (docs/DATA_MODEL.md sections 3, 10 and 14.2), never here.
 */
export const RESULT_METRICS = {
  spend: "usd",
  impressions: "count",
  clicks: "count",
  page_views: "count",
  leads: "count",
  booked_calls: "count",
  sales: "count",
  revenue: "usd",
  ctr: "percent",
  cpc: "usd",
  cpl: "usd",
  cost_per_booking: "usd",
  connect_rate: "percent",
  opt_in_rate: "percent",
  booking_rate: "percent",
  close_rate: "percent",
  cost_per_sale: "usd",
  roas: "ratio",
} as const;

export type ResultMetric = keyof typeof RESULT_METRICS;
export type MetricResult = {
  current: number | null;
  previous: number | null;
  change_pct: number | null;
};

/** Same limit as private.assert_date_range. */
const MAX_PERIOD_DAYS = 731;
const DAY_MS = 86_400_000;

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** Same day `months` later, clamped to the last day of the target month. */
function addMonths(date: string, months: number) {
  const value = new Date(`${date}T00:00:00Z`);
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + months);
  const last = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, last));
  return value.toISOString().slice(0, 10);
}

/** First to last day of the calendar month that contains `date`. */
function fullMonth(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  const last = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0));
  return { from: `${date.slice(0, 7)}-01`, to: last.toISOString().slice(0, 10) };
}

/**
 * The comparison period of the Reports screen's "Previous period" option. Mirrors the
 * `previous_period` case of comparisonRange() in src/lib/compare-periods.ts (keep the two in
 * step; this file cannot import from src/):
 * - a full calendar month compares with the full month before (Mar 1-31 -> Feb 1-28);
 * - a range that starts on the 1st and ends in the same month (month-to-date shape, decided by
 *   the dates only, not by today) compares with the same days of the previous month, clamped
 *   to that month's end (Dec 1-7 -> Nov 1-7, Mar 1-30 -> Feb 1-28);
 * - any other range compares with the same number of days right before it.
 */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const startsOnFirst = from.endsWith("-01");
  if (startsOnFirst && fullMonth(from).to === to) return fullMonth(addMonths(from, -1));
  if (startsOnFirst && from.slice(0, 7) === to.slice(0, 7)) {
    const previousStart = addMonths(from, -1);
    const previousEnd = fullMonth(previousStart).to;
    const sameDay = `${previousStart.slice(0, 8)}${to.slice(8)}`;
    const valid = new Date(`${sameDay}T00:00:00Z`).toISOString().startsWith(sameDay);
    return { from: previousStart, to: valid && sameDay < previousEnd ? sameDay : previousEnd };
  }
  const previousTo = addDays(from, -1);
  return { from: addDays(previousTo, -(daysBetween(from, to) - 1)), to: previousTo };
}

/** Percent change, 1 decimal; null when a side is missing or previous is 0 (as metricChange in src/lib/compare-periods.ts). */
export function changePct(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

function periodDate(value: unknown, label: "from" | "to"): string {
  const date = parseDate(value, label);
  if (!date) {
    throw new ToolError(
      `${label} is required (YYYY-MM-DD). Ask the user which period they want before calling.`,
    );
  }
  return date;
}

/**
 * get_client_results: the Reports numbers of one client for a period and for its previous
 * period (previousPeriod, the Reports "Previous period" rule). Reads public.performance_by_client as the caller, so RLS
 * decides which clients are visible and the overlap rule (section 14.2) applies.
 */
export async function getClientResults(
  ctx: ToolContext,
  input: ClientInput & { from?: string | null; to?: string | null },
) {
  const from = periodDate(input.from, "from");
  const to = periodDate(input.to, "to");
  if (to < from) {
    throw new ToolError(`The period ends before it starts: from ${from} is after to ${to}.`);
  }
  const days = daysBetween(from, to);
  if (days > MAX_PERIOD_DAYS) {
    throw new ToolError(`The period is ${days} days long; the maximum is ${MAX_PERIOD_DAYS}.`);
  }
  const { from: previousFrom, to: previousTo } = previousPeriod(from, to);
  const previousDays = daysBetween(previousFrom, previousTo);
  const periodDays = { current: days, previous: previousDays };

  try {
    const client = await resolveClient(ctx.db, input);
    const rows = await ctx.db.rpc("performance_by_client", {
      p_from: from,
      p_to: to,
      p_compare_from: previousFrom,
      p_compare_to: previousTo,
      p_client_ids: [client.id],
    });
    const row = rows.find((item) => String(item["client_id"]) === client.id);
    if (!row) throw new ToolError(NOT_FOUND);

    const reports = {
      current: num(row["report_count"]) ?? 0,
      previous: num(row["compare_report_count"]) ?? 0,
    };
    // A day has data when a report was logged or Meta imported it (migration 0031).
    const daysWithData = {
      current: num(row["covered_days"]) ?? 0,
      previous: num(row["compare_covered_days"]) ?? 0,
    };
    const metrics = {} as Record<ResultMetric, MetricResult>;
    for (const key of Object.keys(RESULT_METRICS) as ResultMetric[]) {
      const current = daysWithData.current > 0 ? num(row[key]) : null;
      const previous = daysWithData.previous > 0 ? num(row[`compare_${key}`]) : null;
      metrics[key] = { current, previous, change_pct: changePct(current, previous) };
    }

    const label = client.company ? `${client.name} (${client.company})` : client.name;
    const notes: string[] = [];
    const describe = (
      which: "current" | "previous",
      start: string,
      end: string,
      prefix: string,
    ) => {
      if (daysWithData[which] === 0) {
        notes.push(`${prefix}No data for ${label} between ${start} and ${end}.`);
      } else if (daysWithData[which] < periodDays[which]) {
        notes.push(
          `${prefix}Partial: data covers ${daysWithData[which]} of ${periodDays[which]} days between ${start} and ${end}.`,
        );
      }
    };
    describe("current", from, to, "");
    describe("previous", previousFrom, previousTo, "Previous period: ");

    return {
      client: { id: client.id, name: client.name, company: client.company },
      period: { from, to, days },
      previous_period: { from: previousFrom, to: previousTo, days: previousDays },
      reports_count: reports,
      days_with_data: daysWithData,
      metrics,
      units: RESULT_METRICS,
      source:
        "The Hub's Reports screen. Each day uses the campaign numbers imported from Meta when that " +
        "day was imported, otherwise the report logged by the Media Buyer. Booked calls are " +
        "always logged by the Media Buyer.",
      note: notes.length > 0 ? notes.join(" ") : null,
    };
  } catch (error) {
    throw explainDbError(error);
  }
}
