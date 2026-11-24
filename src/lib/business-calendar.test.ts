import { strict as assert } from "node:assert";
import { BUSINESS_TIME_ZONE, businessDate, businessMonthStart } from "./business-calendar.ts";
import { calculateReportMetrics } from "../features/media-buying/report-form.ts";

// Same zone as private.app_time_zone() in migration 0002.
assert.equal(BUSINESS_TIME_ZONE, "America/New_York");

// The business day turns at midnight New York time, not UTC or the browser's zone.
assert.equal(businessDate(new Date("2026-11-21T03:48:00Z")), "2026-11-20");
assert.equal(businessDate(new Date("2026-11-21T05:01:00Z")), "2026-11-21");
assert.equal(businessDate(new Date("2026-07-01T03:59:00Z")), "2026-06-30", "EDT is UTC-4");
assert.equal(businessMonthStart(new Date("2026-12-01T03:00:00Z")), "2026-11-01");

// CTR / CPC / CPL / cost per booked call: the form preview mirrors the
// database generated columns (round to 2 decimals, null when the denominator is 0).
assert.deepEqual(
  calculateReportMetrics({
    spend: 1000,
    impressions: 40000,
    clicks: 600,
    leads: 30,
    booked_calls: 7,
  }),
  {
    ctr: 1.5,
    cpc: 1.67,
    cpl: 33.33,
    cost_per_booked_call: 142.86,
    connect_rate: null,
    cost_per_sale: null,
    roas: null,
    opt_in_rate: null,
    booking_rate: 23.33,
    close_rate: null,
  },
);
assert.deepEqual(
  calculateReportMetrics({ spend: 100, impressions: 0, clicks: 0, leads: 0, booked_calls: 0 }),
  {
    ctr: null,
    cpc: null,
    cpl: null,
    cost_per_booked_call: null,
    connect_rate: null,
    cost_per_sale: null,
    roas: null,
    opt_in_rate: null,
    booking_rate: null,
    close_rate: null,
  },
);

console.log("business calendar and metric checks passed");
