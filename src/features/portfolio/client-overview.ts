import type { Database, Tables } from "@/integrations/supabase/types";

type Enums = Database["public"]["Enums"];

/**
 * One row of public.client_overview: the canonical read model every screen and
 * report uses for client indicators. Each rule (stage n/7, requirements approved,
 * VSL recorded, paused, inactive, ads live, building, stalled, risk score,
 * month to date) is computed once, in that view. The app only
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
  ad_account_id: string | null;
  phase: Enums["client_phase"];
  links: string | null;
  last_update: string;
  created_at: string;
  updated_at: string;
  /** 1-7, null while paused. */
  stage_number: number | null;
  stage_total: number;
  stage_pct: number | null;
  /** Active requirements of every stage (0014; named after the old 9 assets). */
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
  /** Active requirements of the current stage (0014); 0 when paused or the stage has none. */
  stage_requirements_total: number;
  /** Of those, how many are Approved. */
  stage_requirements_done: number;
  /** When the client entered its current phase (0016). */
  stage_entered_at: string | null;
  /** Business days since stage_entered_at (0016); null until the migration is applied. */
  days_in_stage: number | null;
  /** Day the ads are expected to go live, YYYY-MM-DD (0024). */
  expected_launch_date: string | null;
  /** Day the client left Go live for Optimize or Scale, YYYY-MM-DD (0024). */
  launched_on: string | null;
  /** launched | overdue | on_track | no_date (0024); read with launchStatusOf(). */
  launch_status: string | null;
  /** Days past expected_launch_date; above 0 only when overdue (0024). */
  days_overdue: number | null;
};

/**
 * A client record as edited in forms: the clients table columns the app reads
 * and writes, plus the CP name from client_overview for display
 * (clients.client_partner, the old text mirror, was dropped in 0010; the name
 * is never written back). The free-text process fields still in the table are
 * no longer part of the app, so they are left out on purpose.
 */
export type ClientRecord = Pick<
  Tables<"clients">,
  | "id"
  | "name"
  | "business"
  | "client_partner_id"
  | "assigned_am_id"
  | "status_id"
  | "offer"
  | "niche_id"
  | "onboarding_form"
  | "ticket"
  | "close_model"
  | "close_model_id"
  | "monthly_ad_budget"
  | "crm"
  | "crm_id"
  | "ad_account_id"
  | "phase"
  | "links"
  | "last_update"
  | "created_at"
  | "updated_at"
> & {
  /** CP name from client_partners (display only; edit client_partner_id). */
  client_partner: string | null;
  /** Close model name from close_models (display only; edit close_model_id). */
  close_model_name: string | null;
  /** CRM name from crms (display only; edit crm_id). */
  crm_name: string | null;
};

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
 * generated types.
 */
export function toClientOverviewRow(raw: Record<string, unknown>): ClientOverviewRow {
  const row = { ...raw } as Record<string, unknown>;
  for (const field of NUMERIC_FIELDS) {
    const value = row[field];
    row[field] = value === null || value === undefined || value === "" ? null : Number(value);
  }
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
    ad_account_id: row.ad_account_id,
    phase: row.phase,
    links: row.links,
    last_update: row.last_update,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
