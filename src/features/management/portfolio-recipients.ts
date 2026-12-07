import type { AccountManager } from "@/lib/am";
import { isMediaBuyerRole } from "./access-control";

export type PortfolioClient = { id: string; name: string };

/**
 * Who may receive clients as their Media Buyer: active admins, managers and Media Buyers, minus
 * the current owner. The database enforces the same rule; this only keeps
 * invalid choices out of the dropdowns.
 */
export function portfolioRecipients(members: readonly AccountManager[], excludeId: string) {
  return members.filter(
    (member) => member.is_active && isMediaBuyerRole(member.role) && member.id !== excludeId,
  );
}
