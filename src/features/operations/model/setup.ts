import type { Database } from "@/integrations/supabase/types";

/**
 * The 5 statuses of a client requirement (enum asset_status, kept from the
 * old asset checklist). The requirements themselves are managed per stage in
 * Settings and loaded from the database: see ./requirements.ts.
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
