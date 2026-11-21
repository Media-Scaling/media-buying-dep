import type { TablesUpdate } from "@/integrations/supabase/types";
import {
  CLIENT_NICHES,
  CLIENT_OFFERS,
  CLIENT_PHASES,
  CLOSE_MODELS,
  ONBOARDING_FORM_STATUS,
  type Client,
} from "@/lib/am";

/** Free-text client fields, in form order. */
export const CLIENT_TEXT_FIELDS = [
  ["name", "Client name"],
  ["business", "Business"],
  ["client_partner", "Client Partner"],
  ["crm", "CRM"],
  ["website_platform", "Website platform"],
  ["ad_account_id", "Ad account ID"],
] as const;

/** Optional enum fields (empty = not set). */
export const CLIENT_ENUM_FIELDS = [
  ["offer", "Offer", CLIENT_OFFERS],
  ["niche", "Niche", CLIENT_NICHES],
  ["onboarding_form", "Onboarding form", ONBOARDING_FORM_STATUS],
  ["close_model", "Close model", CLOSE_MODELS],
] as const;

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
  payload.niche = (values["niche"] || null) as Client["niche"];
  payload.onboarding_form = (values["onboarding_form"] || null) as Client["onboarding_form"];
  payload.close_model = (values["close_model"] || null) as Client["close_model"];
  for (const [key] of CLIENT_AMOUNT_FIELDS) {
    const raw = values[key]?.trim().replace(/[$,\s]/g, "") ?? "";
    payload[key] = raw === "" ? null : Number(raw);
  }
  return payload;
}
