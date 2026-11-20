export type ReportingGeoOption = {
  code: string;
  name: string;
};

const GEO_CODE_ALIASES: Record<string, string> = {
  GB: "UK",
  "GREAT BRITAIN": "UK",
  "UNITED KINGDOM": "UK",
  UNITEDKINGDOM: "UK",
  USA: "US",
  "UNITED STATES": "US",
  "UNITED STATES OF AMERICA": "US",
  UNITEDSTATES: "US",
};

const CANONICAL_GEO_NAMES: Record<string, string> = {
  UK: "United Kingdom",
  US: "United States",
};

export function canonicalReportingGeoCode(value: string) {
  const normalized = value.trim().toUpperCase();
  return GEO_CODE_ALIASES[normalized] ?? normalized;
}

export function formatReportingGeoName(value: string) {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return "";

  return normalized
    .toLocaleLowerCase("en-US")
    .replace(/(^|[\s-])([a-z])/g, (_, separator: string, letter: string) => {
      return `${separator}${letter.toLocaleUpperCase("en-US")}`;
    });
}

export function normalizeReportingGeos(
  rows: Array<ReportingGeoOption & { sort_order?: number }>,
): ReportingGeoOption[] {
  const normalized: ReportingGeoOption[] = [];
  const codes = new Set<string>();
  const names = new Set<string>();

  for (const row of rows) {
    const code = canonicalReportingGeoCode(row.code);
    const name = CANONICAL_GEO_NAMES[code] ?? formatReportingGeoName(row.name);
    const nameKey = name.toLocaleLowerCase("en-US");

    if (!code || !name || codes.has(code) || names.has(nameKey)) continue;

    codes.add(code);
    names.add(nameKey);
    normalized.push({ code, name });
  }

  return normalized.sort((first, second) =>
    first.name.localeCompare(second.name, "en-US", { sensitivity: "base" }),
  );
}

export function getReportingGeoName(value: string, options: ReportingGeoOption[]) {
  if (!value.trim()) return "";

  const code = canonicalReportingGeoCode(value);
  const option = options.find((candidate) => candidate.code === code);
  return option?.name ?? CANONICAL_GEO_NAMES[code] ?? formatReportingGeoName(value);
}
