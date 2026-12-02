/**
 * One write at a time per tab (C22).
 *
 * Saves resolve as soon as their own write lands (optimistic updates), so a
 * user can fire several in a row. Sent together, they hit the same client
 * row at once: each update runs the client triggers (last_update, activity
 * log, stage auto-advance, daily snapshot) and waits on the previous one's
 * row lock, while the screen refetches pile up behind them until Postgres
 * cancels statements at the 8s timeout. Chaining the writes keeps each one
 * short and in the order the user made them.
 *
 * Supabase query builders are lazy: they run when awaited. Passing the builder
 * itself (not an awaited result) means it only starts once the previous
 * write has finished.
 */
let tail: Promise<unknown> = Promise.resolve();

export function queueWrite<T>(op: PromiseLike<T>): Promise<T> {
  const run = tail.then(
    () => op,
    () => op,
  );
  // A failed write must not block the ones after it.
  tail = run.catch(() => undefined);
  return run;
}

/** Resolves once every write queued so far (and any queued meanwhile) has finished. */
export async function whenWritesIdle(): Promise<void> {
  let current: Promise<unknown>;
  do {
    current = tail;
    await current;
  } while (current !== tail);
}
