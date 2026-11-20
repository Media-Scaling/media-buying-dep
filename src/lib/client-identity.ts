import { supabase } from "@/integrations/supabase/client";

export const DUPLICATE_CHANNEL_MESSAGE =
  "A client is already associated with this Slack channel ID.";

export function normalizeSlackChannelId(value: string) {
  const normalized = value.trim().toUpperCase();
  if (/^[CGD][A-Z0-9]{8,}$/.test(normalized)) return normalized;
  return normalized.match(/\/ARCHIVES\/([CGD][A-Z0-9]{8,})/)?.[1] ?? "";
}

type DatabaseError = { code?: string | null; message?: string | null };

export function clientIdentityError(error: DatabaseError, fallback: string) {
  const message = error.message ?? "";
  if (
    error.code === "23505" &&
    (message.includes("clients_slack_channel_id_unique") ||
      message.toLowerCase().includes("slack channel id"))
  ) {
    return DUPLICATE_CHANNEL_MESSAGE;
  }
  if (error.code === "23502" && message.toLowerCase().includes("slack channel id")) {
    return "Slack channel ID is required for new clients.";
  }
  return fallback;
}

export async function findClientBySlackChannelId(channelId: string, excludeClientId?: string) {
  const normalized = normalizeSlackChannelId(channelId);
  if (!normalized) return null;

  let currentFieldQuery = supabase
    .from("clients")
    .select("id, name")
    .eq("slack_channel_id", normalized)
    .limit(1);
  let legacyBareQuery = supabase
    .from("clients")
    .select("id, name")
    .ilike("slack_channel", normalized)
    .is("slack_channel_id", null)
    .limit(1);
  let legacyUrlQuery = supabase
    .from("clients")
    .select("id, name")
    .ilike("slack_channel", `%/archives/${normalized}%`)
    .is("slack_channel_id", null)
    .limit(1);

  if (excludeClientId) {
    currentFieldQuery = currentFieldQuery.neq("id", excludeClientId);
    legacyBareQuery = legacyBareQuery.neq("id", excludeClientId);
    legacyUrlQuery = legacyUrlQuery.neq("id", excludeClientId);
  }

  const [currentField, legacyBare, legacyUrl] = await Promise.all([
    currentFieldQuery.maybeSingle(),
    legacyBareQuery.maybeSingle(),
    legacyUrlQuery.maybeSingle(),
  ]);

  if (currentField.error) throw currentField.error;
  if (legacyBare.error) throw legacyBare.error;
  if (legacyUrl.error) throw legacyUrl.error;
  return currentField.data ?? legacyBare.data ?? legacyUrl.data;
}
