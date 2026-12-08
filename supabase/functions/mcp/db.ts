/**
 * `Db` backed by a supabase-js client. The Edge Function passes the client that
 * `withSupabase({ auth: 'user' })` scoped to the caller's access token, so every query
 * runs as that user under RLS. Never pass a service-role / secret-key client here.
 */
import { DbError, type Db, type Row, type SelectOptions } from "./tools.ts";

type PostgrestError = { code?: string; message?: string } | null;
type PostgrestResult<T> = { data: T | null; error: PostgrestError; count?: number | null };

/** The slice of the supabase-js query builder this adapter uses (kept loose on purpose). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Builder = any;
export type SupabaseLike = { from(table: string): Builder; rpc(fn: string, args: Row): Builder };

function fail(error: NonNullable<PostgrestError>): never {
  throw new DbError(error.code ?? "unknown", error.message ?? "Unknown database error");
}

export function supabaseDb(client: SupabaseLike): Db {
  return {
    async select(table: string, columns: string, options: SelectOptions = {}) {
      let query: Builder = client.from(table).select(columns);
      for (const [column, value] of Object.entries(options.eq ?? {}))
        query = query.eq(column, value);
      for (const column of options.isNull ?? []) query = query.is(column, null);
      if (options.order) query = query.order(options.order, { ascending: true });
      const { data, error } = (await query) as PostgrestResult<Row[]>;
      if (error) fail(error);
      return data ?? [];
    },
    async insert(table: string, values: Row) {
      const { data, error } = (await client
        .from(table)
        .insert(values)
        .select("id")
        .single()) as PostgrestResult<{ id: string }>;
      if (error) fail(error);
      return String(data?.id);
    },
    async update(table: string, id: string, values: Row) {
      const { data, error } = (await client
        .from(table)
        .update(values)
        .eq("id", id)
        .select("id")) as PostgrestResult<{ id: string }[]>;
      if (error) fail(error);
      return data?.length ?? 0;
    },
    async rpc(fn: string, args: Row) {
      const { data, error } = (await client.rpc(fn, args)) as PostgrestResult<Row[]>;
      if (error) fail(error);
      return data ?? [];
    },
  };
}
