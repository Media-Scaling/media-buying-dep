import assert from "node:assert/strict";
import {
  canAccess,
  canCreateClient,
  canWrite,
  isMediaBuyerRole,
  newClientMediaBuyerId,
  type Capability,
} from "./access-control.ts";

// Admin: everything, and the only role for Team & access and Settings.
for (const capability of [
  "team.manage",
  "roles.manage",
  "process.manage",
  "catalog.manage",
] as Capability[]) {
  assert.equal(canAccess("admin", capability), true, `admin has ${capability}`);
  for (const role of ["manager", "media_buyer", "client_partner", "viewer"] as const) {
    assert.equal(canAccess(role, capability), false, `${role} lacks ${capability}`);
  }
}

// Manager: every client-data write, Media Buyer changes and delete; no Settings.
assert.equal(canAccess("manager", "reports.team"), true);
assert.equal(canAccess("manager", "reports.team_all"), true);
assert.equal(canAccess("manager", "portfolio.import"), true);
assert.equal(canAccess("manager", "clients.assign_media_buyer"), true);
assert.equal(canAccess("manager", "clients.delete"), true);
assert.equal(canWrite("manager"), true);

// Media Buyer: writes on their own clients (RLS), imports, the By Media Buyer report
// for their own row only, no Media Buyer changes and no delete.
assert.equal(canWrite("media_buyer"), true);
assert.equal(canCreateClient("media_buyer"), true);
assert.equal(canAccess("media_buyer", "clients.edit_details"), true);
assert.equal(canAccess("media_buyer", "portfolio.import"), true);
assert.equal(canAccess("media_buyer", "portfolio.view"), true);
assert.equal(canAccess("media_buyer", "test_slots.view"), true);
assert.equal(canAccess("media_buyer", "clients.assign_media_buyer"), false);
assert.equal(canAccess("media_buyer", "clients.delete"), false);
assert.equal(canAccess("media_buyer", "reports.team"), true);
assert.equal(canAccess("media_buyer", "reports.team_all"), false);

// Client Partner: reads own clients, creates clients and edits their details and Status.
assert.equal(canCreateClient("client_partner"), true);
assert.equal(canAccess("client_partner", "clients.edit_details"), true);
assert.equal(canAccess("client_partner", "clients.edit_status"), true, "own clients' Status");
assert.equal(
  canWrite("client_partner"),
  false,
  "no stage, bulk status, requirements, reports, tests",
);
assert.equal(canAccess("client_partner", "clients.assign_media_buyer"), false);
assert.equal(canAccess("client_partner", "clients.delete"), false);
assert.equal(canAccess("client_partner", "portfolio.import"), false);
assert.equal(canAccess("client_partner", "portfolio.view"), true);
assert.equal(canAccess("client_partner", "setup.view"), true);
assert.equal(canAccess("client_partner", "reports.portfolio"), true);
assert.equal(canAccess("client_partner", "reports.team"), false);

// Viewer: read-only.
assert.equal(canAccess("viewer", "portfolio.view"), true);
assert.equal(canAccess("viewer", "setup.view"), true);
assert.equal(canAccess("viewer", "test_slots.view"), true);
assert.equal(canAccess("viewer", "reports.portfolio"), true);
assert.equal(canAccess("viewer", "portfolio.import"), false);
assert.equal(canAccess("viewer", "reports.team"), false);
assert.equal(canAccess("viewer", "clients.edit_details"), false);
assert.equal(canAccess("viewer", "clients.edit_status"), false);
assert.equal(canCreateClient("viewer"), false);
assert.equal(canWrite("viewer"), false);

// Hierarchy: each role has every capability of the roles below it.
const order = ["admin", "manager", "media_buyer", "client_partner", "viewer"] as const;
const all: Capability[] = [
  "dashboard.view",
  "portfolio.view",
  "portfolio.import",
  "setup.view",
  "test_slots.view",
  "reports.portfolio",
  "reports.team",
  "reports.team_all",
  "clients.create",
  "clients.edit_details",
  "clients.edit_status",
  "clients.write",
  "clients.edit_launch_dates",
  "clients.assign_media_buyer",
  "clients.delete",
  "clients.sync_meta",
  "team.manage",
];
for (let i = 0; i < order.length - 1; i += 1) {
  for (const capability of all) {
    if (canAccess(order[i + 1], capability)) {
      assert.equal(canAccess(order[i], capability), true, `${order[i]} inherits ${capability}`);
    }
  }
}

// Launch dates (0024): media_buyer and above change them after create; Client
// Partners only set the expected date on create; viewers never.
for (const role of ["admin", "manager", "media_buyer"] as const) {
  assert.equal(canAccess(role, "clients.edit_launch_dates"), true, `${role} edits launch dates`);
}
for (const role of ["client_partner", "viewer"] as const) {
  assert.equal(canAccess(role, "clients.edit_launch_dates"), false, `${role} reads launch dates`);
}

// Meta "Sync now": admins and managers, like the meta-sync function.
for (const role of ["admin", "manager"] as const) {
  assert.equal(canAccess(role, "clients.sync_meta"), true, `${role} syncs Meta`);
}
for (const role of ["media_buyer", "client_partner", "viewer"] as const) {
  assert.equal(canAccess(role, "clients.sync_meta"), false, `${role} does not sync Meta`);
}

// Legacy enum values read as Media Buyer, like the database maps them.
assert.equal(canWrite("account_manager"), true);
assert.equal(canAccess("account_manager", "clients.assign_media_buyer"), false);
assert.equal(canAccess("tech", "team.manage"), false);

// No role, no access.
assert.equal(canAccess(undefined, "dashboard.view"), false);
assert.equal(canWrite(undefined), false);
assert.equal(canCreateClient(null), false);

// Who can be a client's Media Buyer.
assert.equal(isMediaBuyerRole("admin"), true);
assert.equal(isMediaBuyerRole("manager"), true);
assert.equal(isMediaBuyerRole("media_buyer"), true);
assert.equal(isMediaBuyerRole("client_partner"), false);
assert.equal(isMediaBuyerRole("viewer"), false);
assert.equal(isMediaBuyerRole(undefined), false);

// Media Buyer of a new client: the creator only when they are a Media Buyer.
assert.equal(newClientMediaBuyerId({ id: "a", role: "admin" }), null);
assert.equal(newClientMediaBuyerId({ id: "m", role: "manager" }), null);
assert.equal(newClientMediaBuyerId({ id: "b", role: "media_buyer" }), "b");
assert.equal(newClientMediaBuyerId({ id: "c", role: "client_partner" }), null);
assert.equal(newClientMediaBuyerId(null), null);

console.log("access control tests passed");
