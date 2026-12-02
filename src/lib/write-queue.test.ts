import assert from "node:assert/strict";
import { queueWrite, whenWritesIdle } from "./write-queue.ts";

/** A lazy thenable like a Supabase builder: it starts only when `then` is called. */
function lazyWrite(name: string, log: string[], ms: number, fail = false): PromiseLike<string> {
  return {
    then(onFulfilled, onRejected) {
      log.push(`start ${name}`);
      return new Promise<string>((resolve, reject) =>
        setTimeout(() => {
          log.push(`end ${name}`);
          if (fail) reject(new Error(name));
          else resolve(name);
        }, ms),
      ).then(onFulfilled, onRejected);
    },
  };
}

// Writes run one at a time, in order, even when the first is slower.
{
  const log: string[] = [];
  const results = await Promise.all([
    queueWrite(lazyWrite("a", log, 30)),
    queueWrite(lazyWrite("b", log, 5)),
    queueWrite(lazyWrite("c", log, 1)),
  ]);
  assert.deepEqual(results, ["a", "b", "c"]);
  assert.deepEqual(log, ["start a", "end a", "start b", "end b", "start c", "end c"]);
}

// A failed write rejects for its caller but does not block the next one.
{
  const log: string[] = [];
  const failed = queueWrite(lazyWrite("bad", log, 5, true));
  const next = queueWrite(lazyWrite("good", log, 1));
  await assert.rejects(failed, /bad/);
  assert.equal(await next, "good");
}

// whenWritesIdle waits for writes queued while it was waiting.
{
  const log: string[] = [];
  void queueWrite(lazyWrite("first", log, 10));
  const idle = whenWritesIdle().then(() => log.push("idle"));
  setTimeout(() => void queueWrite(lazyWrite("late", log, 10)), 2);
  await idle;
  assert.deepEqual(log, ["start first", "end first", "start late", "end late", "idle"]);
}

console.log("write-queue: ok");
