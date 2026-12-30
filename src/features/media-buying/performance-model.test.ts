import assert from "node:assert/strict";
import {
  performanceKeyParams,
  periodCoverage,
  periodRpcArgs,
  pipelineRpcArgs,
  seriesRpcArgs,
  hasPeriodData,
  toClientPerformance,
  toMetricSeriesPoint,
  toManagementDashboard,
  toPipelineSeriesPoint,
} from "./performance-model.ts";

const range = { from: "2026-11-01", to: "2026-11-23" };

// RPC arguments: empty filters are omitted, ids are de-duplicated and sorted.
assert.deepEqual(periodRpcArgs({ range }), {
  p_from: "2026-11-01",
  p_to: "2026-11-23",
  p_active_only: false,
});
assert.deepEqual(
  periodRpcArgs({
    range,
    compare: { from: "2026-10-01", to: "2026-10-23" },
    clientIds: ["b", "a", "b"],
    clientPartnerIds: [],
    activeOnly: true,
  }),
  {
    p_from: "2026-11-01",
    p_to: "2026-11-23",
    p_client_ids: ["a", "b"],
    p_active_only: true,
    p_compare_from: "2026-10-01",
    p_compare_to: "2026-10-23",
  },
);
// An invalid comparison range is not sent.
assert.equal(
  periodRpcArgs({ range, compare: { from: "2026-10-23", to: "2026-10-01" } }).p_compare_from,
  undefined,
);
assert.deepEqual(seriesRpcArgs({ range, byClient: true, nicheIds: ["n1"] }), {
  p_from: "2026-11-01",
  p_to: "2026-11-23",
  p_niche_ids: ["n1"],
  p_active_only: false,
  p_by_client: true,
});
assert.deepEqual(pipelineRpcArgs({ range, clientPartnerIds: ["cp2", "cp1"] }), {
  p_from: "2026-11-01",
  p_to: "2026-11-23",
  p_client_partner_ids: ["cp1", "cp2"],
});

// Same filters in another order share one cache key.
assert.deepEqual(
  performanceKeyParams(periodRpcArgs({ range, clientIds: ["x", "y"] })),
  performanceKeyParams(periodRpcArgs({ clientIds: ["y", "x"], range })),
);
assert.deepEqual(Object.keys(performanceKeyParams(periodRpcArgs({ range }))), [
  "p_active_only",
  "p_from",
  "p_to",
]);

// Management dashboard row (numeric values may arrive as strings).
const dashboard = toManagementDashboard({
  period_from: "2026-11-01",
  period_to: "2026-11-30",
  period_days: 30,
  as_of: "2026-11-30",
  compare_from: "2026-10-01",
  compare_to: "2026-10-31",
  compare_days: 31,
  compare_as_of: "2026-10-31",
  clients_in_scope: 9,
  active_clients: 7,
  new_clients_30d: 1,
  new_clients_120d: 1,
  report_count: 5,
  clients_with_data: 3,
  covered_days: 30,
  covered_client_days: 60,
  spend: "3400.00",
  revenue: "10370.00",
  roas: "3.05",
  sales: "4",
  close_rate: "25.00",
  cost_per_sale: "850.00",
  leads: "35.0",
  booked_calls: "16",
  booking_rate: "45.71",
  compare_active_clients: null,
  compare_new_clients_30d: null,
  compare_new_clients_120d: null,
  compare_report_count: 1,
  compare_clients_with_data: 1,
  compare_covered_days: 31,
  compare_covered_client_days: 31,
  compare_spend: "2300.00",
  compare_revenue: null,
});
assert.equal(dashboard.clientsInScope, 9);
assert.equal(dashboard.current.spend, 3400);
assert.equal(dashboard.current.roas, 3.05);
assert.equal(dashboard.current.cost_per_sale, 850);
assert.equal(dashboard.current.booking_rate, 45.71);
assert.equal(dashboard.current.active_clients, 7);
assert.equal(dashboard.current.new_clients_30d, 1);
assert.equal(dashboard.current.asOf, "2026-11-30");
assert.equal(dashboard.current.reportCount, 5);
assert.deepEqual(dashboard.current.range, { from: "2026-11-01", to: "2026-11-30" });
// 3 clients reported but only 60 of 90 client-days are covered -> partial.
assert.equal(dashboard.current.coverage.isPartial, true);
assert.equal(dashboard.current.coverage.clientsInScope, 9);
// NULL stays NULL (not reported / before the client history starts), never 0.
assert.equal(dashboard.previous?.active_clients, null);
assert.equal(dashboard.previous?.revenue, null);
assert.equal(dashboard.previous?.sales, null);
assert.equal(dashboard.previous?.spend, 2300);
assert.equal(dashboard.previous?.asOf, "2026-10-31");
assert.equal(dashboard.previous?.coverage.days, 31);
assert.equal(dashboard.previous?.coverage.isPartial, false);

const emptyDashboard = toManagementDashboard({
  period_from: "2026-12-01",
  period_to: "2026-12-31",
  period_days: 31,
  as_of: "2026-12-01",
  compare_from: null,
  clients_in_scope: 2,
  active_clients: 0,
  new_clients_30d: 0,
  new_clients_120d: 0,
  report_count: 0,
  clients_with_data: 0,
  covered_days: 0,
  covered_client_days: 0,
});
assert.equal(emptyDashboard.previous, null);
assert.equal(emptyDashboard.current.coverage.isEmpty, true);
assert.equal(emptyDashboard.current.coverage.isPartial, false);
assert.equal(emptyDashboard.current.spend, null);
assert.equal(emptyDashboard.current.active_clients, 0);

// Coverage rule
assert.equal(
  periodCoverage({
    days: 7,
    coveredDays: 7,
    clientsInScope: 3,
    clientsWithData: 2,
    coveredClientDays: 14,
  }).isPartial,
  false,
);
assert.equal(
  periodCoverage({
    days: 7,
    coveredDays: 7,
    clientsInScope: 2,
    clientsWithData: 2,
    coveredClientDays: 13,
  }).isPartial,
  true,
);

// Per-client rows
const client = toClientPerformance({
  client_id: "c1",
  period_days: 23,
  compare_days: 23,
  report_count: 3,
  covered_days: 23,
  spend: "2400.00",
  cpl: "96.00",
  close_rate: "40.00",
  compare_report_count: 0,
  compare_covered_days: 0,
  compare_spend: null,
});
assert.equal(client.current.spend, 2400);
assert.equal(client.current.isPartial, false);
assert.equal(client.previous?.report_count, 0);
assert.equal(client.previous?.isPartial, false);
// Days imported from Meta count without a typed report.
const metaOnly = toClientPerformance({
  client_id: "c2",
  period_days: 7,
  report_count: 0,
  covered_days: 5,
}).current;
assert.equal(hasPeriodData(metaOnly), true);
assert.equal(metaOnly.isPartial, true);
assert.equal(hasPeriodData({ report_count: 0, covered_days: 0 }), false);
assert.equal(
  toClientPerformance({ client_id: "c2", period_days: 23, report_count: 1, covered_days: 7 })
    .current.isPartial,
  true,
);
assert.equal(toClientPerformance({ client_id: "c3", period_days: 23 }).previous, null);
assert.equal(client.current.close_rate, 40);
assert.equal(client.current.opt_in_rate, null);

// Series points
assert.equal(
  toMetricSeriesPoint({
    day: "2026-11-08",
    client_id: null,
    clients_with_data: 1,
    opt_in_rate: "12.34",
  }).opt_in_rate,
  12.34,
);
assert.deepEqual(
  toMetricSeriesPoint({ day: "2026-11-08", client_id: null, clients_with_data: 1, spend: "100.00" })
    .spend,
  100,
);
const pipelineDay = toPipelineSeriesPoint({
  day: "2026-11-20",
  has_data: true,
  clients: 4,
  in_pipeline: 4,
  building: 2,
  onboarding: 0,
  ads_live: 2,
  paused: 0,
  churned: 0,
  vsl_recorded: 0,
  stage_counts: { Build: 2, Scale: 1, "Go live": 1 },
});
assert.equal(pipelineDay.ads_live, 2);
assert.deepEqual(pipelineDay.stage_counts, { Build: 2, Scale: 1, "Go live": 1 });
const futureDay = toPipelineSeriesPoint({ day: "2026-11-30", has_data: false, clients: null });
assert.equal(futureDay.clients, null);
assert.equal(futureDay.stage_counts, null);

console.log("performance model tests passed");
