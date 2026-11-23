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
export const USER_ROLES = ["admin", "manager", "account_manager", "tech", "viewer"] as const;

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
  viewer: "Viewer",
};

/** Display name of a Client Partner (the name from the client_partners list; CPs are not app users). */
export function cpDisplayName(clientPartner: string | null | undefined) {
  return clientPartner?.trim() || "Unassigned";
}

/** An entry of an admin-managed list (client_partners, niches). */
type LookupListEntry = { id: string; name: string; archived_at: string | null };

/** Value of the "Unassigned" / "No niche" option in list filters. */
export const CP_FILTER_NONE = "__none__";

/** List filter: "" = all, CP_FILTER_NONE = no entry, otherwise an entry id. */
export function matchesLookupFilter(id: string | null | undefined, filter: string) {
  if (!filter) return true;
  if (filter === CP_FILTER_NONE) return !id;
  return id === filter;
}

/** Client Partner filter by client_partner_id (see matchesLookupFilter). */
export const matchesClientPartner = matchesLookupFilter;

/**
 * Options for a list filter: every active entry in list order, archived entries
 * only while a client still uses them, then the "none" option.
 */
export function lookupFilterOptions(
  entries: readonly LookupListEntry[] | undefined,
  usedIds: Iterable<string | null | undefined>,
  noneLabel: string,
) {
  const used = new Set<string>();
  for (const id of usedIds) if (id) used.add(id);
  return [
    ...(entries ?? [])
      .filter((entry) => entry.archived_at === null || used.has(entry.id))
      .map((entry) => ({
        value: entry.id,
        label: entry.archived_at === null ? entry.name : `${entry.name} (archived)`,
      })),
    { value: CP_FILTER_NONE, label: noneLabel },
  ];
}

/** Options for a Client Partner PillSelect, from the client_partners list. */
export function clientPartnerFilterOptions(
  partners: readonly LookupListEntry[] | undefined,
  usedIds: Iterable<string | null | undefined>,
) {
  return lookupFilterOptions(partners, usedIds, "Unassigned");
}

/** Options for a niche PillSelect, from the niches list. */
export function nicheFilterOptions(
  niches: readonly LookupListEntry[] | undefined,
  usedIds: Iterable<string | null | undefined>,
) {
  return lookupFilterOptions(niches, usedIds, "No niche");
}

/** Display name of an app user (internal owner of a client). */
export function amDisplayName(am: Pick<AccountManager, "full_name" | "email"> | null | undefined) {
  if (!am) return "Unassigned";
  return am.full_name || am.email || "Unassigned";
}

/** Editable client record (clients table without the status mirror dropped in 0004). */
export type Client = Omit<Database["public"]["Tables"]["clients"]["Row"], "status">;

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
  // 0008 funnel metrics (NULL when no counted report filled the field)
  page_views: number | null;
  sales: number | null;
  revenue: number | null;
  /** page_views / clicks x 100 (percent). */
  connect_rate: number | null;
  cost_per_sale: number | null;
  /** revenue / spend (ratio). */
  roas: number | null;
  previous_report_count: number;
  previous_clicks: number | null;
  previous_page_views: number | null;
  previous_sales: number | null;
  previous_revenue: number | null;
  previous_connect_rate: number | null;
  previous_cost_per_booked_call: number | null;
  previous_roas: number | null;
};

// --- Manager aggregate per internal owner (view am_operation_overview) ---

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

/** Inactive (paused or churned) clients stay out of every indicator; the flag comes from client_overview. */
export function onlyActive<T extends { is_inactive: boolean }>(rows: readonly T[]) {
  return rows.filter((row) => !row.is_inactive);
}

export function fmtMoney(v: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v);
}
