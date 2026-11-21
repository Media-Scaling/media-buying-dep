import { strict as assert } from "node:assert";
import {
  CLIENT_IMPORT_HEADERS,
  createClientImportTemplate,
  validateClientImportCsv,
} from "./client-import";
import { clientIdentityKey } from "./client-identity";

const manager = {
  id: "manager-id",
  email: "manager@example.com",
  is_active: true,
  is_manager: true,
};
const cp = {
  id: "cp-id",
  email: "cp@example.com",
  is_active: true,
  is_manager: false,
};
const otherCp = {
  id: "other-id",
  email: "other@example.com",
  is_active: true,
  is_manager: false,
};
const accountManagers = [manager, cp, otherCp];

const valid = validateClientImportCsv(
  [
    "name,business,client_partner,status,offer,niche,ticket,close_model,phase,notes",
    '"Doe, Jane",Acme, Andy Flores ,active,oss,finance,"$5,000",2 calls,go live,"A ""quoted"" note"',
  ].join("\n"),
  { actor: manager, accountManagers, defaultAssignedAmId: cp.id },
);

assert.equal(valid.canImport, true);
assert.equal(valid.validCount, 1);
assert.equal(valid.rows[0]?.payload?.name, "Doe, Jane");
assert.equal(valid.rows[0]?.payload?.business, "Acme");
assert.equal(valid.rows[0]?.payload?.status, "Active");
assert.equal(valid.rows[0]?.payload?.offer, "OSS");
assert.equal(valid.rows[0]?.payload?.niche, "Finance");
assert.equal(valid.rows[0]?.payload?.ticket, 5000);
assert.equal(valid.rows[0]?.payload?.close_model, "2 Calls");
assert.equal(valid.rows[0]?.payload?.phase, "Go live");
assert.equal(valid.rows[0]?.payload?.assigned_am_id, cp.id);
assert.equal(valid.rows[0]?.payload?.client_partner, "Andy Flores");
assert.equal(valid.rows[0]?.payload?.notes, 'A "quoted" note');

const defaults = validateClientImportCsv("name\nSolo", {
  actor: cp,
  accountManagers,
});
assert.equal(defaults.canImport, true);
assert.equal(defaults.rows[0]?.payload?.status, "Onboarding");
assert.equal(defaults.rows[0]?.payload?.phase, "Onboarding");
assert.equal(defaults.rows[0]?.payload?.offer, null);
assert.equal(defaults.rows[0]?.payload?.assigned_am_id, cp.id);
assert.equal(defaults.rows[0]?.payload?.client_partner, null);

const unowned = validateClientImportCsv("name,client_partner\nSolo,Erick Abramson", {
  actor: manager,
  accountManagers,
});
assert.equal(unowned.canImport, true);
assert.equal(unowned.rows[0]?.payload?.assigned_am_id, null);
assert.equal(unowned.rows[0]?.payload?.client_partner, "Erick Abramson");

const multiline = validateClientImportCsv(
  [
    "name,business,owner_email,notes",
    'One,A,other@example.com,"first line',
    'second line"',
    "Two,B,cp@example.com,plain note",
  ].join("\r\n"),
  { actor: manager, accountManagers, defaultAssignedAmId: cp.id },
);
assert.equal(multiline.canImport, true);
assert.equal(multiline.rows.length, 2);
assert.equal(multiline.rows[0]?.payload?.notes, "first line\r\nsecond line");
assert.equal(multiline.rows[0]?.payload?.assigned_am_id, otherCp.id);
assert.equal(multiline.rows[1]?.rowNumber, 4);

const duplicate = validateClientImportCsv("name,business\nOne,Acme\n one , ACME ", {
  actor: cp,
  accountManagers,
});
assert.equal(duplicate.invalidCount, 2);

const existingDuplicate = validateClientImportCsv("name,business\nOne,Acme", {
  actor: cp,
  accountManagers,
  existingIdentityKeys: [clientIdentityKey("one", "acme")],
});
assert.equal(existingDuplicate.canImport, true);
assert.equal(existingDuplicate.existingCount, 1);
assert.equal(existingDuplicate.newCount, 0);
assert.equal(existingDuplicate.rows[0]?.alreadyExists, true);

const crossPortfolio = validateClientImportCsv("name,owner_email\nOne,other@example.com", {
  actor: cp,
  accountManagers,
});
assert.equal(crossPortfolio.canImport, false);
assert.match(crossPortfolio.rows[0]?.issues[0]?.message ?? "", /own portfolio/);

const invalid = validateClientImportCsv("name,ticket,statuz\nOne,-5,Live", {
  actor: manager,
  accountManagers,
  defaultAssignedAmId: cp.id,
});
assert.equal(invalid.canImport, false);
assert.ok(invalid.issues.some((issue) => issue.message.includes("Unknown column")));
assert.ok(invalid.rows[0]?.issues.some((issue) => issue.field === "ticket"));

const oldEnum = validateClientImportCsv("name,status,niche\nOne,Live,Ecommerce", {
  actor: manager,
  accountManagers,
  defaultAssignedAmId: cp.id,
});
assert.equal(oldEnum.canImport, false);
assert.ok(oldEnum.rows[0]?.issues.some((issue) => issue.field === "status"));
assert.ok(oldEnum.rows[0]?.issues.some((issue) => issue.field === "niche"));

const template = createClientImportTemplate();
assert.equal(template.startsWith("﻿"), true);
assert.equal(template.slice(1).trim(), CLIENT_IMPORT_HEADERS.join(","));

console.log("client-import checks passed");
