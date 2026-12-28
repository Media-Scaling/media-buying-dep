import { strict as assert } from "node:assert";
import {
  CLIENT_IMPORT_HEADERS,
  CLOSE_MODEL_IMPORT_MESSAGE,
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
const clientPartners = [
  { id: "cp-andy", name: "Andy Flores", archived_at: null },
  { id: "cp-erick", name: "Erick Abramson", archived_at: null },
  { id: "cp-old", name: "Old Partner", archived_at: "2026-11-01T00:00:00Z" },
];
const niches = [
  { id: "niche-finance", name: "Finance", archived_at: null },
  { id: "niche-real-estate", name: "Real Estate", archived_at: null },
  { id: "niche-apparel", name: "Apparel", archived_at: "2026-11-01T00:00:00Z" },
];
const closeModels = [
  { id: "cm-application", name: "Application", archived_at: null },
  { id: "cm-dm", name: "DM / Chat", archived_at: null },
  { id: "cm-old", name: "Two Calls", archived_at: "2026-11-01T00:00:00Z" },
];
const crms = [
  { id: "crm-ghl", name: "GoHighLevel", archived_at: null },
  { id: "crm-hubspot", name: "HubSpot", archived_at: null },
  { id: "crm-old", name: "Pipedrive", archived_at: "2026-11-01T00:00:00Z" },
];
const lists = { clientPartners, niches, closeModels, crms };

const valid = validateClientImportCsv(
  [
    "name,business,client_partner,status,offer,niche,ticket,close_model,crm,phase,links,notes,website_platform",
    '"Doe, Jane",Acme, Andy Flores ,active,oss,finance,"$5,000", dm  /  chat ,hubspot,go live,"A ""quoted"" link",old note,Shopify',
  ].join("\n"),
  { actor: manager, accountManagers, defaultAssignedAmId: cp.id, ...lists },
);

assert.equal(valid.canImport, true);
assert.equal(valid.validCount, 1);
assert.equal(valid.rows[0]?.payload?.name, "Doe, Jane");
assert.equal(valid.rows[0]?.payload?.business, "Acme");
assert.equal(valid.rows[0]?.payload?.status, "Active");
assert.equal(valid.rows[0]?.payload?.offer, "OSS");
assert.equal(valid.rows[0]?.payload?.niche_id, "niche-finance");
assert.equal(
  "niche" in (valid.rows[0]?.payload ?? {}),
  false,
  "the deprecated niche enum is not sent",
);
assert.equal(valid.rows[0]?.payload?.ticket, 5000);
assert.equal(valid.rows[0]?.payload?.close_model_id, "cm-dm");
assert.equal(valid.rows[0]?.payload?.crm_id, "crm-hubspot");
assert.equal(
  "close_model" in (valid.rows[0]?.payload ?? {}),
  false,
  "the deprecated close_model enum is not sent",
);
assert.equal("crm" in (valid.rows[0]?.payload ?? {}), false, "the deprecated crm text is not sent");
assert.equal(valid.rows[0]?.payload?.phase, "Go live");
assert.equal(valid.rows[0]?.payload?.assigned_am_id, cp.id);
assert.equal(valid.rows[0]?.payload?.client_partner, "Andy Flores");
assert.equal(valid.rows[0]?.payload?.client_partner_id, "cp-andy");
assert.equal(valid.rows[0]?.payload?.links, 'A "quoted" link');
assert.equal(valid.issues.length, 0, "a retired column from an old template is not an error");
assert.equal("notes" in (valid.rows[0]?.payload ?? {}), false, "a retired column is not sent");
assert.equal(
  "website_platform" in (valid.rows[0]?.payload ?? {}),
  false,
  "the retired website platform column is not sent",
);

const defaults = validateClientImportCsv("name,close_model\nSolo,application", {
  actor: cp,
  accountManagers,
  ...lists,
});
assert.equal(defaults.canImport, true);
assert.equal(defaults.rows[0]?.payload?.status, "Onboarding");
assert.equal(defaults.rows[0]?.payload?.phase, "Onboarding");
assert.equal(defaults.rows[0]?.payload?.offer, null);
assert.equal(defaults.rows[0]?.payload?.assigned_am_id, cp.id);
assert.equal(defaults.rows[0]?.payload?.client_partner, null);
assert.equal(defaults.rows[0]?.payload?.client_partner_id, null);
assert.equal(defaults.rows[0]?.payload?.niche_id, null);
assert.equal(defaults.rows[0]?.payload?.close_model_id, "cm-application");
assert.equal(defaults.rows[0]?.payload?.crm_id, null);

const unowned = validateClientImportCsv(
  "name,client_partner,close_model\nSolo,Erick Abramson,Application",
  {
    actor: manager,
    accountManagers,
    ...lists,
  },
);
assert.equal(unowned.canImport, true);
assert.equal(unowned.rows[0]?.payload?.assigned_am_id, null);
assert.equal(unowned.rows[0]?.payload?.client_partner, "Erick Abramson");
assert.equal(unowned.rows[0]?.payload?.client_partner_id, "cp-erick");

// Names match case-insensitively with collapsed whitespace and resolve to the canonical entry.
const fuzzy = validateClientImportCsv(
  "name,client_partner,niche,close_model\nOne,  erick   ABRAMSON ,real estate,Application",
  {
    actor: manager,
    accountManagers,
    ...lists,
  },
);
assert.equal(fuzzy.canImport, true);
assert.equal(fuzzy.rows[0]?.payload?.client_partner_id, "cp-erick");
assert.equal(fuzzy.rows[0]?.payload?.client_partner, "Erick Abramson");
assert.equal(fuzzy.rows[0]?.payload?.niche_id, "niche-real-estate");

// Unknown or archived CP / niche: rejected with the valid options, never created.
const unknownLookups = validateClientImportCsv(
  "name,client_partner,niche\nOne,Nobody,Crypto\nTwo,Old Partner,Apparel",
  { actor: manager, accountManagers, ...lists },
);
assert.equal(unknownLookups.canImport, false);
assert.equal(unknownLookups.invalidCount, 2);
const unknownCp = unknownLookups.rows[0]?.issues.find((issue) => issue.field === "client_partner");
assert.equal(
  unknownCp?.message,
  'Unknown Client Partner "Nobody". Use one of: Andy Flores, Erick Abramson.',
);
const unknownNiche = unknownLookups.rows[0]?.issues.find((issue) => issue.field === "niche");
assert.equal(unknownNiche?.message, 'Unknown niche "Crypto". Use one of: Finance, Real Estate.');
assert.match(
  unknownLookups.rows[1]?.issues.find((issue) => issue.field === "client_partner")?.message ?? "",
  /^Client Partner "Old Partner" is archived\. Use one of: Andy Flores, Erick Abramson\.$/,
);
assert.match(
  unknownLookups.rows[1]?.issues.find((issue) => issue.field === "niche")?.message ?? "",
  /^Niche "Apparel" is archived\./,
);

// Unknown or archived close model / CRM: rejected with the valid options.
const unknownCloseCrm = validateClientImportCsv(
  "name,close_model,crm\nOne,1 Call,Zoho\nTwo,two calls,pipedrive",
  { actor: manager, accountManagers, ...lists },
);
assert.equal(unknownCloseCrm.canImport, false);
assert.equal(unknownCloseCrm.invalidCount, 2);
assert.equal(
  unknownCloseCrm.rows[0]?.issues.find((issue) => issue.field === "close_model")?.message,
  'Unknown close model "1 Call". Use one of: Application, DM / Chat.',
);
assert.equal(
  unknownCloseCrm.rows[0]?.issues.find((issue) => issue.field === "crm")?.message,
  'Unknown CRM "Zoho". Use one of: GoHighLevel, HubSpot.',
);
assert.match(
  unknownCloseCrm.rows[1]?.issues.find((issue) => issue.field === "close_model")?.message ?? "",
  /^Close model "two calls" is archived\. Use one of: Application, DM \/ Chat\.$/,
);
assert.match(
  unknownCloseCrm.rows[1]?.issues.find((issue) => issue.field === "crm")?.message ?? "",
  /^CRM "pipedrive" is archived\./,
);

const multiline = validateClientImportCsv(
  [
    "name,business,owner_email,links,close_model",
    'One,A,other@example.com,"first line',
    'second line",Application',
    "Two,B,cp@example.com,plain note,DM / Chat",
  ].join("\r\n"),
  { actor: manager, accountManagers, defaultAssignedAmId: cp.id, ...lists },
);
assert.equal(multiline.canImport, true);
assert.equal(multiline.rows.length, 2);
assert.equal(multiline.rows[0]?.payload?.links, "first line\r\nsecond line");
assert.equal(multiline.rows[0]?.payload?.assigned_am_id, otherCp.id);
assert.equal(multiline.rows[1]?.rowNumber, 4);

// Close model is required on new clients (0027); duplicates are skipped, so they don't need one.
const noCloseModel = validateClientImportCsv("name\nSolo", {
  actor: cp,
  accountManagers,
  ...lists,
});
assert.equal(noCloseModel.canImport, false);
assert.equal(
  noCloseModel.rows[0]?.issues.find((issue) => issue.field === "close_model")?.message,
  CLOSE_MODEL_IMPORT_MESSAGE,
);

const duplicate = validateClientImportCsv("name,business\nOne,Acme\n one , ACME ", {
  actor: cp,
  accountManagers,
  ...lists,
});
assert.equal(duplicate.invalidCount, 2);

const existingDuplicate = validateClientImportCsv("name,business\nOne,Acme", {
  actor: cp,
  accountManagers,
  ...lists,
  existingIdentityKeys: [clientIdentityKey("one", "acme")],
});
assert.equal(existingDuplicate.canImport, true);
assert.equal(existingDuplicate.existingCount, 1);
assert.equal(existingDuplicate.newCount, 0);
assert.equal(existingDuplicate.rows[0]?.alreadyExists, true);

const crossPortfolio = validateClientImportCsv("name,owner_email\nOne,other@example.com", {
  actor: cp,
  accountManagers,
  ...lists,
});
assert.equal(crossPortfolio.canImport, false);
assert.match(crossPortfolio.rows[0]?.issues[0]?.message ?? "", /own portfolio/);

const invalid = validateClientImportCsv("name,ticket,statuz\nOne,-5,Live", {
  actor: manager,
  accountManagers,
  ...lists,
  defaultAssignedAmId: cp.id,
});
assert.equal(invalid.canImport, false);
assert.ok(invalid.issues.some((issue) => issue.message.includes("Unknown column")));
assert.ok(invalid.rows[0]?.issues.some((issue) => issue.field === "ticket"));

const oldEnum = validateClientImportCsv("name,status,niche\nOne,Live,Ecommerce", {
  actor: manager,
  accountManagers,
  ...lists,
  defaultAssignedAmId: cp.id,
});
assert.equal(oldEnum.canImport, false);
assert.ok(oldEnum.rows[0]?.issues.some((issue) => issue.field === "status"));
assert.ok(oldEnum.rows[0]?.issues.some((issue) => issue.field === "niche"));

const template = createClientImportTemplate();
assert.equal(template.startsWith("﻿"), true);
assert.equal(template.slice(1).trim(), CLIENT_IMPORT_HEADERS.join(","));

console.log("client-import checks passed");
