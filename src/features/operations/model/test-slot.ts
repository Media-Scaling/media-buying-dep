import type { PricingCurrency } from "../../../lib/am.ts";

export const SLOT_STATUS = ["Not started", "In progress", "Done"] as const;
export type SlotStatus = (typeof SLOT_STATUS)[number];

export const TEST_RESULTS = ["Winner", "Loser", "Retest"] as const;
export type TestResult = (typeof TEST_RESULTS)[number];

export const slotStatusTone: Record<SlotStatus, string> = {
  "Not started": "bg-muted text-muted-foreground",
  "In progress": "bg-warning-soft text-warning",
  Done: "bg-success-soft text-success",
};

export const testResultTone: Record<TestResult, string> = {
  Winner: "bg-success-soft text-success",
  Loser: "bg-destructive-soft text-destructive",
  Retest: "bg-warning-soft text-warning",
};

export type TestSlot = {
  id: string;
  client_id: string;
  slot_number: number;
  product: string | null;
  funnel_url: string | null;
  images_url: string | null;
  ads_url: string | null;
  geo: string | null;
  test_started_at: string | null;
  result: TestResult | null;
  spend: number | null;
  currency: PricingCurrency;
  roas: number | null;
  revenue: number | null;
  stripe_shopify_status: SlotStatus;
  domain_status: SlotStatus;
  tech_qa_status: SlotStatus;
  funnel_deadline: string | null;
  full_launch_deadline: string | null;
  created_at: string;
  updated_at: string;
};

export type TestSlotSummaryRow = {
  client_id: string;
  products_filled: number;
  funnels_shipped: number;
  fully_launched: number;
  stuck_in_qa: number;
  overdue_funnels: number;
  funnels_due_soon: number;
  overdue_launches: number;
  launches_due_soon: number;
  overdue_slots?: number;
  slots_due_soon?: number;
  next_launch_deadline?: string | null;
  last_launch_date?: string | null;
};

function dateOnly(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function isPastDate(value: string | null) {
  if (!value) return false;
  return new Date(`${value}T00:00:00`).getTime() < dateOnly(new Date()).getTime();
}

function isWithinNextDays(value: string | null, days: number) {
  if (!value) return false;
  const start = dateOnly(new Date());
  const end = new Date(start);
  end.setDate(end.getDate() + days);
  const timestamp = new Date(`${value}T00:00:00`).getTime();
  return timestamp >= start.getTime() && timestamp <= end.getTime();
}

export function slotHasProduct(slot: Pick<TestSlot, "product">) {
  return Boolean(slot.product?.trim());
}

export function slotIsShipped(slot: Pick<TestSlot, "funnel_url">) {
  return Boolean(slot.funnel_url?.trim());
}

export function slotIsFullyLaunched(slot: Pick<TestSlot, "product" | "test_started_at">) {
  return (
    slotHasProduct(slot) && Boolean(slot.test_started_at) && !isFutureDate(slot.test_started_at)
  );
}

export function slotIsStuckInQa(
  slot: Pick<TestSlot, "product" | "funnel_url" | "tech_qa_status" | "test_started_at">,
) {
  return slotIsShipped(slot) && !slotIsFullyLaunched(slot) && slot.tech_qa_status !== "Done";
}

/** Canonical launch deadline (funnel_deadline), as in the database views since V19. */
export function testSlotDeadline(slot: Pick<TestSlot, "funnel_deadline" | "full_launch_deadline">) {
  return slot.funnel_deadline ?? slot.full_launch_deadline;
}

type TestSlotDeadlineState = Pick<
  TestSlot,
  | "product"
  | "funnel_url"
  | "tech_qa_status"
  | "test_started_at"
  | "funnel_deadline"
  | "full_launch_deadline"
>;

export function slotIsOverdue(slot: TestSlotDeadlineState) {
  return slotHasProduct(slot) && !slotIsFullyLaunched(slot) && isPastDate(testSlotDeadline(slot));
}

export function slotIsDueSoon(slot: TestSlotDeadlineState) {
  return (
    slotHasProduct(slot) &&
    !slotIsFullyLaunched(slot) &&
    isWithinNextDays(testSlotDeadline(slot), 7)
  );
}

export function clientHasZeroTests(slots: Array<Pick<TestSlot, "product">>) {
  return slots.every((slot) => !slotHasProduct(slot));
}

export function slotStateLabel(slot: TestSlot): { label: string; tone: string } {
  if (slotIsFullyLaunched(slot))
    return { label: "Fully launched", tone: "bg-success/12 text-success border-success/30" };
  if (slotHasProduct(slot) && isFutureDate(slot.test_started_at))
    return { label: "Scheduled", tone: "bg-primary/10 text-primary border-primary/30" };
  if (slotIsStuckInQa(slot))
    return {
      label: "Stuck in QA",
      tone: "bg-destructive/10 text-destructive border-destructive/30",
    };
  if (slotIsShipped(slot))
    return { label: "Shipped", tone: "bg-primary/10 text-primary border-primary/30" };
  if (slotHasProduct(slot))
    return { label: "In setup", tone: "bg-warning/15 text-warning border-warning/40" };
  return { label: "Empty", tone: "bg-muted text-muted-foreground border-border" };
}

/**
 * Earliest launch deadline among slots with a product that have not launched yet.
 * Same rule as client_test_slot_summary.next_launch_deadline in the database.
 */
export function nextLaunchDeadline(slots: readonly TestSlotDeadlineState[]) {
  const deadlines = slots
    .filter((slot) => slotHasProduct(slot) && !slotIsFullyLaunched(slot))
    .map((slot) => testSlotDeadline(slot))
    .filter((deadline): deadline is string => Boolean(deadline))
    .sort();
  return deadlines[0] ?? null;
}

/** Most recent actual launch date (today or earlier). Mirrors last_launch_date. */
export function lastLaunchDate(slots: readonly TestSlotDeadlineState[]) {
  const launches = slots
    .filter((slot) => slotIsFullyLaunched(slot))
    .map((slot) => slot.test_started_at)
    .filter((date): date is string => Boolean(date))
    .sort();
  return launches.at(-1) ?? null;
}

function isFutureDate(value: string | null) {
  if (!value) return false;
  return new Date(`${value}T00:00:00`).getTime() > dateOnly(new Date()).getTime();
}
