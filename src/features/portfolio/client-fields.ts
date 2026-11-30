import type { TablesUpdate } from "@/integrations/supabase/types";
import { CLIENT_OFFERS, CLIENT_PHASES, ONBOARDING_FORM_STATUS, type Client } from "@/lib/am";

/** Free-text client fields, in form order. */
export const CLIENT_TEXT_FIELDS = [
  ["name", "Client name"],
  ["business", "Business"],
  ["website_platform", "Website platform"],
  ["ad_account_id", "Ad account ID"],
] as const;

/** Optional enum fields (empty = not set). */
export const CLIENT_ENUM_FIELDS = [
  ["offer", "Offer", CLIENT_OFFERS],
  ["onboarding_form", "Onboarding form", ONBOARDING_FORM_STATUS],
] as const;

/**
 * Fields that point at an admin-managed list by id (0007, 0012). Empty = not set.
 * The old text / enum mirrors (client_partner, niche) were dropped in 0010; the
 * deprecated close_model / crm columns are no longer read or written (0012).
 */
export const CLIENT_LOOKUP_FIELDS = [
  ["client_partner_id", "Client Partner"],
  ["niche_id", "Niche"],
  ["close_model_id", "Close model"],
  ["crm_id", "CRM"],
] as const;

/** One option of a list picker (Client Partner, niche, close model or CRM). */
export type LookupOption = { id: string; label: string };

/**
 * Picker options for a list field: active entries in list order. The client's
 * current entry stays selectable even when archived (labelled so), and an id the
 * list doesn't contain yet (still loading) keeps a placeholder so it isn't lost.
 */
export function lookupSelectOptions(
  entries: readonly { id: string; name: string; archived_at: string | null }[] | undefined,
  currentId: string | null | undefined,
  currentName?: string | null,
): LookupOption[] {
  const options: LookupOption[] = (entries ?? [])
    .filter((entry) => entry.archived_at === null || entry.id === currentId)
    .map((entry) => ({
      id: entry.id,
      label: entry.archived_at === null ? entry.name : `${entry.name} (archived)`,
    }));
  if (currentId && !options.some((option) => option.id === currentId)) {
    options.unshift({ id: currentId, label: currentName?.trim() || "Current value" });
  }
  return options;
}

export const CLIENT_AMOUNT_FIELDS = [
  ["ticket", "Ticket (USD)"],
  ["monthly_ad_budget", "Monthly ad budget (USD)"],
] as const;

export const CLIENT_LONG_TEXT_FIELDS = [
  ["missing_from_client", "Missing from client"],
  ["next_step", "Next step"],
  ["links", "Links"],
  ["notes", "Notes"],
] as const;

export { CLIENT_PHASES };

export type ClientFormValues = Record<string, string>;

export function clientToFormValues(client: Client | null, statusId: string): ClientFormValues {
  const values: ClientFormValues = { status_id: statusId, phase: client?.phase ?? "Onboarding" };
  values["assigned_am_id"] = client?.assigned_am_id ?? "";
  for (const [key] of CLIENT_TEXT_FIELDS) values[key] = client?.[key] ?? "";
  for (const [key] of CLIENT_ENUM_FIELDS) values[key] = client?.[key] ?? "";
  for (const [key] of CLIENT_LOOKUP_FIELDS) values[key] = client?.[key] ?? "";
  for (const [key] of CLIENT_AMOUNT_FIELDS)
    values[key] = client?.[key] == null ? "" : String(client[key]);
  for (const [key] of CLIENT_LONG_TEXT_FIELDS) values[key] = client?.[key] ?? "";
  return values;
}

/** Turns form values into a clients payload. Empty strings become null. */
export function clientPayloadFromForm(values: ClientFormValues) {
  const payload: TablesUpdate<"clients"> = {
    phase: (values["phase"] || "Onboarding") as Client["phase"],
  };
  if (values["status_id"]) payload.status_id = values["status_id"];
  for (const [key] of CLIENT_TEXT_FIELDS) {
    const text = values[key]?.trim() || null;
    if (key === "name") {
      if (text) payload.name = text;
    } else payload[key] = text;
  }
  for (const [key] of CLIENT_LONG_TEXT_FIELDS) payload[key] = values[key]?.trim() || null;
  payload.offer = (values["offer"] || null) as Client["offer"];
  payload.client_partner_id = values["client_partner_id"] || null;
  payload.niche_id = values["niche_id"] || null;
  payload.close_model_id = values["close_model_id"] || null;
  payload.crm_id = values["crm_id"] || null;
  payload.onboarding_form = (values["onboarding_form"] || null) as Client["onboarding_form"];
  for (const [key] of CLIENT_AMOUNT_FIELDS) {
    const raw = values[key]?.trim().replace(/[$,\s]/g, "") ?? "";
    payload[key] = raw === "" ? null : Number(raw);
  }
  return payload;
}
