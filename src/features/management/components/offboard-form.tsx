import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { deactivateAccountManager } from "@/lib/team.functions";
import { amDisplayName, type AccountManager } from "@/lib/am";
import { RecipientSelect } from "./recipient-select";
import type { PortfolioClient } from "../portfolio-recipients";

/**
 * Offboarding: blocks the login and hands the portfolio over in one step. One
 * default owner receives the portfolio; an optional per-client list sends
 * individual clients to someone else.
 */
export function OffboardForm({
  member,
  colleagues,
  clientCount,
  clients,
  groupNames,
  groupImpactUnavailable,
  onDone,
  onCancel,
}: {
  member: AccountManager;
  /** Valid recipients only (see portfolioRecipients). */
  colleagues: readonly AccountManager[];
  clientCount: number;
  clients: readonly PortfolioClient[];
  groupNames: string[];
  groupImpactUnavailable: boolean;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [reassignTo, setReassignTo] = useState("");
  const [splitOpen, setSplitOpen] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const clientNames = clients.map((client) => client.name);
  const assignments = splitOpen
    ? clients
        .filter((client) => overrides[client.id])
        .map((client) => ({ clientId: client.id, toProfileId: overrides[client.id] as string }))
    : [];
  // Without a default owner every client needs its own; clients this screen can't
  // list (clientCount above the list) can only be covered by the default.
  const everyClientCovered =
    clientCount === 0 ||
    Boolean(reassignTo) ||
    (clients.length >= clientCount && assignments.length === clients.length);
  const uncovered = reassignTo ? 0 : Math.max(clientCount - assignments.length, 0);
  const defaultName = reassignTo
    ? amDisplayName(colleagues.find((colleague) => colleague.id === reassignTo))
    : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!everyClientCovered) {
      toast.error("Choose who will receive this portfolio");
      return;
    }
    setSaving(true);
    try {
      const res = await deactivateAccountManager({
        data: {
          profileId: member.id,
          reassignToId: reassignTo || null,
          ...(assignments.length > 0 ? { assignments } : {}),
        },
      });
      toast.success(`${amDisplayName(member)} offboarded`, {
        description: res.moved ? `${res.moved} client(s) handed over` : "No clients to hand over",
      });
      await onDone();
    } catch (err) {
      toast.error("Couldn't offboard", { description: (err as Error).message });
    }
    setSaving(false);
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-lg border border-destructive/40 bg-card p-4"
    >
      <div>
        <h2 className="text-sm font-semibold">Offboard {amDisplayName(member)}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Review the impact before confirming. Nothing is deleted and historical authorship remains
          intact.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-xs font-semibold text-muted-foreground">Access</p>
          <p className="mt-1 text-sm font-medium">Blocked immediately</p>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-xs font-semibold text-muted-foreground">Portfolio</p>
          <p className="mt-1 text-sm font-medium">
            {clientCount} client{clientCount === 1 ? "" : "s"} transferred
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-xs font-semibold text-muted-foreground">Groups</p>
          <p className="mt-1 text-sm font-medium">
            {groupImpactUnavailable
              ? "Memberships will be removed"
              : `${groupNames.length} membership${groupNames.length === 1 ? "" : "s"} removed`}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-xs font-semibold text-muted-foreground">Future restore</p>
          <p className="mt-1 text-sm font-medium">Returns as Client Partner</p>
        </div>
      </div>
      {groupImpactUnavailable && (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          Group details could not be loaded. Offboarding will still remove every operational group
          membership safely.
        </p>
      )}
      {(clientNames.length > 0 || groupNames.length > 0) && (
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          {clientNames.length > 0 && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="font-semibold text-foreground">Affected clients</p>
              <p className="mt-1 text-muted-foreground">
                {clientNames.slice(0, 6).join(", ")}
                {clientNames.length > 6 ? ` and ${clientNames.length - 6} more` : ""}
              </p>
            </div>
          )}
          {groupNames.length > 0 && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="font-semibold text-foreground">Operational groups</p>
              <p className="mt-1 text-muted-foreground">{groupNames.join(", ")}</p>
            </div>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`offboard-default-${member.id}`}>
          Hand the portfolio to{clientCount > 0 && !everyClientCovered ? " *" : ""}
        </Label>
        <RecipientSelect
          id={`offboard-default-${member.id}`}
          value={reassignTo}
          onChange={setReassignTo}
          recipients={colleagues}
          emptyLabel={
            clientCount === 0
              ? "No portfolio transfer"
              : splitOpen
                ? "No default owner"
                : "Select a new owner"
          }
          disabled={saving}
          className="sm:w-64"
        />
      </div>

      {clients.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={splitOpen}
            aria-controls={`offboard-split-${member.id}`}
            onClick={() => setSplitOpen((open) => !open)}
            className="text-xs font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none rounded-sm"
          >
            {splitOpen ? "Send every client to the default owner" : "Split the portfolio by client"}
          </button>
          {splitOpen && (
            <div
              id={`offboard-split-${member.id}`}
              className="overflow-hidden rounded-lg border border-border"
            >
              <p className="border-b border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                {defaultName
                  ? `Clients left on the default go to ${defaultName}.`
                  : "Pick an owner for each client, or choose a default owner above."}
              </p>
              <ul className="max-h-[40dvh] divide-y divide-border overflow-y-auto">
                {clients.map((client) => (
                  <li
                    key={client.id}
                    className="flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm">{client.name}</span>
                    <RecipientSelect
                      ariaLabel={`New owner for ${client.name}`}
                      value={overrides[client.id] ?? ""}
                      onChange={(value) =>
                        setOverrides((current) => ({ ...current, [client.id]: value }))
                      }
                      recipients={colleagues}
                      emptyLabel={defaultName ? `Default (${defaultName})` : "Choose an owner"}
                      disabled={saving}
                      className="h-8 text-xs sm:w-56"
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {clientCount > 0 && !everyClientCovered && (
        <p className="text-xs text-muted-foreground">
          {splitOpen && clients.length >= clientCount
            ? `Choose a default owner or an owner for the remaining ${uncovered} client${uncovered === 1 ? "" : "s"}.`
            : "Choose who receives the portfolio."}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          size="sm"
          variant="destructive"
          disabled={saving || !everyClientCovered}
        >
          {saving ? "Offboarding..." : "Confirm offboarding"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
