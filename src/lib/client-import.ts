import type { TablesInsert } from "@/integrations/supabase/types";
import {
  CLIENT_PACKAGE,
  CLIENT_PRIORITY,
  CLIENT_PROGRAM,
  CLIENT_STATUS,
  type AccountManager,
} from "@/lib/am";
import { normalizeSlackChannelId } from "@/lib/client-identity";

export const CLIENT_IMPORT_HEADERS = [
  "name",
  "email",
  "status",
  "priority",
  "program",
  "package",
  "assigned_am_email",
  "store_name",
  "shopify_link",
  "meta_bm_name",
  "ad_account_id",
  "ad_account_name",
  "pixel_id",
  "page_name",
  "slack_channel",
  "slack_channel_id",
  "date_joined",
  "funnels_ready",
  "ads_launched",
  "blocker_notes",
  "notes",
] as const;

export type ClientImportHeader = (typeof CLIENT_IMPORT_HEADERS)[number];

type ClientInsert = TablesInsert<"clients">;

export type ClientImportPayload = Pick<
  ClientInsert,
  | "name"
  | "email"
  | "status"
  | "priority"
  | "program"
  | "package"
  | "assigned_am_id"
  | "store_name"
  | "shopify_link"
  | "meta_bm_name"
  | "ad_account_id"
  | "ad_account_name"
  | "pixel_id"
  | "page_name"
  | "slack_channel"
  | "slack_channel_id"
  | "date_joined"
  | "funnels_ready"
  | "ads_launched"
  | "blocker_notes"
  | "notes"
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

export type ClientImportContext = {
  actor: ImportAccountManager;
  accountManagers: readonly ImportAccountManager[];
  defaultAssignedAmId?: string | null;
  existingSlackChannelIds?: Iterable<string>;
  maxRows?: number;
};

type CsvRecord = { line: number; cells: string[] };

const REQUIRED_HEADERS = ["name", "slack_channel_id"] as const;
const HEADER_SET = new Set<string>(CLIENT_IMPORT_HEADERS);
const DEFAULT_MAX_ROWS = 500;

export const CLIENT_IMPORT_TEMPLATE_FILENAME = "am-manager-client-import.csv";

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

  const knownChannelIds = new Set(
    Array.from(context.existingSlackChannelIds ?? [])
      .map(normalizeSlackChannelId)
      .filter(Boolean),
  );
  const rows = dataRecords
    .slice(0, maxRows)
    .map((record) =>
      validateRow(record, normalizedHeaders, headerRecord.cells.length, context, knownChannelIds),
    );

  const channelCounts = new Map<string, number>();
  for (const row of rows) {
    const channelId = normalizeSlackChannelId(row.raw.slack_channel_id);
    if (channelId) channelCounts.set(channelId, (channelCounts.get(channelId) ?? 0) + 1);
  }

  for (const row of rows) {
    const channelId = normalizeSlackChannelId(row.raw.slack_channel_id);
    if (channelId && (channelCounts.get(channelId) ?? 0) > 1) {
      row.issues.push({
        rowNumber: row.rowNumber,
        field: "slack_channel_id",
        message: `Slack channel ID ${channelId} appears more than once in this file.`,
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
  knownChannelIds: Set<string>,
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

  const email = nullableText(raw.email);
  if (email && !isEmail(email)) {
    addRowIssue(issues, record.line, "email", "Enter a valid client email address.");
  }

  const slackChannelId = normalizeSlackChannelId(raw.slack_channel_id);
  const alreadyExists = Boolean(slackChannelId && knownChannelIds.has(slackChannelId));
  if (!slackChannelId) {
    addRowIssue(
      issues,
      record.line,
      "slack_channel_id",
      "A valid Slack channel ID is required (for example C012ABCDEF).",
    );
  }

  const dateJoined = parseDate(raw.date_joined, record.line, issues);
  const funnelsReady = parseBoolean(raw.funnels_ready, record.line, issues);
  const assignedAmId = resolveAssignedAm(raw.assigned_am_email, record.line, context, issues);

  const payload: ClientImportPayload = {
    name,
    email,
    status: parseEnum(raw.status, CLIENT_STATUS, "Start", "status", record.line, issues),
    priority: parseEnum(raw.priority, CLIENT_PRIORITY, "Medium", "priority", record.line, issues),
    program: parseEnum(raw.program, CLIENT_PROGRAM, "Old DFY", "program", record.line, issues),
    package: parseEnum(raw.package, CLIENT_PACKAGE, "Launchpad", "package", record.line, issues),
    assigned_am_id: assignedAmId,
    store_name: nullableText(raw.store_name),
    shopify_link: nullableText(raw.shopify_link),
    meta_bm_name: nullableText(raw.meta_bm_name),
    ad_account_id: nullableText(raw.ad_account_id),
    ad_account_name: nullableText(raw.ad_account_name),
    pixel_id: nullableText(raw.pixel_id),
    page_name: nullableText(raw.page_name),
    slack_channel: nullableText(raw.slack_channel),
    slack_channel_id: slackChannelId,
    date_joined: dateJoined,
    funnels_ready: funnelsReady,
    ads_launched: nullableText(raw.ads_launched),
    blocker_notes: nullableText(raw.blocker_notes),
    notes: nullableText(raw.notes),
  };

  return {
    rowNumber: record.line,
    raw,
    payload: issues.length ? null : payload,
    alreadyExists,
    issues,
  };
}

function resolveAssignedAm(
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
        "assigned_am_email",
        "Account Managers can import clients only into their own portfolio.",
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
        "assigned_am_email",
        matches.length
          ? `More than one active user has the email ${requestedEmail}.`
          : `No active Account Manager was found for ${requestedEmail}.`,
      );
      return null;
    }
    return matches[0]?.id ?? null;
  }

  const defaultManager = activeManagers.find(
    (manager) => manager.id === context.defaultAssignedAmId,
  );
  if (!defaultManager) {
    addRowIssue(
      issues,
      rowNumber,
      "assigned_am_email",
      "Set an active default Account Manager or fill assigned_am_email.",
    );
    return null;
  }
  return defaultManager.id;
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

function parseDate(value: string, rowNumber: number, issues: ClientImportIssue[]) {
  const normalized = value.trim();
  if (!normalized) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    addRowIssue(issues, rowNumber, "date_joined", "Use the date format YYYY-MM-DD.");
    return null;
  }
  const date = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    addRowIssue(issues, rowNumber, "date_joined", "Enter a valid calendar date.");
    return null;
  }
  return normalized;
}

function parseBoolean(value: string, rowNumber: number, issues: ClientImportIssue[]) {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (["true", "1", "yes", "y", "sim"].includes(normalized)) return true;
  if (["false", "0", "no", "n", "nao", "não"].includes(normalized)) return false;
  addRowIssue(issues, rowNumber, "funnels_ready", "Use true or false for funnels_ready.");
  return null;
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

function isEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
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
