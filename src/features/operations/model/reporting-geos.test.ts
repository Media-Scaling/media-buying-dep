import assert from "node:assert/strict";
import {
  canonicalReportingGeoCode,
  formatReportingGeoName,
  getReportingGeoName,
  normalizeReportingGeos,
} from "./reporting-geos.ts";

const options = normalizeReportingGeos([
  { code: "US", name: "United States", sort_order: 10 },
  { code: "UK", name: "United Kingdom", sort_order: 20 },
  { code: "BR", name: "BRAZIL", sort_order: 30 },
  { code: "UNITED KINGDOM", name: "UNITED KINGDOM", sort_order: 950 },
  { code: "UNITED STATES", name: "UNITED STATES", sort_order: 950 },
  { code: "UNITEDKINGDOM", name: "UNITEDKINGDOM", sort_order: 950 },
  { code: "UNITEDSTATES", name: "UNITEDSTATES", sort_order: 950 },
]);

assert.deepEqual(options, [
  { code: "BR", name: "Brazil" },
  { code: "UK", name: "United Kingdom" },
  { code: "US", name: "United States" },
]);

assert.equal(canonicalReportingGeoCode("United States"), "US");
assert.equal(canonicalReportingGeoCode("UnitedStates"), "US");
assert.equal(canonicalReportingGeoCode("gb"), "UK");
assert.equal(formatReportingGeoName("LATIN AMERICA"), "Latin America");
assert.equal(getReportingGeoName("UNITED KINGDOM", options), "United Kingdom");

console.log("reporting GEO tests passed");
