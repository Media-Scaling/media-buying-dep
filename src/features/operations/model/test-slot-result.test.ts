import assert from "node:assert/strict";
import { isScheduledLaunch, parseTestSlotResult } from "./test-slot-result.ts";

const emptyDraft = {
  testStartedAt: "",
  product: "",
  geo: "",
  spend: "",
  currency: "USD" as const,
  result: "" as const,
  revenue: "",
};

assert.deepEqual(parseTestSlotResult(emptyDraft), {
  test_started_at: null,
  spend: null,
  currency: "USD",
  result: null,
  roas: null,
  revenue: null,
});

assert.deepEqual(
  parseTestSlotResult({
    ...emptyDraft,
    testStartedAt: "2026-09-22",
    product: "Product A",
    geo: "US",
    spend: "1,234.56",
    currency: "EUR",
    result: "Winner",
    revenue: "3.086,40",
  }),
  {
    test_started_at: "2026-09-22",
    spend: 1234.56,
    currency: "EUR",
    result: "Winner",
    roas: 2.5,
    revenue: 3086.4,
  },
);

assert.throws(
  () => parseTestSlotResult({ ...emptyDraft, result: "Retest" }),
  /Complete Actual launch date, Product, GEO, Spend greater than zero, and Revenue/,
);

assert.throws(
  () => parseTestSlotResult({ ...emptyDraft, spend: "-1" }),
  /Spend must be at least 0/,
);

assert.deepEqual(
  parseTestSlotResult({ ...emptyDraft, testStartedAt: "2026-09-22", spend: "250" }),
  {
    test_started_at: "2026-09-22",
    spend: 250,
    currency: "USD",
    result: null,
    roas: null,
    revenue: null,
  },
);

// Future launch dates are allowed (scheduled campaigns), but without a final result.
assert.deepEqual(
  parseTestSlotResult({ ...emptyDraft, testStartedAt: "2026-12-10", product: "P" }, "2026-10-12")
    .test_started_at,
  "2026-12-10",
);
assert.throws(
  () =>
    parseTestSlotResult(
      {
        ...emptyDraft,
        testStartedAt: "2026-12-10",
        product: "P",
        geo: "US",
        spend: "10",
        revenue: "20",
        result: "Winner" as never,
      },
      "2026-10-12",
    ),
  /scheduled for a future date/,
);
assert.equal(isScheduledLaunch("2026-12-10", "2026-10-12"), true);
assert.equal(isScheduledLaunch("2026-10-12", "2026-10-12"), false);
assert.equal(isScheduledLaunch(null, "2026-10-12"), false);

console.log("test-slot result tests passed");
