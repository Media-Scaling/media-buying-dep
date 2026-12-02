import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateAfterWrite } from "@/features/data-sync";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

/**
 * Admin-managed lists that clients point at by id: client_partners
 * (clients.client_partner_id) and niches (clients.niche_id) from migration 0007,
 * close_models (clients.close_model_id) and crms (clients.crm_id) from 0012.
 * Everyone signed in reads them; only admins and managers (capability
 * process.manage) write. Entries are archived, never deleted.
 */
export type LookupTable = "client_partners" | "niches" | "close_models" | "crms";
export type LookupEntry =
  Tables<"client_partners"> | Tables<"niches"> | Tables<"close_models"> | Tables<"crms">;

/** Row returned by import_client_partners / import_niches / import_close_models / import_crms. */
export type LookupImportResult = {
  id: string;
  name: string;
  /** existing: an active entry already had this name; restored: an archived one was un-archived. */
  outcome: "created" | "restored" | "existing";
};

/** A write failed. `message` is ready to show; `code` is the Postgres error code. */
export class LookupWriteError extends Error {
  readonly code: string | null;
  constructor(message: string, code: string | null) {
    super(message);
    this.name = "LookupWriteError";
    this.code = code;
  }
}

type DbError = { message: string; code?: string | null };

const LIST_LABEL: Record<LookupTable, { one: string }> = {
  client_partners: { one: "Client Partner" },
  niches: { one: "niche" },
  close_models: { one: "close model" },
  crms: { one: "CRM" },
};

const IMPORT_RPC = {
  client_partners: "import_client_partners",
  niches: "import_niches",
  close_models: "import_close_models",
  crms: "import_crms",
} as const;

const REORDER_RPC = {
  client_partners: "reorder_client_partners",
  niches: "reorder_niches",
  close_models: "reorder_close_models",
  crms: "reorder_crms",
} as const;

export const LOOKUP_NAME_MAX_LENGTH = 120;

/** Same normalization as the database: trimmed, inner whitespace collapsed. */
export function normalizeLookupName(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

/** Splits a pasted list (one per line, or comma/semicolon separated) into clean, unique names. */
export function parseLookupNames(text: string) {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of text.split(/[\r\n,;\t]+/)) {
    const name = normalizeLookupName(part);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

export function lookupWriteError(table: LookupTable, error: DbError, name?: string) {
  const label = LIST_LABEL[table].one;
  const code = error.code ?? null;
  switch (code) {
    case "23505":
      return new LookupWriteError(
        name
          ? `A ${label} named "${name}" already exists.`
          : `A ${label} with this name already exists.`,
        code,
      );
    case "42501":
      return new LookupWriteError(`Only admins and managers can change the ${label} list.`, code);
    case "23514":
    case "22001":
    case "23502":
      return new LookupWriteError(
        `Enter a name between 1 and ${LOOKUP_NAME_MAX_LENGTH} characters.`,
        code,
      );
    default:
      return new LookupWriteError(error.message, code);
  }
}

export async function getLookupEntries<T extends LookupTable>(table: T) {
  const { data, error } = await supabase.from(table).select("*").order("sort_order").order("name");
  if (error) throw error;
  return (data ?? []) as Tables<T>[];
}

/** Active entries only (what a picker should offer for a new assignment). */
export function activeLookupEntries<T extends { archived_at: string | null }>(
  entries: readonly T[] | undefined,
) {
  return (entries ?? []).filter((entry) => entry.archived_at === null);
}

export function lookupEntryFor<T extends { id: string }>(
  entries: readonly T[] | undefined,
  id: string | null | undefined,
) {
  if (!id) return null;
  return (entries ?? []).find((entry) => entry.id === id) ?? null;
}

/** Query options of one list, shared by its hook and the route loaders that prefetch it. */
export function lookupEntriesQuery<T extends LookupTable>(table: T, queryKey: readonly string[]) {
  return queryOptions({ queryKey, queryFn: () => getLookupEntries(table) });
}

export function useLookupEntries<T extends LookupTable>(table: T, queryKey: readonly string[]) {
  return useQuery(lookupEntriesQuery(table, queryKey));
}

function assertName(table: LookupTable, raw: string) {
  const name = normalizeLookupName(raw);
  if (!name || name.length > LOOKUP_NAME_MAX_LENGTH) {
    throw lookupWriteError(table, { message: "invalid name", code: "23514" });
  }
  return name;
}

async function importNames(table: LookupTable, names: string[]) {
  const clean = names.map(normalizeLookupName).filter(Boolean);
  if (clean.length === 0) return [] as LookupImportResult[];
  const { data, error } = await supabase.rpc(IMPORT_RPC[table], { names: clean });
  if (error) throw lookupWriteError(table, error);
  return (data ?? []) as LookupImportResult[];
}

export function useLookupMutations(table: LookupTable) {
  const queryClient = useQueryClient();
  const refresh = () => invalidateAfterWrite(queryClient, table);

  /** Adds one entry. An existing name is returned with outcome "existing"; an archived one is restored. */
  const create = useMutation({
    mutationFn: async (name: string) => {
      const [result] = await importNames(table, [assertName(table, name)]);
      if (!result) throw new LookupWriteError("Nothing was created.", null);
      return result;
    },
    onSuccess: refresh,
  });

  /** Upserts a pasted list by case-insensitive name (max 500 per call). */
  const importList = useMutation({
    mutationFn: (names: string[]) => importNames(table, names),
    onSuccess: refresh,
  });

  /** Renames one entry. Clients keep pointing at it; screens show the new name. */
  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const clean = assertName(table, name);
      const { data, error } = await supabase
        .from(table)
        .update({ name: clean })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw lookupWriteError(table, error, clean);
      return data as LookupEntry;
    },
    onSuccess: refresh,
  });

  /** Archives (archived = true) or restores an entry. Archived entries cannot be newly assigned. */
  const setArchived = useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const { data, error } = await supabase
        .from(table)
        .update({ archived_at: archived ? new Date().toISOString() : null })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw lookupWriteError(table, error);
      return data as LookupEntry;
    },
    onSuccess: refresh,
  });

  /** Sets sort_order 10, 20, 30... in the order of `ids`. */
  const reorder = useMutation({
    mutationFn: async (ids: string[]) => {
      const { error } = await supabase.rpc(REORDER_RPC[table], { ids });
      if (error) throw lookupWriteError(table, error);
    },
    onSuccess: refresh,
  });

  return { create, importList, rename, setArchived, reorder };
}
