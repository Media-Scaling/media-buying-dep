import assert from "node:assert/strict";
import type { ClientOverviewRow } from "./client-overview.ts";
import { patchClientRow, patchClientRows, type ClientRowLookups } from "./client-row-patch.ts";

const base = {
  client_id: "c1",
  name: "Acme",
  business: "Acme Inc",
  client_partner: "Kam",
  client_partner_id: "cp1",
  status_id: "s1",
  status_key: "active",
  status_name: "Active",
  status_color: "green",
  status_behavior: "active",
  niche_id: "n1",
  niche_name: "Coaching",
  close_model_id: null,
  close_model_name: null,
  crm_id: "crm1",
  crm_name: "HubSpot",
  ticket: 5000,
  phase: "Build",
  stage_number: 2,
} as unknown as ClientOverviewRow;

const lookups = {
  statuses: [{ id: "s2", key: "on_hold", name: "On hold", color: "amber", behavior: "paused" }],
  clientPartners: [{ id: "cp2", name: "Vince" }],
  niches: [{ id: "n2", name: "Agency" }],
  closeModels: [{ id: "cm1", name: "VSL" }],
  crms: [],
} as unknown as ClientRowLookups;

// Plain columns are copied; derived ones stay until the refetch.
const renamed = patchClientRow(base, { name: "Acme 2", ticket: null, phase: "Editing" }, lookups);
assert.equal(renamed.name, "Acme 2");
assert.equal(renamed.ticket, null);
assert.equal(renamed.phase, "Editing");
assert.equal(renamed.stage_number, 2, "derived indicators are not recomputed");
assert.equal(base.name, "Acme", "the input row is not mutated");

// Columns the view does not have are not added.
const unknown = patchClientRow(base, { notes: "x" }, lookups);
assert.equal("notes" in unknown, false);

// List fields get their display name from the cached list.
const listed = patchClientRow(
  base,
  { client_partner_id: "cp2", niche_id: "n2", close_model_id: "cm1" },
  lookups,
);
assert.equal(listed.client_partner, "Vince");
assert.equal(listed.niche_name, "Agency");
assert.equal(listed.close_model_name, "VSL");

// Cleared list field: the name clears too.
assert.equal(patchClientRow(base, { crm_id: null }, lookups).crm_name, null);

// Entry not in the cached list (or no list): the id changes, the old name stays.
const missing = patchClientRow(base, { crm_id: "crm9" }, lookups);
assert.equal(missing.crm_id, "crm9");
assert.equal(missing.crm_name, "HubSpot");
assert.equal(patchClientRow(base, { niche_id: "n2" }).niche_name, "Coaching");

// Status: key, name, color and behavior follow the status list.
const held = patchClientRow(base, { status_id: "s2" }, lookups);
assert.equal(held.status_id, "s2");
assert.equal(held.status_name, "On hold");
assert.equal(held.status_color, "amber");
assert.equal(held.status_key, "on_hold");
assert.equal(held.status_behavior, "paused");

// Lists: only the given clients change; no match keeps the same array.
const other = { ...base, client_id: "c2", name: "Other" } as ClientOverviewRow;
const rows = [base, other];
const bulk = patchClientRows(rows, new Set(["c2"]), { status_id: "s2" }, lookups);
assert.equal(bulk[0], base);
assert.equal(bulk[1]?.status_name, "On hold");
assert.equal(patchClientRows(rows, new Set(["zzz"]), { name: "X" }), rows);

console.log("client-row-patch: ok");
