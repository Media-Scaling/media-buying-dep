import type { Database } from "@/integrations/supabase/types";

/**
 * Asset checklist (table client_assets): one row per client x asset, created
 * automatically with the client. Kept under the old "setup" module names until
 * the front-end pass renames the screens.
 */
export const SETUP_STATUS = [
  "Not started",
  "In progress",
  "Sent",
  "Approved",
  "Not approved",
] as const;
export type SetupStatus = Database["public"]["Enums"]["asset_status"];

export const setupStatusTone: Record<SetupStatus, string> = {
  // Design-system status colors: grey not started, violet being built,
  // blue sent to the client, green approved, amber needs attention.
  "Not started": "bg-grey-soft text-muted-foreground",
  "In progress": "bg-violet-soft text-violet",
  Sent: "bg-info-soft text-info",
  Approved: "bg-success-soft text-success",
  "Not approved": "bg-warning-soft text-warning",
};

/** Solid fill of each status (legend squares, menu swatches). */
export const setupStatusFill: Record<SetupStatus, string> = {
  "Not started": "bg-grey/45",
  "In progress": "bg-violet",
  Sent: "bg-info",
  Approved: "bg-success",
  "Not approved": "bg-warning",
};

export const SETUP_STEPS = [
  "intro_deck",
  "landing_ty_page",
  "vsl_script",
  "vsl_recorded",
  "ty_video",
  "emails",
  "ad_creatives",
  "iclosed",
  "ad_account",
] as const;
export type SetupStep = Database["public"]["Enums"]["client_asset"];

export const setupStepLabel: Record<SetupStep, string> = {
  intro_deck: "Intro deck",
  landing_ty_page: "Landing + TY page",
  vsl_script: "VSL script",
  vsl_recorded: "VSL recorded",
  ty_video: "TY video",
  emails: "Emails",
  ad_creatives: "Ad creatives",
  iclosed: "iClosed",
  ad_account: "Ad account",
};

export const setupStepShort: Record<SetupStep, string> = {
  intro_deck: "Deck",
  landing_ty_page: "LP+TY",
  vsl_script: "Script",
  vsl_recorded: "VSL",
  ty_video: "TY vid",
  emails: "Emails",
  ad_creatives: "Ads",
  iclosed: "iClosed",
  ad_account: "Acct",
};

export type SetupCheck = Database["public"]["Tables"]["client_assets"]["Row"];

/**
 * Status of each of the 9 assets of one client (a pivot of client_assets for the
 * grid cells). Counts such as "approved of 9" come from client_overview.
 */
export type SetupSummaryRow = {
  client_id: string;
} & Record<SetupStep, SetupStatus | null>;

/** Pivots the per-asset rows to one row per client. */
export function summarizeAssets(rows: readonly SetupCheck[]): SetupSummaryRow[] {
  const byClient = new Map<string, SetupSummaryRow>();
  for (const row of rows) {
    let summary = byClient.get(row.client_id);
    if (!summary) {
      summary = {
        client_id: row.client_id,
        ...(Object.fromEntries(SETUP_STEPS.map((step) => [step, null])) as Record<
          SetupStep,
          SetupStatus | null
        >),
      };
      byClient.set(row.client_id, summary);
    }
    summary[row.asset] = row.status;
  }
  return [...byClient.values()];
}
