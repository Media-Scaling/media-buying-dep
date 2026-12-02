import { toast } from "sonner";
import { queueWrite } from "./write-queue";

type WriteError = { message: string; code?: string | null };
type WriteResponse = { error: WriteError | null };

/**
 * Wraps a Supabase write (insert/update/delete) so a failure is never silent.
 *
 * Supabase does not throw on write errors — it returns `{ error }`. Any call site
 * that ignores it will look like it worked while nothing was saved, which is the
 * worst possible outcome for a data-entry tool.
 *
 * Returns true when the write succeeded, false when it failed (already reported
 * to the user via toast), so the caller can stop early:
 *
 *   const ok = await runWrite(supabase.from("clients").update(...).eq("id", id), {
 *     error: "Couldn't save the client",
 *   });
 *   if (!ok) return;
 */
export async function runWrite(
  op: PromiseLike<WriteResponse>,
  messages: { error: string | ((error: WriteError) => string); success?: string },
): Promise<boolean> {
  // Writes go one at a time (see write-queue.ts).
  const { error } = await queueWrite(op);
  if (error) {
    const title = typeof messages.error === "function" ? messages.error(error) : messages.error;
    console.error(`[db] ${title}:`, error);
    toast.error(title, { description: title === error.message ? undefined : error.message });
    return false;
  }
  if (messages.success) toast.success(messages.success);
  return true;
}
