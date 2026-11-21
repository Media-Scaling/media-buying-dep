import type { Database } from "@/integrations/supabase/types";
import { formatDate as formatDisplayDate } from "./format.ts";

type Enums = Database["public"]["Enums"];

/** Operational behavior of a client status (the catalog maps names onto these). */
export const CLIENT_STATUS = ["Active", "Onboarding", "Paused", "Churn"] as const;
export const CLIENT_OFFERS = ["OSS", "VSS", "ISS"] as const;
export const CLIENT_NICHES = [
  "Finance",
  "Health",
  "Education",
  "Car Dealer",
  "Apparel",
  "Other",
] as const;
export const ONBOARDING_FORM_STATUS = ["Filled", "Sent", "Missing Info"] as const;
export const CLOSE_MODELS = ["1 Call", "2 Calls"] as const;
/** The 7 delivery stages in order, plus Paused (outside the sequence). */
export const CLIENT_PHASES = [
  "Onboarding",
  "Build",
  "Approval",
  "Editing",
  "Go live",
  "Optimize",
  "Scale",
  "Paused",
] as const;
export const DELIVERY_STAGE_COUNT = 7;
export const USER_ROLES = ["admin", "manager", "account_manager", "tech"] as const;

export type ClientStatus = Enums["client_status"];
export type ClientOffer = Enums["client_offer"];
export type ClientNiche = Enums["client_niche"];
export type OnboardingFormStatus = Enums["onboarding_form_status"];
export type CloseModel = Enums["close_model"];
export type ClientPhase = Enums["client_phase"];
export type UserRole = Enums["user_role"];

export type AccountManager = {
  id: string;
  email: string | null;
  full_name: string | null;
  role: UserRole;
  is_manager: boolean;
  is_active: boolean;
  deactivated_at: string | null;
  created_at: string;
};

const TONE = {
  neutral: "bg-grey-soft text-muted-foreground",
  brand: "bg-info-soft text-info",
  overdue: "bg-destructive-soft text-destructive",
  attention: "bg-warning-soft text-warning",
  onTarget: "bg-success-soft text-success",
} as const;

/** UI name of each role. account_manager is always shown as "Client Partner". */
export const ROLE_LABEL: Record<UserRole, string> = {
  admin: "Admin",
  manager: "Manager",
  account_manager: "Client Partner",
  tech: "Tech",
};

/** Display name of a Client Partner (free text on the client; CPs are not app users). */
export function cpDisplayName(clientPartner: string | null | undefined) {
  return clientPartner?.trim() || "Unassigned";
}

/** Distinct Client Partner names, trimmed, case-insensitively unique and sorted. */
export function distinctClientPartners(values: Iterable<string | null | undefined>) {
  const byKey = new Map<string, string>();
  for (const value of values) {
    const name = value?.trim();
    if (name && !byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** Value of the "Unassigned" option in Client Partner filters. */
export const CP_FILTER_NONE = "__none__";

/** Client Partner filter: "" = all, CP_FILTER_NONE = blank CP, otherwise a name (case-insensitive). */
export function matchesClientPartner(clientPartner: string | null | undefined, filter: string) {
  if (!filter) return true;
  const name = clientPartner?.trim().toLowerCase() ?? "";
  if (filter === CP_FILTER_NONE) return name === "";
  return name === filter.trim().toLowerCase();
}

/** Options for a Client Partner PillSelect, built from the values in the data. */
export function clientPartnerFilterOptions(values: Iterable<string | null | undefined>) {
  return [
    ...distinctClientPartners(values).map((name) => ({ value: name, label: name })),
    { value: CP_FILTER_NONE, label: "Unassigned" },
  ];
}

/** Display name of an app user (internal owner of a client). */
export function amDisplayName(am: Pick<AccountManager, "full_name" | "email"> | null | undefined) {
  if (!am) return "Unassigned";
  return am.full_name || am.email || "Unassigned";
}

export type Client = Database["public"]["Tables"]["clients"]["Row"];

/** Stage n of 7 and assets approved out of 9 (view client_progress). */
export type Progress = {
  client_id: string;
  phase: ClientPhase;
  stage_number: number | null;
  stage_total: number;
  assets_done: number;
  assets_total: number;
  assets_in_progress: number;
  assets_sent: number;
  assets_not_approved: number;
  last_asset_update: string | null;
  client_partner: string | null;
};

export function emptyProgress(
  client: Pick<Client, "id" | "phase"> & Partial<Pick<Client, "client_partner">>,
): Progress {
  return {
    client_id: client.id,
    phase: client.phase,
    stage_number: stageNumber(client.phase),
    stage_total: DELIVERY_STAGE_COUNT,
    assets_done: 0,
    assets_total: 0,
    assets_in_progress: 0,
    assets_sent: 0,
    assets_not_approved: 0,
    last_asset_update: null,
    client_partner: client.client_partner ?? null,
  };
}

/** 1-7 for the delivery stages, null while Paused. */
export function stageNumber(phase: ClientPhase | null | undefined) {
  if (!phase || phase === "Paused") return null;
  return CLIENT_PHASES.indexOf(phase) + 1;
}

export function pct(done: number, total: number) {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

/** Empty input means "no value", not zero — used by every numeric form field. */
export function toNumOrNull(v: string) {
  return v.trim() === "" ? null : Number(v);
}

export const statusTone: Record<ClientStatus, string> = {
  Active: TONE.onTarget,
  Onboarding: TONE.attention,
  Paused: TONE.neutral,
  Churn: TONE.overdue,
};

export const formatDate = formatDisplayDate;

export type PerformanceReport = Database["public"]["Tables"]["performance_reports"]["Row"];
export type ReportCampaign = Database["public"]["Tables"]["performance_report_campaigns"]["Row"];

/**
 * Current month to date for one client, consolidated from its reports. Every
 * day counts once: on overlapping days the most specific period wins.
 */
export type ClientPerformanceMonthToDate = {
  client_id: string;
  window_start: string;
  window_end: string;
  report_count: number;
  covered_from: string | null;
  covered_to: string | null;
  covered_days: number;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  leads: number | null;
  booked_calls: number | null;
  ctr: number | null;
  cpc: number | null;
  cpl: number | null;
  cost_per_booked_call: number | null;
  previous_window_start: string;
  previous_window_end: string;
  previous_covered_days: number;
  previous_spend: number | null;
  previous_leads: number | null;
  previous_booked_calls: number | null;
  previous_cpl: number | null;
};

// --- Operation views (one row per CP / per client) ---

export type AmOperationRow = {
  am_id: string | null;
  clients: number;
  clients_active: number;
  clients_onboarding: number;
  clients_paused: number;
  clients_churn: number;
  clients_building: number;
  clients_live: number;
  assets_done: number;
  assets_total: number;
  assets_awaiting_approval: number;
  assets_not_approved: number;
  clients_missing_info: number;
  clients_stale: number;
  clients_no_report: number;
  ad_tests_live: number;
  spend: number;
  leads: number;
  booked_calls: number;
  /** Distinct Client Partner names in this owner's portfolio. */
  client_partners: string[];
};

export type ClientRiskRow = {
  client_id: string;
  name: string;
  business: string | null;
  status: ClientStatus;
  status_id: string | null;
  assigned_am_id: string | null;
  client_partner: string | null;
  offer: ClientOffer | null;
  niche: ClientNiche | null;
  phase: ClientPhase;
  stage_number: number | null;
  assets_done: number;
  assets_total: number;
  assets_sent: number;
  assets_not_approved: number;
  next_step: string | null;
  missing_from_client: string | null;
  onboarding_form: OnboardingFormStatus | null;
  last_update: string;
  days_since_update: number;
  ad_tests_total: number;
  ad_tests_live: number;
  ad_tests_winners: number;
  /** Month-to-date spend. */
  latest_spend: number | null;
  latest_leads: number | null;
  latest_booked_calls: number | null;
  latest_cpl: number | null;
  latest_cost_per_booked_call: number | null;
  /** First day with report data this month; null when nothing was logged. */
  latest_period: string | null;
  latest_period_end: string | null;
  is_inactive: boolean;
  risk_score: number;
};

/** Days without an update before a client counts as stalled (mirrors the views). */
export const STALE_DAYS = 14;

/** Paused and Churn clients are not worked actively and stay out of every indicator. */
export function isInactiveStatus(status: ClientStatus | null | undefined) {
  return status === "Paused" || status === "Churn";
}

export function onlyActive<T extends { status: ClientStatus }>(rows: readonly T[]) {
  return rows.filter((row) => !isInactiveStatus(row.status));
}

export function fmtMoney(v: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
}
