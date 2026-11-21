import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/app/chip";
import { CLIENT_PHASES, type Client, type ClientPhase, stageNumber } from "@/lib/am";
import { formatDateTime } from "@/lib/format";
import { operationStageTone, operationalStage } from "@/features/operations";

/**
 * Where the client is (stage n of 7), what we do next and what we are waiting
 * for from the client. Functional baseline; layout is for the front-end pass.
 */
export function ClientOperationalSummary({
  client,
  assignedAm,
}: {
  client: Client;
  assignedAm: string;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [phase, setPhase] = useState<ClientPhase>(client.phase);
  const [nextStep, setNextStep] = useState(client.next_step ?? "");
  const [missing, setMissing] = useState(client.missing_from_client ?? "");

  useEffect(() => {
    setPhase(client.phase);
    setNextStep(client.next_step ?? "");
    setMissing(client.missing_from_client ?? "");
  }, [client]);

  async function save() {
    setSaving(true);
    const ok = await runWrite(
      supabase
        .from("clients")
        .update({
          phase,
          next_step: nextStep.trim() || null,
          missing_from_client: missing.trim() || null,
        })
        .eq("id", client.id),
      { error: "Couldn't update the client", success: "Client updated" },
    );
    if (ok) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: portfolioKeys.client(client.id) }),
        queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() }),
        invalidatePortfolioOverview(queryClient),
      ]);
      setEditing(false);
    }
    setSaving(false);
  }

  const stage = operationalStage({ phase: client.phase, stage_number: stageNumber(client.phase) });

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Account operation
        </p>
        {!editing && (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil /> Update
          </Button>
        )}
      </div>

      {!editing ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <OperationalField label="Stage">
            <Chip tone={operationStageTone(client)}>{stage}</Chip>
          </OperationalField>
          <OperationalField label="Next step">
            <p className={client.next_step ? "font-medium" : "text-warning"}>
              {client.next_step || "No next step"}
            </p>
          </OperationalField>
          <OperationalField label="Missing from client">
            <p className={client.missing_from_client ? "font-medium text-warning" : "font-medium"}>
              {client.missing_from_client || "Nothing"}
            </p>
          </OperationalField>
          <OperationalField label="Client Partner">
            <p className="font-medium">{assignedAm}</p>
          </OperationalField>
          <OperationalField label="Last update">
            <p className="font-medium">{formatDateTime(client.last_update)}</p>
          </OperationalField>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="operational-phase">Stage</Label>
              <select
                id="operational-phase"
                value={phase}
                onChange={(event) => setPhase(event.target.value as ClientPhase)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {CLIENT_PHASES.map((option) => (
                  <option key={option} value={option}>
                    {operationalStage({ phase: option, stage_number: stageNumber(option) })}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="operational-next-step">Next step</Label>
              <Textarea
                id="operational-next-step"
                rows={2}
                value={nextStep}
                onChange={(event) => setNextStep(event.target.value)}
              />
            </div>
            <div className="space-y-1.5 md:col-span-3">
              <Label htmlFor="operational-missing">Missing from client</Label>
              <Textarea
                id="operational-missing"
                rows={2}
                value={missing}
                onChange={(event) => setMissing(event.target.value)}
                placeholder="Logo, photos, ad account access, compliance approval..."
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? "Saving..." : "Save"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function OperationalField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <div className="text-sm">{children}</div>
    </div>
  );
}
