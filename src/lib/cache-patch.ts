/**
 * Optimistic edit of one row in a cached list (C22): a new array with the row
 * whose `id` matches merged with `patch` (undefined fields are ignored). The
 * same array comes back when no row matches, so callers can skip the write to
 * the cache. Pure, so tests run with `node --experimental-strip-types`.
 */
export function patchById<T extends { id: string }>(
  rows: readonly T[],
  id: string,
  patch: Partial<T>,
): T[] {
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return rows as T[];
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
  const next = [...rows];
  next[index] = { ...rows[index], ...defined } as T;
  return next;
}

/** Removes the row with this `id`; the same array when none matches. */
export function removeById<T extends { id: string }>(rows: readonly T[], id: string): T[] {
  return rows.some((row) => row.id === id) ? rows.filter((row) => row.id !== id) : (rows as T[]);
}
