import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { transferClients } from "@/lib/team.functions";
import { amDisplayName, type AccountManager } from "@/lib/am";
import { RecipientSelect } from "./recipient-select";
import type { PortfolioClient } from "../portfolio-recipients";

/**
 * Moves some or all of a teammate's clients to other people without
 * offboarding anyone. A default recipient covers every selected client; each
 * row can override it.
 */
export function TransferClientsDialog({
  member,
  clients,
  recipients,
  onOpenChange,
  onDone,
}: {
  member: AccountManager;
  clients: readonly PortfolioClient[];
  recipients: readonly AccountManager[];
  onOpenChange: (open: boolean) => void;
  onDone: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [defaultTo, setDefaultTo] = useState("");
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const memberName = amDisplayName(member);
  const allSelected = clients.length > 0 && selected.size === clients.length;
  const someSelected = selected.size > 0 && !allSelected;
  const ownerOf = (clientId: string) => overrides[clientId] || defaultTo;
  const missingOwner = [...selected].filter((id) => !ownerOf(id)).length;
  const canSubmit = selected.size > 0 && missingOwner === 0 && !saving;
  const submitLabel =
    selected.size === 0
      ? "Transfer clients"
      : `Transfer ${selected.size} client${selected.size === 1 ? "" : "s"}`;

  function toggle(clientId: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(clientId);
      else next.delete(clientId);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(clients.map((client) => client.id)) : new Set());
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    const assignments = clients
      .filter((client) => selected.has(client.id))
      .map((client) => ({ clientId: client.id, toProfileId: ownerOf(client.id) }));
    setSaving(true);
    try {
      const result = await transferClients({ data: { assignments } });
      const skipped = assignments.length - result.moved;
      toast.success(`${result.moved} client(s) transferred`, {
        description: skipped > 0 ? `${skipped} already belonged to the chosen owner.` : undefined,
      });
      await onDone();
    } catch (err) {
      toast.error("Couldn't transfer the clients", { description: (err as Error).message });
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !saving && onOpenChange(open)}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Transfer clients from {memberName}</DialogTitle>
            <DialogDescription>
              Pick the clients to move and who receives them. {memberName} keeps access and any
              clients you leave unselected.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="transfer-default">Send selected clients to</Label>
            <RecipientSelect
              id="transfer-default"
              value={defaultTo}
              onChange={setDefaultTo}
              recipients={recipients}
              emptyLabel={recipients.length ? "Select a new owner" : "No eligible teammates"}
              disabled={saving || recipients.length === 0}
              className="sm:w-72"
            />
            <p className="text-xs text-muted-foreground">
              Change the owner on a row to send that client to someone else.
            </p>
          </div>

          {clients.length === 0 ? (
            <p className="rounded-lg bg-muted/50 px-3 py-4 text-center text-sm text-muted-foreground">
              {memberName} has no clients to transfer.
            </p>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="flex items-center gap-3 border-b border-border bg-muted/40 px-3 py-2">
                <Checkbox
                  id="transfer-select-all"
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={(checked) => toggleAll(checked === true)}
                  disabled={saving}
                />
                <Label htmlFor="transfer-select-all" className="text-xs font-semibold">
                  Select all ({clients.length})
                </Label>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {selected.size} selected
                </span>
              </div>
              <ul className="max-h-[45dvh] divide-y divide-border overflow-y-auto">
                {clients.map((client) => {
                  const checked = selected.has(client.id);
                  const checkboxId = `transfer-client-${client.id}`;
                  return (
                    <li
                      key={client.id}
                      className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <Checkbox
                          id={checkboxId}
                          checked={checked}
                          onCheckedChange={(value) => toggle(client.id, value === true)}
                          disabled={saving}
                        />
                        <Label htmlFor={checkboxId} className="min-w-0 truncate font-normal">
                          {client.name}
                        </Label>
                      </div>
                      <RecipientSelect
                        ariaLabel={`New owner for ${client.name}`}
                        value={overrides[client.id] ?? ""}
                        onChange={(value) =>
                          setOverrides((current) => ({ ...current, [client.id]: value }))
                        }
                        recipients={recipients}
                        emptyLabel={
                          defaultTo
                            ? `Default (${amDisplayName(recipients.find((r) => r.id === defaultTo))})`
                            : "Default owner"
                        }
                        disabled={!checked || saving}
                        className="h-8 text-xs sm:w-56"
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {selected.size > 0 && missingOwner > 0 && (
            <p className="text-xs text-warning">
              Choose a new owner for {missingOwner} selected client{missingOwner === 1 ? "" : "s"}.
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {saving ? "Transferring..." : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
