import assert from "node:assert/strict";
import { canAccess } from "./access-control.ts";

assert.equal(canAccess("admin", "roles.manage"), true);
assert.equal(canAccess("manager", "reports.team"), true);
assert.equal(canAccess("manager", "roles.manage"), false);
assert.equal(canAccess("account_manager", "reports.portfolio"), true);
assert.equal(canAccess("account_manager", "portfolio.view"), true);
assert.equal(canAccess("account_manager", "operations.view"), true);
assert.equal(canAccess("account_manager", "setup.view"), true);
assert.equal(canAccess("account_manager", "test_slots.view"), true);
assert.equal(canAccess("account_manager", "commitments.view"), true);
assert.equal(canAccess("account_manager", "pricing.view"), true);
assert.equal(canAccess("account_manager", "portfolio.import"), false);
assert.equal(canAccess("account_manager", "reports.team"), false);
assert.equal(canAccess("account_manager", "catalog.manage"), false);
assert.equal(canAccess("account_manager", "process.manage"), false);
assert.equal(canAccess("account_manager", "team.manage"), false);
assert.equal(canAccess("account_manager", "roles.manage"), false);
assert.equal(canAccess("tech", "setup.view"), true);
assert.equal(canAccess("tech", "reports.portfolio"), false);
assert.equal(canAccess(undefined, "dashboard.view"), false);

console.log("access control tests passed");
