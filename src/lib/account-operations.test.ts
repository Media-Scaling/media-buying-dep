import assert from "node:assert/strict";
import { operationalStage } from "../features/operations/model/account-operation.ts";

// The stage label reads client_overview's fields; the rules themselves are
// checked against the database in supabase/tests/client_overview_rules.sql.

assert.equal(operationalStage({ phase: "Approval", stage_number: 3 }), "3/7 Approval");
assert.equal(operationalStage({ phase: "Paused", stage_number: null }), "Paused");

console.log("account operation checks passed");
