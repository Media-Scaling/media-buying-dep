import assert from "node:assert/strict";
import type { PerformanceReport } from "../../lib/am.ts";
import {
  calculateReportMetrics,
  describeReportOverlap,
  findOverlappingReports,
  matchReportPeriodPreset,
  metricsToInputs,
  metricValueToInput,
  reportPeriodPresetRange,
  findReportForPeriod,
  eachDay,
  parseReportMetricInputs,
  previewReportMetrics,
  REPORT_METRIC_FIELDS,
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
    page_views: null,
    sales: null,
    revenue: null,
    connect_rate: null,
    cost_per_sale: null,
    roas: null,
    opt_in_rate: null,
    booking_rate: null,
    close_rate: null,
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
  {
    ctr: 2,
    cpc: 2.5,
    cpl: 20,
    cost_per_booked_call: 100,
    connect_rate: null,
    cost_per_sale: null,
    roas: null,
    opt_in_rate: null,
    booking_rate: 20,
    close_rate: null,
  },
);
assert.deepEqual(
  calculateReportMetrics({ spend: 100, impressions: 0, clicks: null, leads: 0, booked_calls: 3 }),
  {
    ctr: null,
    cpc: null,
    cpl: null,
    cost_per_booked_call: 33.33,
    connect_rate: null,
    cost_per_sale: null,
    roas: null,
    opt_in_rate: null,
    booking_rate: null,
    close_rate: null,
  },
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

// Funnel metrics (0008): connect rate is a percent, ROAS a ratio
assert.deepEqual(
  calculateReportMetrics({
    spend: 1000,
    impressions: 20000,
    clicks: 300,
    page_views: 240,
    leads: 40,
    booked_calls: 8,
    sales: 3,
    revenue: 3250,
  }),
  {
    ctr: 1.5,
    cpc: 3.33,
    cpl: 25,
    cost_per_booked_call: 125,
    connect_rate: 80,
    cost_per_sale: 333.33,
    roas: 3.25,
    opt_in_rate: 16.67,
    booking_rate: 20,
    close_rate: 37.5,
  },
);
assert.deepEqual(
  calculateReportMetrics({
    spend: 0,
    impressions: null,
    clicks: 0,
    page_views: 10,
    leads: null,
    booked_calls: null,
    sales: 0,
    revenue: 500,
  }),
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
const preview = previewReportMetrics({
  spend: "500",
  impressions: "",
  clicks: "200",
  leads: "",
  booked_calls: "",
  page_views: "150",
  revenue: "1,500.50",
});
assert.equal(preview.connect_rate, 75);
assert.equal(preview.roas, 3);
assert.equal(preview.cost_per_sale, null);

// Parsing the form into the saved values
assert.deepEqual(
  parseReportMetricInputs({
    spend: "$1,234.50",
    clicks: "300",
    page_views: "240",
    sales: "",
    revenue: "$9,000.00",
  }),
  {
    spend: 1234.5,
    impressions: null,
    clicks: 300,
    page_views: 240,
    leads: null,
    booked_calls: null,
    sales: null,
    revenue: 9000,
  },
);
assert.throws(() => parseReportMetricInputs({ sales: "1.5" }), /Sales must be a whole number/);
assert.throws(() => parseReportMetricInputs({ revenue: "-1" }), /Revenue must be at least 0/);
assert.throws(
  () => parseReportMetricInputs({ page_views: "abc" }, "Campaign 2"),
  /Campaign 2 page views/,
);
// US only now: the European "1.234,50" is rejected instead of guessed.
assert.throws(() => parseReportMetricInputs({ spend: "1.234,50" }), /Ad spend must be a valid/);
assert.deepEqual(parseReportMetricInputs({ impressions: "85,000", booked_calls: "1,200" }), {
  spend: null,
  impressions: 85000,
  clicks: null,
  page_views: null,
  leads: null,
  booked_calls: 1200,
  sales: null,
  revenue: null,
});
assert.deepEqual(
  REPORT_METRIC_FIELDS.map((field) => field.key),
  ["spend", "impressions", "clicks", "page_views", "leads", "booked_calls", "sales", "revenue"],
);
assert.deepEqual(
  REPORT_METRIC_FIELDS.filter((field) => field.group === "ads").map((field) => field.key),
  ["spend", "impressions", "clicks", "page_views"],
);

// Saved values shown in the form, and back again
const loaded = metricsToInputs({ spend: 3100, impressions: 85000, clicks: null, revenue: 0.5 });
assert.equal(loaded.spend, "$3,100.00");
assert.equal(loaded.impressions, "85,000");
assert.equal(loaded.clicks, "");
assert.equal(loaded.revenue, "$0.50");
assert.equal(loaded.sales, "");
assert.deepEqual(parseReportMetricInputs(loaded), {
  spend: 3100,
  impressions: 85000,
  clicks: null,
  page_views: null,
  leads: null,
  booked_calls: null,
  sales: null,
  revenue: 0.5,
});
const spendField = REPORT_METRIC_FIELDS[0];
assert.equal(metricValueToInput(spendField, 1234567.8), "$1,234,567.80");
assert.equal(metricValueToInput(spendField, null), "");

// Period presets on the business calendar: this week / this month run to today,
// last week / last month are whole periods
const wednesday = new Date("2026-11-25T16:00:00Z");
assert.deepEqual(reportPeriodPresetRange("this_week", wednesday), {
  periodStart: "2026-11-23",
  periodEnd: "2026-11-25",
});
assert.deepEqual(reportPeriodPresetRange("last_week", wednesday), {
  periodStart: "2026-11-16",
  periodEnd: "2026-11-22",
});
assert.deepEqual(reportPeriodPresetRange("this_month", wednesday), {
  periodStart: "2026-11-01",
  periodEnd: "2026-11-25",
});
assert.deepEqual(reportPeriodPresetRange("last_month", wednesday), {
  periodStart: "2026-10-01",
  periodEnd: "2026-10-31",
});
// Sunday still belongs to the week that started on Monday.
assert.deepEqual(reportPeriodPresetRange("this_week", new Date("2026-11-29T16:00:00Z")), {
  periodStart: "2026-11-23",
  periodEnd: "2026-11-29",
});
// 03:00 UTC Monday is still Sunday evening in New York.
assert.deepEqual(reportPeriodPresetRange("this_week", new Date("2026-11-30T03:00:00Z")), {
  periodStart: "2026-11-23",
  periodEnd: "2026-11-29",
});
assert.deepEqual(reportPeriodPresetRange("last_month", new Date("2026-01-15T16:00:00Z")), {
  periodStart: "2025-12-01",
  periodEnd: "2025-12-31",
});
assert.deepEqual(reportPeriodPresetRange("this_month", new Date("2028-02-10T16:00:00Z")), {
  periodStart: "2028-02-01",
  periodEnd: "2028-02-10",
});
assert.equal(matchReportPeriodPreset("2026-11-16", "2026-11-22", wednesday), "last_week");
assert.equal(matchReportPeriodPreset("2026-11-01", "2026-11-25", wednesday), "this_month");
assert.equal(matchReportPeriodPreset("2026-11-01", "2026-11-30", wednesday), null);
assert.equal(matchReportPeriodPreset("2026-11-10", "2026-11-16", wednesday), null);
assert.equal(matchReportPeriodPreset(null, "2026-11-16", wednesday), null);
assert.throws(() => validateReportPeriod("", "2026-09-01"), /MM\/DD\/YYYY/);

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

// Overlap notices under the dates
const novMonth = report("nov", "2026-11-01", "2026-11-30", "2026-11-30T10:00:00Z");
const novWeek = report("nov-week", "2026-11-10", "2026-11-16", "2026-11-17T10:00:00Z");
const novDay = report("nov-12", "2026-11-12", "2026-11-12", "2026-11-12T10:00:00Z");
const firstHalf = report("nov-1-15", "2026-11-01", "2026-11-15", "2026-11-15T10:00:00Z");

assert.deepEqual(describeReportOverlap([novMonth], "2026-11-01", "2026-11-30"), [
  {
    kind: "replaces",
    title: "Replaces the saved report for Nov 1–30, 2026.",
    detail: "Same period: the old numbers are overwritten, nothing is added.",
  },
]);
assert.deepEqual(describeReportOverlap([novMonth], "2026-11-10", "2026-11-16"), [
  {
    kind: "inside",
    title: "Inside the Nov 1–30, 2026 report.",
    detail:
      "This report counts for Nov 10–16. The Nov 1–30, 2026 report only counts for the other days.",
  },
]);
// Inside two reports: the most specific one is named.
assert.equal(
  describeReportOverlap([novMonth, novWeek], "2026-11-12", "2026-11-12")[0]?.title,
  "Inside the Nov 10–16, 2026 report.",
);
assert.deepEqual(describeReportOverlap([novWeek, novDay], "2026-11-01", "2026-11-30"), [
  {
    kind: "contains",
    title: "Contains 2 shorter reports.",
    detail: "Those reports keep their days; this report only counts for the rest.",
  },
]);
assert.deepEqual(describeReportOverlap([novDay], "2026-11-10", "2026-11-16"), [
  {
    kind: "contains",
    title: "Contains 1 shorter report.",
    detail: "That report keeps its days; this report only counts for the rest.",
  },
]);
assert.deepEqual(describeReportOverlap([firstHalf], "2026-11-10", "2026-11-20"), [
  {
    kind: "partial",
    title: "Overlaps the Nov 1–15, 2026 report on Nov 10–15.",
    detail: "Each day counts once: the shorter report wins the shared days.",
  },
]);
// Exact match of the week, inside the month, containing a day.
assert.deepEqual(
  describeReportOverlap([novMonth, novWeek, novDay], "2026-11-10", "2026-11-16").map(
    (notice) => notice.kind,
  ),
  ["replaces", "inside", "contains"],
);
assert.deepEqual(describeReportOverlap([novMonth], "2026-12-01", "2026-12-07"), []);
assert.deepEqual(describeReportOverlap([novMonth], "2026-11-16", "2026-11-10"), []);
assert.deepEqual(describeReportOverlap([novMonth], null, "2026-11-10"), []);
assert.deepEqual(describeReportOverlap([], "2026-11-10", "2026-11-16"), []);

console.log("report form tests passed");
