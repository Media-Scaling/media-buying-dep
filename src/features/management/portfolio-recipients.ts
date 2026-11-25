import type { AccountManager } from "@/lib/am";

export type PortfolioClient = { id: string; name: string };

/**
 * Who may receive clients: active profiles that are not Tech or Viewer, minus
 * the current owner. The database enforces the same rule; this only keeps
 * invalid choices out of the dropdowns.
 */
export function portfolioRecipients(members: readonly AccountManager[], excludeId: string) {
  return members.filter(
    (member) =>
      member.is_active &&
      member.role !== "tech" &&
      member.role !== "viewer" &&
      member.id !== excludeId,
  );
}
