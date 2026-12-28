import type { TablesInsert } from "@/integrations/supabase/types";
import {
  CLIENT_OFFERS,
  CLIENT_PHASES,
  CLIENT_STATUS,
  ONBOARDING_FORM_STATUS,
  type AccountManager,
  type ClientStatus,
} from "@/lib/am";
import { clientIdentityKey } from "@/lib/client-identity";

export const CLIENT_IMPORT_HEADERS = [
  "name",
  "business",
  "client_partner",
  "owner_email",
  "offer",
  "niche",
  "status",
  "onboarding_form",
  "ticket",
  "close_model",
  "monthly_ad_budget",
  "crm",
  "ad_account_id",
  "phase",
  "links",
] as const;

export type ClientImportHeader = (typeof CLIENT_IMPORT_HEADERS)[number];

type ClientInsert = TablesInsert<"clients">;

// `status` is not a clients column (0004): import_clients maps this behavior to its
// default catalog status (status_id).
// Client Partner and niche (0007), close model and CRM (0012) are sent as ids from
// their lists. client_partner is the canonical CP name, for display only: it is not
// a clients column (0010) and import_clients ignores it when client_partner_id is set.
// The deprecated close_model / crm columns are never sent.
export type ClientImportPayload = { status: ClientStatus; client_partner: string | null } & Pick<
  ClientInsert,
  | "name"
  | "business"
  | "assigned_am_id"
  | "client_partner_id"
  | "niche_id"
  | "offer"
  | "onboarding_form"
  | "ticket"
  | "close_model_id"
  | "monthly_ad_budget"
  | "crm_id"
  | "ad_account_id"
  | "phase"
  | "links"
>;

export type ClientImportIssue = {
  rowNumber: number | null;
  field: ClientImportHeader | null;
  message: string;
};

export type ClientImportRow = {
  rowNumber: number;
  raw: Record<ClientImportHeader, string>;
  payload: ClientImportPayload | null;
  alreadyExists: boolean;
  issues: ClientImportIssue[];
};

export type ClientImportPreview = {
  rows: ClientImportRow[];
  issues: ClientImportIssue[];
  validCount: number;
  invalidCount: number;
  newCount: number;
  existingCount: number;
  canImport: boolean;
};

type ImportAccountManager = Pick<AccountManager, "id" | "email" | "is_active" | "is_manager">;

/** An entry of an admin-managed list (client_partners, niches, close_models, crms). */
export type ClientImportLookupEntry = { id: string; name: string; archived_at: string | null };

export type ClientImportContext = {
  actor: ImportAccountManager;
  accountManagers: readonly ImportAccountManager[];
  /** The Client Partner list (useClientPartners). Unknown or archived names are rejected. */
  clientPartners: readonly ClientImportLookupEntry[];
  /** The niche list (useNiches). Unknown or archived names are rejected. */
  niches: readonly ClientImportLookupEntry[];
  /** The close model list (useCloseModels). Unknown or archived names are rejected. */
  closeModels: readonly ClientImportLookupEntry[];
  /** The CRM list (useCrms). Unknown or archived names are rejected. */
  crms: readonly ClientImportLookupEntry[];
  defaultAssignedAmId?: string | null;
  /** Identity keys (clientIdentityKey) of clients already visible to the user. */
  existingIdentityKeys?: Iterable<string>;
  maxRows?: number;
};

type CsvRecord = { line: number; cells: string[] };

const REQUIRED_HEADERS = ["name"] as const;
/** Row issue when a new client has no close model (same rule as New client, 0027). */
export const CLOSE_MODEL_IMPORT_MESSAGE =
  "Close model is required. It decides the client's checklist.";
const HEADER_SET = new Set<string>(CLIENT_IMPORT_HEADERS);
/**
 * Columns of older templates that the app no longer reads (the process is a fixed
 * sequence of stages, so there is no free-text next step, missing item or note;
 * the website platform field was removed in C12).
 * A file that still has them imports normally; their values are dropped.
 */
const RETIRED_HEADERS = new Set<string>([
  "missing_from_client",
  "next_step",
  "notes",
  "website_platform",
]);
const DEFAULT_MAX_ROWS = 500;

export const CLIENT_IMPORT_TEMPLATE_FILENAME = "media-buying-client-import.csv";

/** UTF-8 BOM helps spreadsheet applications open the template with the right encoding. */
export function createClientImportTemplate() {
  return `\uFEFF${CLIENT_IMPORT_HEADERS.join(",")}\r\n`;
}

export function validateClientImportCsv(
  csv: string,
  context: ClientImportContext,
): ClientImportPreview {
  const documentIssues: ClientImportIssue[] = [];
  const parsed = parseCsv(csv);

  for (const message of parsed.issues) {
    documentIssues.push({ rowNumber: null, field: null, message });
  }

  const headerRecord = parsed.records[0];
  if (!headerRecord) {
    documentIssues.push({ rowNumber: null, field: null, message: "The CSV file is empty." });
    return preview([], documentIssues);
  }

  const normalizedHeaders = headerRecord.cells.map(normalizeHeader);
  const seenHeaders = new Set<string>();

  normalizedHeaders.forEach((header, index) => {
    if (RETIRED_HEADERS.has(header)) return;
    if (!header) {
      documentIssues.push({
        rowNumber: headerRecord.line,
        field: null,
        message: `Column ${index + 1} has an empty header.`,
      });
      return;
    }
    if (!HEADER_SET.has(header)) {
      documentIssues.push({
        rowNumber: headerRecord.line,
        field: null,
        message: `Unknown column: ${headerRecord.cells[index]?.trim() || header}.`,
      });
      return;
    }
    if (seenHeaders.has(header)) {
      documentIssues.push({
        rowNumber: headerRecord.line,
        field: header as ClientImportHeader,
        message: `Column ${header} appears more than once.`,
      });
      return;
    }
    seenHeaders.add(header);
  });

  for (const required of REQUIRED_HEADERS) {
    if (!seenHeaders.has(required)) {
      documentIssues.push({
        rowNumber: headerRecord.line,
        field: required,
        message: `Required column ${required} is missing.`,
      });
    }
  }

  if (!context.actor.is_active) {
    documentIssues.push({
      rowNumber: null,
      field: null,
      message: "Inactive users cannot import clients.",
    });
  }

  const dataRecords = parsed.records.slice(1).filter((record) => !isBlankRecord(record));
  const maxRows = Math.max(1, context.maxRows ?? DEFAULT_MAX_ROWS);
  if (dataRecords.length > maxRows) {
    documentIssues.push({
      rowNumber: null,
      field: null,
      message: `The file has ${dataRecords.length} rows. The limit is ${maxRows} per import.`,
    });
  }

  const knownKeys = new Set(context.existingIdentityKeys ?? []);
  const rows = dataRecords
    .slice(0, maxRows)
    .map((record) =>
      validateRow(record, normalizedHeaders, headerRecord.cells.length, context, knownKeys),
    );

  const keyCounts = new Map<string, number>();
  for (const row of rows) {
    const key = clientIdentityKey(row.raw.name, row.raw.business);
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }

  for (const row of rows) {
    if (!row.raw.name.trim()) continue;
    if ((keyCounts.get(clientIdentityKey(row.raw.name, row.raw.business)) ?? 0) > 1) {
      row.issues.push({
        rowNumber: row.rowNumber,
        field: "name",
        message: "This client and business appear more than once in this file.",
      });
      row.payload = null;
    }
  }

  if (!rows.length && !documentIssues.some((issue) => issue.message === "The CSV file is empty.")) {
    documentIssues.push({ rowNumber: null, field: null, message: "The CSV has no client rows." });
  }

  return preview(rows, documentIssues);
}

function validateRow(
  record: CsvRecord,
  headers: string[],
  expectedCells: number,
  context: ClientImportContext,
  knownKeys: Set<string>,
): ClientImportRow {
  const issues: ClientImportIssue[] = [];
  const raw = emptyRawRow();

  if (record.cells.length !== expectedCells) {
    issues.push({
      rowNumber: record.line,
      field: null,
      message: `Expected ${expectedCells} columns but found ${record.cells.length}.`,
    });
  }

  headers.forEach((header, index) => {
    if (HEADER_SET.has(header))
      raw[header as ClientImportHeader] = record.cells[index]?.trim() ?? "";
  });

  const name = raw.name.trim();
  if (!name) addRowIssue(issues, record.line, "name", "Client name is required.");

  const business = nullableText(raw.business);
  const alreadyExists = Boolean(name && knownKeys.has(clientIdentityKey(name, business)));
  const assignedAmId = resolveOwner(raw.owner_email, record.line, context, issues);
  const clientPartner = resolveLookup(
    raw.client_partner,
    context.clientPartners,
    "client_partner",
    "Client Partner",
    record.line,
    issues,
  );
  const niche = resolveLookup(raw.niche, context.niches, "niche", "niche", record.line, issues);
  const closeModel = resolveLookup(
    raw.close_model,
    context.closeModels,
    "close_model",
    "close model",
    record.line,
    issues,
  );
  // Required on new clients since 0027 (it decides the checklist). Duplicates are
  // skipped by the import, so they don't need one.
  if (!alreadyExists && !raw.close_model.trim()) {
    addRowIssue(issues, record.line, "close_model", CLOSE_MODEL_IMPORT_MESSAGE);
  }
  const crm = resolveLookup(raw.crm, context.crms, "crm", "CRM", record.line, issues);

  const payload: ClientImportPayload = {
    name,
    business,
    assigned_am_id: assignedAmId,
    client_partner_id: clientPartner?.id ?? null,
    client_partner: clientPartner?.name ?? null,
    niche_id: niche?.id ?? null,
    offer: parseOptionalEnum(raw.offer, CLIENT_OFFERS, "offer", record.line, issues),
    status: parseEnum(raw.status, CLIENT_STATUS, "Onboarding", "status", record.line, issues),
    onboarding_form: parseOptionalEnum(
      raw.onboarding_form,
      ONBOARDING_FORM_STATUS,
      "onboarding_form",
      record.line,
      issues,
    ),
    ticket: parseAmount(raw.ticket, "ticket", record.line, issues),
    close_model_id: closeModel?.id ?? null,
    monthly_ad_budget: parseAmount(raw.monthly_ad_budget, "monthly_ad_budget", record.line, issues),
    crm_id: crm?.id ?? null,
    ad_account_id: nullableText(raw.ad_account_id),
    phase: parseEnum(raw.phase, CLIENT_PHASES, "Onboarding", "phase", record.line, issues),
    links: nullableText(raw.links),
  };

  return {
    rowNumber: record.line,
    raw,
    payload: issues.length ? null : payload,
    alreadyExists,
    issues,
  };
}

/**
 * Internal owner (an app user, used for access). Not the Client Partner, which
 * comes from the client_partners list. A non-manager always owns what they import; a manager may set
 * owner_email per row, rely on the default owner, or leave the client unowned.
 */
function resolveOwner(
  value: string,
  rowNumber: number,
  context: ClientImportContext,
  issues: ClientImportIssue[],
) {
  const requestedEmail = value.trim().toLowerCase();
  if (!context.actor.is_manager) {
    const actorEmail = context.actor.email?.trim().toLowerCase() ?? "";
    if (requestedEmail && requestedEmail !== actorEmail) {
      addRowIssue(
        issues,
        rowNumber,
        "owner_email",
        "You can import clients only into your own portfolio.",
      );
    }
    return context.actor.id;
  }

  const activeManagers = context.accountManagers.filter((manager) => manager.is_active);
  if (requestedEmail) {
    const matches = activeManagers.filter(
      (manager) => manager.email?.trim().toLowerCase() === requestedEmail,
    );
    if (matches.length !== 1) {
      addRowIssue(
        issues,
        rowNumber,
        "owner_email",
        matches.length
          ? `More than one active user has the email ${requestedEmail}.`
          : `No active user was found for ${requestedEmail}.`,
      );
      return null;
    }
    return matches[0]?.id ?? null;
  }

  if (!context.defaultAssignedAmId) return null;
  const defaultManager = activeManagers.find(
    (manager) => manager.id === context.defaultAssignedAmId,
  );
  if (!defaultManager) {
    addRowIssue(issues, rowNumber, "owner_email", "The default owner is no longer active.");
    return null;
  }
  return defaultManager.id;
}

/**
 * Matches a CSV value to an entry of an admin-managed list (case-insensitive,
 * whitespace-normalized). Empty means none. An unknown or archived name is an
 * error listing the valid options; it is never created from the import.
 */
function resolveLookup(
  value: string,
  entries: readonly ClientImportLookupEntry[],
  field: ClientImportHeader,
  label: string,
  rowNumber: number,
  issues: ClientImportIssue[],
): ClientImportLookupEntry | null {
  const wanted = normalizeName(value);
  if (!wanted) return null;
  const active = entries.filter((entry) => entry.archived_at === null);
  const match = active.find((entry) => normalizeName(entry.name) === wanted);
  if (match) return match;
  const archived = entries.some(
    (entry) => entry.archived_at !== null && normalizeName(entry.name) === wanted,
  );
  const options = active.map((entry) => entry.name).join(", ") || "none";
  addRowIssue(
    issues,
    rowNumber,
    field,
    archived
      ? `${capitalize(label)} "${value.trim()}" is archived. Use one of: ${options}.`
      : `Unknown ${label} "${value.trim()}". Use one of: ${options}.`,
  );
  return null;
}

function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function parseEnum<const T extends readonly string[]>(
  value: string,
  allowed: T,
  fallback: T[number],
  field: ClientImportHeader,
  rowNumber: number,
  issues: ClientImportIssue[],
): T[number] {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return fallback;
  const match = allowed.find((item) => item.toLowerCase() === normalized);
  if (match) return match;
  addRowIssue(issues, rowNumber, field, `Invalid value. Use one of: ${allowed.join(", ")}.`);
  return fallback;
}

function parseOptionalEnum<const T extends readonly string[]>(
  value: string,
  allowed: T,
  field: ClientImportHeader,
  rowNumber: number,
  issues: ClientImportIssue[],
): T[number] | null {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  const match = allowed.find((item) => item.toLowerCase() === normalized);
  if (match) return match;
  addRowIssue(issues, rowNumber, field, `Invalid value. Use one of: ${allowed.join(", ")}.`);
  return null;
}

/** Accepts "5000", "5,000" or "$5,000.50". Empty means no value. */
function parseAmount(
  value: string,
  field: ClientImportHeader,
  rowNumber: number,
  issues: ClientImportIssue[],
) {
  const normalized = value.trim().replace(/[$,\s]/g, "");
  if (!normalized) return null;
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0) {
    addRowIssue(issues, rowNumber, field, "Enter a non-negative amount, for example 5000.");
    return null;
  }
  return amount;
}

function parseCsv(input: string): { records: CsvRecord[]; issues: string[] } {
  const csv = input.replace(/^\uFEFF/, "");
  const records: CsvRecord[] = [];
  const issues: string[] = [];
  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const pushRecord = () => {
    cells.push(field);
    records.push({ line: recordLine, cells });
    cells = [];
    field = "";
  };

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (inQuotes) {
      if (character === '"') {
        if (csv[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
        if (character === "\n") line += 1;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      inQuotes = true;
    } else if (character === ",") {
      cells.push(field);
      field = "";
    } else if (character === "\r" || character === "\n") {
      pushRecord();
      if (character === "\r" && csv[index + 1] === "\n") index += 1;
      line += 1;
      recordLine = line;
    } else {
      field += character;
    }
  }

  if (inQuotes) issues.push("The CSV contains an unclosed quoted field.");
  if (field.length > 0 || cells.length > 0) pushRecord();

  return { records, issues };
}

function normalizeHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function emptyRawRow() {
  return Object.fromEntries(CLIENT_IMPORT_HEADERS.map((header) => [header, ""])) as Record<
    ClientImportHeader,
    string
  >;
}

function nullableText(value: string) {
  return value.trim() || null;
}

function isBlankRecord(record: CsvRecord) {
  return record.cells.every((cell) => !cell.trim());
}

function addRowIssue(
  issues: ClientImportIssue[],
  rowNumber: number,
  field: ClientImportHeader,
  message: string,
) {
  issues.push({ rowNumber, field, message });
}

function preview(rows: ClientImportRow[], issues: ClientImportIssue[]): ClientImportPreview {
  const validCount = rows.filter((row) => row.payload !== null).length;
  const existingCount = rows.filter((row) => row.payload !== null && row.alreadyExists).length;
  return {
    rows,
    issues,
    validCount,
    invalidCount: rows.length - validCount,
    newCount: validCount - existingCount,
    existingCount,
    canImport: rows.length > 0 && validCount === rows.length && issues.length === 0,
  };
}
