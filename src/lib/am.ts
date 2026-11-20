import { formatCurrency, formatDate as formatDisplayDate, formatRoasValue } from "./format.ts";

export const CLIENT_STATUS = ["Start", "Onboarding", "Live", "Sleeping"] as const;
export const CLIENT_PRIORITY = ["Critical", "High", "Medium", "Low"] as const;
export const CLIENT_PROGRAM = ["Old DFY", "AI Agents"] as const;
export const CLIENT_PACKAGE = ["VIP", "Accelerator", "Incubator", "Launchpad"] as const;
export const USER_ROLES = ["admin", "manager", "account_manager", "tech"] as const;

export type ClientStatus = (typeof CLIENT_STATUS)[number];
export type ClientPriority = (typeof CLIENT_PRIORITY)[number];
export type ClientProgram = (typeof CLIENT_PROGRAM)[number];
export type ClientPackage = (typeof CLIENT_PACKAGE)[number];
export type UserRole = (typeof USER_ROLES)[number];

export const WAITING_ON = ["Client", "Account Manager", "Tech", "Media Buyer", "External"] as const;
export type WaitingOn = (typeof WAITING_ON)[number];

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

/**
 * Estilos de etiqueta.
 *
 * Só o visual mudou na V14: fundo claro + texto saturado no lugar de borda fina,
 * para casar com a paleta da marca. Qual estado recebe qual cor é
 * exatamente o que já era antes — não mude sem combinar.
 */
const TONE = {
  neutral: "bg-muted text-muted-foreground",
  brand: "bg-primary-soft text-primary",
  overdue: "bg-destructive-soft text-destructive",
  attention: "bg-warning-soft text-warning",
  onTarget: "bg-success-soft text-success",
} as const;

export function amDisplayName(am: Pick<AccountManager, "full_name" | "email"> | null | undefined) {
  if (!am) return "Unassigned";
  return am.full_name || am.email || "Unassigned";
}

export type Client = {
  id: string;
  name: string;
  email: string | null;
  status: ClientStatus;
  status_id: string | null;
  priority: ClientPriority;
  program: ClientProgram;
  package: ClientPackage;
  primary_product_id: string | null;
  primary_product_code: string | null;
  primary_product_name: string | null;
  assigned_am_id: string | null;
  checklist_template_version_id: string;
  funnels_ready: boolean | null;
  ads_launched: string | null;
  blocker_notes: string | null;
  store_name: string | null;
  shopify_link: string | null;
  meta_bm_name: string | null;
  ad_account_id: string | null;
  ad_account_name: string | null;
  pixel_id: string | null;
  page_name: string | null;
  slack_channel: string | null;
  slack_channel_id: string | null;
  date_joined: string | null;
  notes: string | null;
  next_action: string | null;
  waiting_on: WaitingOn | null;
  action_due_date: string | null;
  operational_updated_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Progress = {
  client_id: string;
  total_count: number;
  done_count: number;
  current_phase: number;
  last_checklist_update: string | null;
};

export const OPERATIONAL_STAGE_KEYS = [
  "pending_access",
  "product_definition",
  "page_building",
  "technical_qa",
  "creative_production",
  "campaign_setup",
  "ready_to_launch",
  "launch_verification",
  "needs_review",
] as const;

export type OperationalStageKey = (typeof OPERATIONAL_STAGE_KEYS)[number];

export const operationalStageLabel: Record<OperationalStageKey, string> = {
  pending_access: "Pending access",
  product_definition: "Product and test definition",
  page_building: "Page building",
  technical_qa: "Technical QA",
  creative_production: "Creative production",
  campaign_setup: "Campaign setup",
  ready_to_launch: "Ready to launch",
  launch_verification: "Launch verification",
  needs_review: "Needs review",
};

export const OPERATIONAL_STAGE_OPTIONS = OPERATIONAL_STAGE_KEYS.filter(
  (stage): stage is Exclude<OperationalStageKey, "needs_review"> => stage !== "needs_review",
);

export type TemplateItem = {
  id: string;
  template_version_id: string;
  phase_id: string;
  item_key: string;
  phase_number: number;
  phase_name: string;
  item_order: number;
  item_text: string;
  operational_stage_key: OperationalStageKey;
  is_required: boolean;
  is_active: boolean;
};

export type ChecklistItem = {
  id: string;
  client_id: string;
  template_item_id: string;
  template_version_id: string;
  item_key: string;
  retired_at: string | null;
  /** Set when the task was removed for this client only (kept for history and restore). */
  excluded_at?: string | null;
  status: "Pendente" | "Feito";
  notes: string | null;
};

/** Tasks that count for a client: everything except tasks removed for that client. */
export function countedChecklistItems<T extends Pick<ChecklistItem, "excluded_at">>(
  items: readonly T[],
) {
  return items.filter((item) => !item.excluded_at);
}

/** Matches the database's first-pending-item order, including reordered phases. */
export function nextChecklistItem(
  template: readonly TemplateItem[],
  items: readonly ChecklistItem[],
) {
  const itemByTemplate = new Map(items.map((item) => [item.template_item_id, item]));
  return [...template]
    .filter((item) => item.is_active && !itemByTemplate.get(item.id)?.excluded_at)
    .sort((a, b) => a.phase_number - b.phase_number || a.item_order - b.item_order)
    .find((item) => itemByTemplate.get(item.id)?.status !== "Feito");
}

export function pct(done: number, total: number) {
  if (!total) return 0;
  return Math.round((done / total) * 100);
}

/** Empty input means "no value", not zero — used by every numeric form field. */
export function toNumOrNull(v: string) {
  return v.trim() === "" ? null : Number(v);
}

export const priorityTone: Record<ClientPriority, string> = {
  Critical: TONE.overdue,
  High: TONE.attention,
  Medium: TONE.neutral,
  Low: TONE.neutral,
};

export const statusTone: Record<ClientStatus, string> = {
  Start: TONE.neutral,
  Onboarding: TONE.attention,
  Live: TONE.onTarget,
  Sleeping: TONE.neutral,
};

export const COMMITMENT_STATUS = ["New Handoff", "In Progress", "Live", "Closed"] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUS)[number];

export type Commitment = {
  id: string;
  client_id: string;
  description: string;
  status: CommitmentStatus;
  due_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export const commitmentStatusTone: Record<CommitmentStatus, string> = {
  "New Handoff": TONE.attention,
  "In Progress": TONE.brand,
  Live: TONE.onTarget,
  Closed: TONE.neutral,
};

const OPEN_COMMITMENT_STATUSES: readonly CommitmentStatus[] = ["New Handoff", "In Progress"];

export function isCommitmentOpen(status: CommitmentStatus) {
  return OPEN_COMMITMENT_STATUSES.includes(status);
}

export function isCommitmentOverdue(dueDate: string | null | undefined, status: CommitmentStatus) {
  if (!dueDate || !isCommitmentOpen(status)) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${dueDate}T00:00:00`).getTime() < today.getTime();
}

export const formatDate = formatDisplayDate;

export type PerformanceReport = {
  id: string;
  client_id: string;
  period: string;
  period_end: string;
  spend: number | null;
  revenue: number | null;
  ctr: number | null;
  connect_rate: number | null;
  atc: number | null;
  ic: number | null;
  purchases: number | null;
  /** Calculated by the database: revenue ÷ spend. */
  roas: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type ReportCampaign = {
  id: string;
  report_id: string;
  campaign_name: string;
  spend: number | null;
  revenue: number | null;
  ctr: number | null;
  connect_rate: number | null;
  atc: number | null;
  ic: number | null;
  purchases: number | null;
  /** Calculated by the database: revenue ÷ spend. */
  roas: number | null;
};

/**
 * Current month to date for one client, consolidated from its reports. Every
 * day counts once: on overlapping days the most specific period wins, followed
 * by month fit and recency, and each report contributes only the share of its
 * metrics for the days it owns.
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
  revenue: number | null;
  roas: number | null;
  ctr: number | null;
  connect_rate: number | null;
  atc: number | null;
  ic: number | null;
  purchases: number | null;
  previous_window_start: string;
  previous_window_end: string;
  previous_covered_days: number;
  previous_spend: number | null;
  previous_revenue: number | null;
  previous_roas: number | null;
};

export const ROAS_TARGET = 3;

export type RoasFlag = "below" | "at" | "above";

export function roasFlag(roas: number | null | undefined): RoasFlag | null {
  if (roas === null || roas === undefined) return null;
  if (roas < ROAS_TARGET) return "below";
  if (roas > ROAS_TARGET) return "above";
  return "at";
}

export const roasFlagTone: Record<RoasFlag, string> = {
  below: TONE.overdue,
  at: TONE.attention,
  above: TONE.onTarget,
};

/** Tone for a check that passes or fails (margin floor, target ROAS). */
export const passFailTone = {
  pass: TONE.onTarget,
  fail: TONE.overdue,
} as const;

export const roasFlagLabel: Record<RoasFlag, string> = {
  below: "Below target",
  at: "At target",
  above: "Above target",
};

// --- Operation view (manager) ---
// Rows come from the aggregating views created in V7 — one row per AM / per client,
// so these pages never pull every slot and report into the browser.

export type AmOperationRow = {
  am_id: string | null;
  clients: number;
  clients_start: number;
  clients_onboarding: number;
  clients_live: number;
  clients_sleeping: number;
  clients_critical: number;
  clients_high: number;
  checklist_done: number;
  checklist_total: number;
  tests_running: number;
  funnels_shipped: number;
  fully_launched: number;
  stuck_in_qa: number;
  overdue_slots: number;
  due_soon_slots: number;
  open_commitments: number;
  overdue_commitments: number;
  clients_zero_tests: number;
  clients_below_roas: number;
  clients_no_report: number;
  clients_stale: number;
  spend: number;
  revenue_est: number;
};

export type ClientRiskRow = {
  client_id: string;
  name: string;
  status: ClientStatus;
  status_id: string | null;
  priority: ClientPriority;
  assigned_am_id: string | null;
  current_phase: number;
  current_phase_key?: string | null;
  current_phase_name?: string | null;
  current_phase_order?: number | null;
  checklist_template_version_id?: string | null;
  next_launch_deadline?: string | null;
  last_launch_date?: string | null;
  checklist_done: number;
  checklist_total: number;
  days_since_movement: number;
  products_filled: number;
  funnels_shipped: number;
  fully_launched: number;
  stuck_in_qa: number;
  overdue_slots: number;
  due_soon_slots: number;
  open_commitments: number;
  overdue_commitments: number;
  /** Month-to-date ROAS (see ClientPerformanceMonthToDate). */
  latest_roas: number | null;
  /** Month-to-date spend. */
  latest_spend: number | null;
  /** Month-to-date revenue. */
  latest_revenue?: number | null;
  /** First day with report data this month; null when nothing was logged. */
  latest_period: string | null;
  latest_period_end?: string | null;
  risk_score: number;
  operational_stage?: string;
  current_operational_stage_key?: OperationalStageKey | null;
  current_checklist_item?: string | null;
  next_action?: string | null;
  waiting_on?: WaitingOn | null;
  action_due_date?: string | null;
  blocker_notes?: string | null;
  operational_updated_at?: string | null;
  action_overdue?: boolean;
};

/** Spend-weighted ROAS: total revenue ÷ total spend. */
export function blendedRoas(revenueEst: number, spend: number) {
  return spend > 0 ? revenueEst / spend : null;
}

/** Days without checklist movement before a client counts as stalled (mirrors the V7 view). */
export const STALE_DAYS = 14;

/**
 * Inactive accounts (status behavior "Sleeping", shown as e.g. "Offload" or "Inactive")
 * are not worked actively and are left out of every indicator in the app.
 */
export function isInactiveStatus(status: ClientStatus | null | undefined) {
  return status === "Sleeping";
}

export function onlyActive<T extends { status: ClientStatus }>(rows: readonly T[]) {
  return rows.filter((row) => !isInactiveStatus(row.status));
}

// --- Pricing calculator (replica of the "Clients Profitability Check" sheet) ---

export type PricingCurrency = string;

export type CurrencyDefinition = {
  code: string;
  name: string;
  symbol: string | null;
  rate_to_usd: number;
  display_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type PricingAssumptions = {
  id: string;
  payment_fee_pct: number;
  refund_rate_pct: number;
  margin_floor: number;
  target_roas: number;
  updated_at: string;
};

export type ProductPricingCheck = {
  id: string;
  client_id: string;
  product: string;
  currency: PricingCurrency;
  price_local: number;
  cogs: number | null;
  shipping: number | null;
  other_costs: number | null;
  orders: number | null;
  ad_spend: number | null;
  refunds_actual: number | null;
  actual_revenue_local: number | null;
  actual_revenue_usd: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type MissingReason = "COGS" | "Orders" | "Ad Spend";
export type Missing = { missing: MissingReason };

export function isMissing<T>(v: T | Missing): v is Missing {
  return typeof v === "object" && v !== null && "missing" in v;
}

export type PassFail = { pass: boolean; label: string };

export type PricingCalc = {
  price_usd: number;
  revenue: number;
  payment_fees: number;
  refunds_used: number;
  cpa_actual: number | null;
  actual_roas: number | null;
  roas_vs_target: PassFail | Missing;
  recommended_max_cpa: number | Missing;
  margin_per_unit: number | Missing;
  profit_margin_pct: number | Missing;
  sop_floor: PassFail | Missing;
  true_breakeven_roas: number | Missing;
  net_profit: number | Missing;
  recommended_price: number | Missing;
  recommendation: string;
};

export function calcPricing(
  check: ProductPricingCheck,
  a: PricingAssumptions,
  rateToUsd = 1,
): PricingCalc {
  const rate = rateToUsd;
  const priceUsd = check.price_local * rate;
  const shipping = check.shipping ?? 0;
  const otherCosts = check.other_costs ?? 0;
  const orders = check.orders ?? 0;

  let revenue: number;
  if (check.actual_revenue_usd != null) revenue = check.actual_revenue_usd;
  else if (check.actual_revenue_local != null) revenue = check.actual_revenue_local * rate;
  else revenue = priceUsd * orders;

  const paymentFees = revenue * (a.payment_fee_pct / 100);
  const refundsUsed =
    check.refunds_actual != null ? check.refunds_actual : revenue * (a.refund_rate_pct / 100);

  const hasAdSpend = check.ad_spend != null;
  const hasOrders = check.orders != null && check.orders > 0;
  const hasCogs = check.cogs != null;

  const cpaActual = hasAdSpend && hasOrders ? check.ad_spend! / check.orders! : null;
  const actualRoas = hasAdSpend && check.ad_spend! > 0 ? revenue / check.ad_spend! : null;

  const roasVsTarget: PassFail | Missing = !hasAdSpend
    ? { missing: "Ad Spend" }
    : {
        pass: (actualRoas ?? 0) >= a.target_roas,
        label: `${(actualRoas ?? 0) >= a.target_roas ? "PASS" : "FAIL"} — ${fmtRoas(actualRoas ?? 0)} (target ${fmtRoas(a.target_roas)})`,
      };

  const missing: MissingReason | null = !hasCogs
    ? "COGS"
    : !hasOrders
      ? "Orders"
      : !hasAdSpend
        ? "Ad Spend"
        : null;

  let recommendedMaxCpa: number | Missing;
  let marginPerUnit: number | Missing;
  let profitMarginPct: number | Missing;
  let sopFloor: PassFail | Missing;
  let trueBreakevenRoas: number | Missing;
  let netProfit: number | Missing;
  let recommendedPrice: number | Missing;

  if (missing) {
    recommendedMaxCpa = { missing };
    marginPerUnit = { missing };
    profitMarginPct = { missing };
    sopFloor = { missing };
    trueBreakevenRoas = { missing };
    netProfit = { missing };
    recommendedPrice = { missing };
  } else {
    const cogs = check.cogs!;
    const cogsTotal = cogs * orders;
    const shippingTotal = shipping * orders;
    const otherTotal = otherCosts * orders;
    const contribution =
      revenue - cogsTotal - shippingTotal - otherTotal - paymentFees - refundsUsed;
    const np = contribution - check.ad_spend!;
    netProfit = np;
    marginPerUnit = np / orders;
    profitMarginPct = revenue !== 0 ? np / revenue : 0;
    const floorDiff = marginPerUnit - a.margin_floor;
    sopFloor = {
      pass: floorDiff >= 0,
      label:
        floorDiff >= 0
          ? `PASS — ${fmtMoney(floorDiff)} above floor`
          : `FAIL — ${fmtMoney(Math.abs(floorDiff))} below floor`,
    };
    trueBreakevenRoas = contribution > 0 ? revenue / contribution : Number.POSITIVE_INFINITY;

    const revenuePerUnit = revenue / orders;
    const paymentFeePerUnit = paymentFees / orders;
    const refundsPerUnit = refundsUsed / orders;
    const cpaMaxFloor =
      revenuePerUnit -
      cogs -
      shipping -
      otherCosts -
      paymentFeePerUnit -
      refundsPerUnit -
      a.margin_floor;
    const cpaMaxRoas = revenuePerUnit / a.target_roas;
    recommendedMaxCpa = Math.min(cpaMaxFloor, cpaMaxRoas);

    const priceFloor =
      (a.margin_floor + cogs + shipping + otherCosts + cpaActual!) /
      (1 - a.payment_fee_pct / 100 - a.refund_rate_pct / 100);
    const priceRoas = (check.ad_spend! * a.target_roas) / orders;
    recommendedPrice = Math.max(priceFloor, priceRoas);
  }

  let recommendation: string;
  if (missing) {
    recommendation = `Add ${missing}, then re-check.`;
  } else {
    const floorOk = !isMissing(sopFloor) && sopFloor.pass;
    const roasOk = !isMissing(roasVsTarget) && roasVsTarget.pass;
    if (floorOk && roasOk) {
      recommendation = "Pricing and CPA are healthy — no changes needed.";
    } else {
      const price = recommendedPrice as number;
      const bigJump = price > priceUsd * 1.5;
      recommendation = `Raise price to ${fmtMoney(price)} (USD) to clear both the $30 floor and the Target ROAS.${
        bigJump
          ? " That's a big jump; also consider lowering CPA or COGS, or this product may not be viable at this ad cost."
          : ""
      }`;
    }
  }

  return {
    price_usd: priceUsd,
    revenue,
    payment_fees: paymentFees,
    refunds_used: refundsUsed,
    cpa_actual: cpaActual,
    actual_roas: actualRoas,
    roas_vs_target: roasVsTarget,
    recommended_max_cpa: recommendedMaxCpa,
    margin_per_unit: marginPerUnit,
    profit_margin_pct: profitMarginPct,
    sop_floor: sopFloor,
    true_breakeven_roas: trueBreakevenRoas,
    net_profit: netProfit,
    recommended_price: recommendedPrice,
    recommendation,
  };
}

export function fmtMoney(v: number, currency: PricingCurrency = "USD") {
  return formatCurrency(v, currency);
}

export function fmtRoas(v: number) {
  return formatRoasValue(v);
}
