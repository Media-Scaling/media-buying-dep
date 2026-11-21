import { supabase } from "@/integrations/supabase/client";

/**
 * A client is identified by name + business (case and outer spaces ignored).
 * The database enforces it with the unique index clients_identity_unique.
 */
export const DUPLICATE_CLIENT_MESSAGE = "A client with this name and business already exists.";

export function clientIdentityKey(
  name: string | null | undefined,
  business: string | null | undefined,
) {
  return `${(name ?? "").trim().toLowerCase()}|${(business ?? "").trim().toLowerCase()}`;
}

type DatabaseError = { code?: string | null; message?: string | null };

export function clientIdentityError(error: DatabaseError, fallback: string) {
  if (error.code === "23505" && (error.message ?? "").includes("clients_identity_unique")) {
    return DUPLICATE_CLIENT_MESSAGE;
  }
  return fallback;
}

/** Visible client with the same identity, if any (the database check is global). */
export async function findClientByIdentity(
  name: string,
  business: string | null,
  excludeClientId?: string,
) {
  const trimmedName = name.trim();
  if (!trimmedName) return null;
  let query = supabase.from("clients").select("id, name, business").ilike("name", trimmedName);
  if (excludeClientId) query = query.neq("id", excludeClientId);
  const { data, error } = await query;
  if (error) throw error;
  const key = clientIdentityKey(trimmedName, business);
  return (data ?? []).find((row) => clientIdentityKey(row.name, row.business) === key) ?? null;
}
