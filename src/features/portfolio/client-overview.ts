import type { Database, Tables } from "@/integrations/supabase/types";

type Enums = Database["public"]["Enums"];

/**
 * One row of public.client_overview: the canonical read model every screen and
 * report uses for client indicators. Each rule (stage n/7, assets approved of 9,
 * VSL recorded, paused, inactive, ads live, building, stalled, needs attention,
 * risk score, month to date) is computed once, in that view. The app only
 * renders these values; it never recomputes them. See docs/DATA_MODEL.md.
 */
export type ClientOverviewRow = {
  client_id: string;
  name: string;
  business: string | null;
  /** CP name from client_partners (0007). */
  client_partner: string | null;
  client_partner_id: string | null;
  assigned_am_id: string | null;
  status_id: string;
  status_key: string;
  status_name: string;
  status_color: string;
  status_behavior: Enums["client_status"];
  offer: Enums["client_offer"] | null;
  niche_id: string | null;
  /** Niche name from niches (0007). */
  niche_name: string | null;
  onboarding_form: Enums["onboarding_form_status"] | null;
  ticket: number | null;
  /** Deprecated (0012): use close_model_id / close_model_name. Dropped later. */
  close_model: Enums["close_model"] | null;
  monthly_ad_budget: number | null;
  /** Deprecated (0012): use crm_id / crm_name. Dropped later. */
  crm: string | null;
  website_platform: string | null;
  ad_account_id: string | null;
  phase: Enums["client_phase"];
  missing_from_client: string | null;
  next_step: string | null;
  links: string | null;
  notes: string | null;
  last_update: string;
  created_at: string;
  updated_at: string;
  /** 1-7, null while paused. */
  stage_number: number | null;
  stage_total: number;
  stage_pct: number | null;
  assets_total: number;
  assets_done: number;
  assets_in_progress: number;
  assets_sent: number;
  assets_not_approved: number;
  assets_not_started: number;
  assets_pct: number;
  vsl_recorded: boolean;
  last_asset_update: string | null;
  ad_tests_total: number;
  ad_tests_live: number;
  ad_tests_winners: number;
  is_paused: boolean;
  is_churned: boolean;
  is_inactive: boolean;
  in_pipeline: boolean;
  /** Board column: the stage, Paused, or null for churned clients. */
  pipeline_column: Enums["client_phase"] | null;
  ads_live: boolean;
  is_building: boolean;
  days_since_update: number;
  is_stalled: boolean;
  attention_reasons: AttentionReasonKey[];
  needs_attention: boolean;
  risk_score: number;
  mtd_report_count: number;
  mtd_covered_from: string | null;
  mtd_covered_to: string | null;
  mtd_covered_days: number;
  mtd_spend: number | null;
  mtd_impressions: number | null;
  mtd_clicks: number | null;
  mtd_leads: number | null;
  mtd_booked_calls: number | null;
  mtd_ctr: number | null;
  mtd_cpc: number | null;
  mtd_cpl: number | null;
  mtd_cost_per_booked_call: number | null;
  mtd_page_views: number | null;
  mtd_sales: number | null;
  mtd_revenue: number | null;
  /** Percent (page views / clicks x 100). */
  mtd_connect_rate: number | null;
  mtd_cost_per_sale: number | null;
  /** Ratio (revenue / spend). */
  mtd_roas: number | null;
  /** Percent (0009): leads / page views of the reports that have page views. */
  mtd_opt_in_rate: number | null;
  /** Percent (0009): bookings / leads. */
  mtd_booking_rate: number | null;
  /** Percent (0009): sales / bookings of the reports that have sales. */
  mtd_close_rate: number | null;
  close_model_id: string | null;
  /** Close model name from close_models (0012). */
  close_model_name: string | null;
  crm_id: string | null;
  /** CRM name from crms (0012). */
  crm_name: string | null;
};

/**
 * A client record as edited in forms: the clients table columns plus the CP
 * name from client_overview for display (clients.client_partner, the old text
 * mirror, was dropped in 0010; the name is never written back).
 */
export type ClientRecord = Tables<"clients"> & {
  /** CP name from client_partners (display only; edit client_partner_id). */
  client_partner: string | null;
  /** Close model name from close_models (display only; edit close_model_id). */
  close_model_name: string | null;
  /** CRM name from crms (display only; edit crm_id). */
  crm_name: string | null;
};

/** Reason keys produced by client_overview.attention_reasons, in urgency order. */
export const ATTENTION_REASON_KEYS = [
  "not_approved",
  "waiting_on_client",
  "onboarding_incomplete",
  "no_report",
  "no_next_step",
  "next_step_waiting",
  "stalled",
] as const;
export type AttentionReasonKey = (typeof ATTENTION_REASON_KEYS)[number];

export type AttentionReason = {
  key: AttentionReasonKey;
  label: string;
  tone: "critical" | "warning";
};

type ReasonRow = Pick<
  ClientOverviewRow,
  | "attention_reasons"
  | "assets_not_approved"
  | "missing_from_client"
  | "next_step"
  | "days_since_update"
>;

/** Display label of one reason. The rule itself lives in the database. */
export function attentionReasonLabel(key: AttentionReasonKey, row: ReasonRow): string {
  switch (key) {
    case "not_approved":
      return `${row.assets_not_approved} asset${row.assets_not_approved === 1 ? "" : "s"} not approved`;
    case "waiting_on_client":
      return `Waiting on client: ${row.missing_from_client?.trim() ?? ""}`;
    case "onboarding_incomplete":
      return "Onboarding form incomplete";
    case "no_report":
      return "No report this month";
    case "no_next_step":
      return "Next step missing";
    case "next_step_waiting":
      return `Next step waiting: ${row.next_step?.trim() ?? ""}`;
    case "stalled":
      return `No update in ${row.days_since_update} days`;
  }
}

/** The client's attention reasons with labels, in the order the database ranks them. */
export function attentionReasons(row: ReasonRow): AttentionReason[] {
  return row.attention_reasons.map((key) => ({
    key,
    label: attentionReasonLabel(key, row),
    tone: key === "not_approved" ? "critical" : "warning",
  }));
}

export function hasReason(
  row: Pick<ClientOverviewRow, "attention_reasons">,
  key: AttentionReasonKey,
) {
  return row.attention_reasons.includes(key);
}

const NUMERIC_FIELDS = [
  "ticket",
  "monthly_ad_budget",
  "mtd_spend",
  "mtd_impressions",
  "mtd_clicks",
  "mtd_leads",
  "mtd_booked_calls",
  "mtd_ctr",
  "mtd_cpc",
  "mtd_cpl",
  "mtd_cost_per_booked_call",
  "mtd_page_views",
  "mtd_sales",
  "mtd_revenue",
  "mtd_connect_rate",
  "mtd_cost_per_sale",
  "mtd_roas",
  "mtd_opt_in_rate",
  "mtd_booking_rate",
  "mtd_close_rate",
] as const;

/**
 * Normalizes a raw view row: PostgREST returns numeric columns as numbers or
 * strings depending on size, and every view column is nullable in the
 * generated types. Unknown reason keys are dropped instead of crashing.
 */
export function toClientOverviewRow(raw: Record<string, unknown>): ClientOverviewRow {
  const row = { ...raw } as Record<string, unknown>;
  for (const field of NUMERIC_FIELDS) {
    const value = row[field];
    row[field] = value === null || value === undefined || value === "" ? null : Number(value);
  }
  const reasons = Array.isArray(row["attention_reasons"])
    ? (row["attention_reasons"] as string[])
    : [];
  row["attention_reasons"] = reasons.filter((key): key is AttentionReasonKey =>
    (ATTENTION_REASON_KEYS as readonly string[]).includes(key),
  );
  return row as unknown as ClientOverviewRow;
}

/** The editable client record carried by an overview row. */
export function clientFromOverview(row: ClientOverviewRow): ClientRecord {
  return {
    id: row.client_id,
    name: row.name,
    business: row.business,
    client_partner: row.client_partner,
    client_partner_id: row.client_partner_id,
    assigned_am_id: row.assigned_am_id,
    status_id: row.status_id,
    offer: row.offer,
    niche_id: row.niche_id,
    onboarding_form: row.onboarding_form,
    ticket: row.ticket,
    close_model: row.close_model,
    close_model_id: row.close_model_id ?? null,
    close_model_name: row.close_model_name ?? null,
    monthly_ad_budget: row.monthly_ad_budget,
    crm: row.crm,
    crm_id: row.crm_id ?? null,
    crm_name: row.crm_name ?? null,
    website_platform: row.website_platform,
    ad_account_id: row.ad_account_id,
    phase: row.phase,
    missing_from_client: row.missing_from_client,
    next_step: row.next_step,
    links: row.links,
    notes: row.notes,
    last_update: row.last_update,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
