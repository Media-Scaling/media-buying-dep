import type { PricingCurrency } from "../../../lib/am.ts";
import { parseNumberInput } from "../../../lib/numeric-input.ts";
import type { TestResult } from "./test-slot.ts";

export type TestSlotResultDraft = {
  testStartedAt: string;
  product: string;
  geo: string;
  spend: string;
  currency: PricingCurrency;
  result: TestResult | "";
  revenue: string;
};

export type ParsedTestSlotResult = {
  test_started_at: string | null;
  spend: number | null;
  currency: PricingCurrency;
  result: TestResult | null;
  roas: number | null;
  revenue: number | null;
};

export function parseTestSlotResult(
  draft: TestSlotResultDraft,
  today: string = localDateInput(),
): ParsedTestSlotResult {
  const spend = parseMetric(draft.spend, "Spend");
  const revenue = parseMetric(draft.revenue, "Revenue");
  const roas = calculateTestSlotRoas(spend, revenue);

  if (draft.result) {
    const missing = [
      !draft.testStartedAt && "Actual launch date",
      !draft.product.trim() && "Product",
      !draft.geo.trim() && "GEO",
      (spend === null || spend <= 0) && "Spend greater than zero",
      revenue === null && "Revenue",
    ].filter(Boolean) as string[];

    if (missing.length > 0) {
      throw new Error(`Complete ${formatList(missing)} before selecting a final result.`);
    }
    // A future launch date means the test is scheduled: there is no result yet.
    if (draft.testStartedAt > today) {
      throw new Error(
        "This test is scheduled for a future date. Record the final result after it launches.",
      );
    }
  }

  return {
    test_started_at: draft.testStartedAt || null,
    spend,
    currency: draft.currency,
    result: draft.result || null,
    roas,
    revenue,
  };
}

export function calculateTestSlotRoas(spend: number | null, revenue: number | null) {
  return spend !== null && spend > 0 && revenue !== null ? revenue / spend : null;
}

export function previewTestSlotRoas(spend: string, revenue: string) {
  const parsedSpend = parseNumberInput(spend, { label: "Spend", min: 0 });
  const parsedRevenue = parseNumberInput(revenue, { label: "Revenue", min: 0 });
  if (!parsedSpend.ok || !parsedRevenue.ok) return null;
  return calculateTestSlotRoas(parsedSpend.value, parsedRevenue.value);
}

/** Today's date (YYYY-MM-DD) in the viewer's timezone. */
export function localDateInput(now = new Date()) {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

/** True when the launch date is after today: the test is scheduled, not launched. */
export function isScheduledLaunch(date: string | null | undefined, today = localDateInput()) {
  return Boolean(date) && (date as string) > today;
}

export function numberToTestResultInput(value: number | null) {
  return value === null ? "" : String(value);
}

function parseMetric(raw: string, label: string) {
  const parsed = parseNumberInput(raw, { label, min: 0 });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function formatList(items: string[]) {
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}
