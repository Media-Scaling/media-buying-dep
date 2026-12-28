import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { takeStageMoves, type PendingMoves } from "../model/requirement-safeguards";

/** How long after an approval a stage change still counts as caused by it. */
const EXPECT_MS = 15_000;

/**
 * useAutoAdvanceNotice for a screen with many clients: a toast names each
 * client the database moved right after this viewer approved a requirement.
 * Returns a function to call when saving an approval.
 */
export function useStageMoveNotice(
  clients: ReadonlyArray<{
    client_id: string;
    name: string;
    business: string | null;
    phase: string;
  }>,
) {
  const pending = useRef<PendingMoves>(new Map());
  const latest = useRef(clients);

  useEffect(() => {
    latest.current = clients;
    for (const move of takeStageMoves(pending.current, clients, Date.now())) {
      toast.success(`${move.client} moved to ${move.phase}`, {
        description: "Every requirement of the previous stage is approved.",
      });
    }
  }, [clients]);

  return useCallback((clientId: string) => {
    const phase = latest.current.find((client) => client.client_id === clientId)?.phase;
    if (phase) pending.current.set(clientId, { phase, until: Date.now() + EXPECT_MS });
  }, []);
}
