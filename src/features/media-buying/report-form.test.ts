import assert from "node:assert/strict";
import type { PerformanceReport } from "../../lib/am.ts";
import {
  calculateReportMetrics,
  findOverlappingReports,
  findReportForPeriod,
  eachDay,
  previewReportMetrics,
  reportCoverage,
  reportDayOwners,
  formatReportPeriod,
  reportPeriodMode,
  todayDateInput,
  validateReportPeriod,
} from "./report-form.ts";

const reports = [
  {
    id: "report-1",
    client_id: "client-1",
    period: "2026-09-01",
    period_end: "2026-09-30",
    spend: 100,
    impressions: null,
    clicks: null,
    leads: null,
    booked_calls: null,
    ctr: null,
    cpc: null,
    cpl: null,
    cost_per_booked_call: null,
    notes: null,
    created_at: "2026-09-01T00:00:00Z",
    updated_at: "2026-09-01T00:00:00Z",
  },
] satisfies PerformanceReport[];

assert.equal(findReportForPeriod(reports, "2026-09-01", "2026-09-30")?.id, "report-1");
assert.equal(findReportForPeriod(reports, "2026-09-01", "2026-09-01"), null);
assert.equal(findReportForPeriod(reports, "", ""), null);
assert.equal(reportPeriodMode(reports[0]!), "range");
assert.equal(reportPeriodMode({ period: "2026-09-14", period_end: "2026-09-14" }), "daily");
assert.equal(formatReportPeriod("2026-09-14", "2026-09-14"), "Sep 14, 2026");
assert.equal(formatReportPeriod("2026-09-01", "2026-09-14"), "Sep 1, 2026 – Sep 14, 2026");
assert.deepEqual(validateReportPeriod("2026-09-01", "2026-09-14"), {
  periodStart: "2026-09-01",
  periodEnd: "2026-09-14",
});
assert.throws(() => validateReportPeriod("2026-09-14", "2026-09-01"), /end date/i);
assert.equal(todayDateInput(new Date("2026-09-14T16:00:00Z")), "2026-09-14");
// 02:00 UTC is still the previous evening in New York: the business day has not turned yet.
assert.equal(todayDateInput(new Date("2026-11-21T02:00:00Z")), "2026-11-20");

// Calculated metrics (same rules as the database generated columns)
assert.deepEqual(
  calculateReportMetrics({
    spend: 500,
    impressions: 10000,
    clicks: 200,
    leads: 25,
    booked_calls: 5,
  }),
  { ctr: 2, cpc: 2.5, cpl: 20, cost_per_booked_call: 100 },
);
assert.deepEqual(
  calculateReportMetrics({ spend: 100, impressions: 0, clicks: null, leads: 0, booked_calls: 3 }),
  { ctr: null, cpc: null, cpl: null, cost_per_booked_call: 33.33 },
);
assert.equal(
  previewReportMetrics({
    spend: "1,000.00",
    impressions: "",
    clicks: "",
    leads: "40",
    booked_calls: "",
  }).cpl,
  25,
);

// Overlapping reports
const report = (
  id: string,
  period: string,
  periodEnd: string,
  updatedAt: string,
): PerformanceReport => ({
  ...(reports[0] as PerformanceReport),
  id,
  period,
  period_end: periodEnd,
  created_at: updatedAt,
  updated_at: updatedAt,
});
const monthRange = report("range", "2026-10-01", "2026-10-09", "2026-10-07T10:00:00Z");
const olderDaily = report("daily-8", "2026-10-08", "2026-10-08", "2026-10-04T10:00:00Z");
const newerDaily = report("daily-9", "2026-10-09", "2026-10-09", "2026-10-09T10:00:00Z");
const history = [monthRange, olderDaily, newerDaily];

assert.deepEqual(
  findOverlappingReports(history, "2026-10-08", "2026-10-09").map((r) => r.id),
  ["range", "daily-8", "daily-9"],
);
assert.deepEqual(
  findOverlappingReports(history, "2026-10-01", "2026-10-09").map((r) => r.id),
  ["daily-8", "daily-9"],
);
assert.deepEqual(findOverlappingReports(history, "2026-10-10", "2026-10-12"), []);

// Most specific report owns a shared day
const coverage = reportCoverage(history);
assert.deepEqual(coverage.get("daily-8"), { countedDays: 1, totalDays: 1, replacedBy: [] });
assert.deepEqual(coverage.get("daily-9"), { countedDays: 1, totalDays: 1, replacedBy: [] });
assert.deepEqual(coverage.get("range"), {
  countedDays: 7,
  totalDays: 9,
  replacedBy: ["daily-8", "daily-9"],
});

// The real case: a Sep 1-30 month, an Oct 1-8 range and a newer 30-day window.
const september = report("sep", "2026-09-01", "2026-09-30", "2026-10-06T10:00:00Z");
const firstWeek = report("oct-1-8", "2026-10-01", "2026-10-08", "2026-10-08T10:00:00Z");
const rolling = report("rolling", "2026-09-10", "2026-10-09", "2026-10-09T10:00:00Z");
const real = reportCoverage([september, firstWeek, rolling]);
assert.equal(real.get("oct-1-8")?.countedDays, 8);
assert.equal(real.get("sep")?.countedDays, 30);
assert.deepEqual(real.get("rolling"), {
  countedDays: 1,
  totalDays: 30,
  replacedBy: ["sep", "oct-1-8"],
});
const owners = reportDayOwners([september, firstWeek, rolling]);
assert.equal(owners.get("2026-09-15"), "sep");
assert.equal(owners.get("2026-10-03"), "oct-1-8");
assert.equal(owners.get("2026-10-09"), "rolling");
assert.deepEqual(eachDay("2026-02-27", "2026-03-01"), ["2026-02-27", "2026-02-28", "2026-03-01"]);

console.log("report form tests passed");
