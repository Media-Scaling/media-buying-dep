import { useEffect, useRef } from "react";
import { toast } from "sonner";

/**
 * Shows a toast when the client's stage changes right after this viewer
 * approved a requirement (the database moved it). Returns a function to call
 * before saving an approval.
 */
export function useAutoAdvanceNotice(phase: string | undefined) {
  const expecting = useRef<{ phase: string; until: number } | null>(null);
  useEffect(() => {
    const pending = expecting.current;
    if (!pending || !phase || phase === pending.phase) return;
    expecting.current = null;
    if (Date.now() <= pending.until) {
      toast.success(`Stage moved to ${phase}`, {
        description: "Every requirement of the previous stage is approved.",
      });
    }
  }, [phase]);
  return (status: string) => {
    if (status === "Approved" && phase) {
      expecting.current = { phase, until: Date.now() + 15_000 };
    }
  };
}
