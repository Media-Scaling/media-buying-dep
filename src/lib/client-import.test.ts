import { strict as assert } from "node:assert";
import {
  CLIENT_IMPORT_HEADERS,
  createClientImportTemplate,
  validateClientImportCsv,
} from "./client-import";

const manager = {
  id: "manager-id",
  email: "manager@example.com",
  is_active: true,
  is_manager: true,
};
const am = {
  id: "am-id",
  email: "am@example.com",
  is_active: true,
  is_manager: false,
};
const otherAm = {
  id: "other-id",
  email: "other@example.com",
  is_active: true,
  is_manager: false,
};
const accountManagers = [manager, am, otherAm];

const valid = validateClientImportCsv(
  [
    "name,slack_channel_id,status,date_joined,funnels_ready,notes",
    '"Acme, Inc",c012abcdef,live,2028-02-29,true,"A ""quoted"" note"',
  ].join("\n"),
  { actor: manager, accountManagers, defaultAssignedAmId: am.id },
);

assert.equal(valid.canImport, true);
assert.equal(valid.validCount, 1);
assert.equal(valid.rows[0]?.payload?.name, "Acme, Inc");
assert.equal(valid.rows[0]?.payload?.status, "Live");
assert.equal(valid.rows[0]?.payload?.assigned_am_id, am.id);
assert.equal(valid.rows[0]?.payload?.notes, 'A "quoted" note');

const multiline = validateClientImportCsv(
  [
    "name,slack_channel_id,assigned_am_email,notes",
    'One,C012ABCDEG,other@example.com,"first line',
    'second line"',
    "Two,C012ABCDEH,am@example.com,plain note",
  ].join("\r\n"),
  { actor: manager, accountManagers, defaultAssignedAmId: am.id },
);
assert.equal(multiline.canImport, true);
assert.equal(multiline.rows.length, 2);
assert.equal(multiline.rows[0]?.payload?.notes, "first line\r\nsecond line");
assert.equal(multiline.rows[0]?.payload?.assigned_am_id, otherAm.id);
assert.equal(multiline.rows[1]?.rowNumber, 4);

const duplicate = validateClientImportCsv("name,slack_channel_id\nOne,C012ABCDEF\nTwo,c012abcdef", {
  actor: am,
  accountManagers,
});
assert.equal(duplicate.invalidCount, 2);

const existingDuplicate = validateClientImportCsv("name,slack_channel_id\nOne,C012ABCDEF", {
  actor: am,
  accountManagers,
  existingSlackChannelIds: ["c012abcdef"],
});
assert.equal(existingDuplicate.canImport, true);
assert.equal(existingDuplicate.existingCount, 1);
assert.equal(existingDuplicate.newCount, 0);
assert.equal(existingDuplicate.rows[0]?.alreadyExists, true);

const crossPortfolio = validateClientImportCsv(
  "name,slack_channel_id,assigned_am_email\nOne,C012ABCDEG,other@example.com",
  { actor: am, accountManagers },
);
assert.equal(crossPortfolio.canImport, false);
assert.match(crossPortfolio.rows[0]?.issues[0]?.message ?? "", /own portfolio/);

const invalid = validateClientImportCsv(
  "name,slack_channel_id,date_joined,statuz\nOne,bad,2026-02-29,Live",
  { actor: manager, accountManagers, defaultAssignedAmId: am.id },
);
assert.equal(invalid.canImport, false);
assert.ok(invalid.issues.some((issue) => issue.message.includes("Unknown column")));
assert.ok(invalid.rows[0]?.issues.some((issue) => issue.field === "date_joined"));

const oldEnum = validateClientImportCsv("name,slack_channel_id,status\nOne,C012ABCDEJ,Active", {
  actor: manager,
  accountManagers,
  defaultAssignedAmId: am.id,
});
assert.equal(oldEnum.canImport, false);
assert.ok(oldEnum.rows[0]?.issues.some((issue) => issue.field === "status"));

const template = createClientImportTemplate();
assert.equal(template.startsWith("\uFEFF"), true);
assert.equal(template.slice(1).trim(), CLIENT_IMPORT_HEADERS.join(","));

console.log("client-import checks passed");
