import { strict as assert } from "node:assert";
import {
  clientStatusFilterOptions,
  clientsSummary,
  matchesClientStageFilter,
  matchesClientStatusFilter,
} from "./clients-filter-model.ts";
import type { ClientOverviewRow } from "./client-overview.ts";

type Row = Pick<
  ClientOverviewRow,
  | "status_id"
  | "phase"
  | "is_paused"
  | "is_churned"
  | "is_inactive"
  | "assets_pct"
  | "assets_done"
  | "ads_live"
>;
function row(patch: Partial<Row> = {}): Row {
  const base = {
    status_id: "onboarding",
    phase: "Build" as const,
    is_paused: false,
    is_churned: false,
    assets_pct: 50,
    assets_done: 5,
    ads_live: false,
    ...patch,
  };
  return { ...base, is_inactive: base.is_paused || base.is_churned };
}
const rows = [
  row(),
  row({ phase: "Onboarding", assets_pct: 0, assets_done: 0 }),
  row({ phase: "Paused", is_paused: true }), // paused by stage, status still Onboarding
  row({ status_id: "paused", is_paused: true }), // paused by status, stage still Build
  row({ status_id: "churn", is_churned: true, is_paused: true, phase: "Paused" }),
];
const count = (filter: string) => rows.filter((r) => matchesClientStatusFilter(r, filter)).length;
assert.equal(count(""), 5);
assert.equal(count("active"), 2, "active whatever the status is called");
assert.equal(count("paused"), 2, "paused by stage or by status");
assert.equal(count("churned"), 1, "churned is never counted as paused");
assert.equal(count("active") + count("paused") + count("churned"), rows.length);
assert.equal(count("paused-id"), 0);

const stage = (filter: string) => rows.filter((r) => matchesClientStageFilter(r, filter)).length;
assert.equal(stage(""), 5);
assert.equal(stage("Build"), 1, "a client paused by status leaves its stage");
assert.equal(stage("Paused"), 3);

assert.deepEqual(
  clientStatusFilterOptions([
    { id: "a", name: "Active", is_default: true, is_active: true },
    { id: "x", name: "Waiting on client", is_default: false, is_active: true },
    { id: "y", name: "Old", is_default: false, is_active: false },
  ]).map((option) => option.label),
  ["Active", "Paused", "Churned", "Waiting on client", "Old (archived)"],
);

assert.deepEqual(clientsSummary(rows), {
  total: 5,
  breakdown: "2 active, 2 paused, 1 churned",
  avg: 25,
  live: 0,
  notStarted: 1,
  basis: "active clients",
});
assert.equal(clientsSummary(rows.slice(2, 4)).breakdown, "0 active, 2 paused");
assert.equal(clientsSummary(rows.slice(2, 4)).avg, 50, "only paused shown: they are the basis");
assert.equal(clientsSummary([]).avg, 0);

console.log("clients filter checks passed");
