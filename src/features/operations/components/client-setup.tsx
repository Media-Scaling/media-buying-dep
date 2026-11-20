import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useClientSetupChecks } from "../api/setup-queries";
import {
  SETUP_STATUS,
  SETUP_STEPS,
  type SetupCheck,
  type SetupStatus,
  type SetupStep,
  setupStatusTone,
  setupStepLabel,
} from "../model/setup";
import { operationsKeys } from "../query-keys";

export function ClientSetup({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const setupQuery = useClientSetupChecks(clientId);
  const checks = setupQuery.data ?? [];

  const byStep = new Map(checks.map((check) => [check.step, check]));
  const okCount = checks.filter((check) => check.status === "OK").length;
  const issueCount = checks.filter((check) => check.status === "Issue").length;

  async function update(check: SetupCheck, patch: { status?: SetupStatus; notes?: string | null }) {
    const ok = await runWrite(
      supabase
        .from("client_setup_checks")
        .update({
          ...patch,
          ...(patch.status
            ? { checked_at: patch.status === "Pending" ? null : new Date().toISOString() }
            : {}),
        })
        .eq("id", check.id),
      { error: "Couldn't save this step" },
    );
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: operationsKeys.setupChecks(clientId) });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.setupSummary() });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Setup checks
        </h2>
        <span className="text-xs text-muted-foreground">
          {okCount}/{SETUP_STEPS.length} OK
          {issueCount > 0 && (
            <span className="ml-1 text-destructive">· {issueCount} with issues</span>
          )}
        </span>
      </div>

      <div className="rounded-lg border border-border bg-card">
        {(setupQuery.isPending || setupQuery.isError) && (
          <div className="p-3">
            <QueryFeedback
              error={setupQuery.isError}
              loadingLabel="Loading setup checks..."
              errorLabel="Couldn't load this client's setup checks."
              onRetry={() => void setupQuery.refetch()}
              retrying={setupQuery.isFetching}
            />
          </div>
        )}
        {!setupQuery.isPending && !setupQuery.isError && checks.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            No setup checks yet — they're created automatically for each client.
          </p>
        )}
        {!setupQuery.isError && checks.length > 0 && (
          <div className="divide-y divide-border">
            {SETUP_STEPS.map((step) => {
              const check = byStep.get(step);
              if (!check) return null;
              return <SetupRow key={step} step={step} check={check} onSave={update} />;
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function SetupRow({
  step,
  check,
  onSave,
}: {
  step: SetupStep;
  check: SetupCheck;
  onSave: (
    check: SetupCheck,
    patch: { status?: SetupStatus; notes?: string | null },
  ) => Promise<void>;
}) {
  const [notes, setNotes] = useState(check.notes ?? "");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setNotes(check.notes ?? "");
  }, [check.notes]);

  return (
    <div className="px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-[150px] flex-1 text-sm font-medium">{setupStepLabel[step]}</span>

        <div className="flex items-center gap-1">
          {SETUP_STATUS.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onSave(check, { status })}
              className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                check.status === status
                  ? setupStatusTone[status]
                  : "border-border bg-transparent text-muted-foreground hover:bg-muted"
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setEditing((current) => !current)}
          className="shrink-0 text-xs text-muted-foreground hover:underline"
        >
          {check.notes ? "Note" : "+ note"}
        </button>
      </div>

      {check.notes && !editing && (
        <p className="mt-1 text-xs text-muted-foreground">{check.notes}</p>
      )}

      {editing && (
        <div className="mt-2 flex items-center gap-2">
          <Input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="What's wrong, or what was confirmed"
            className="h-8 text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={async () => {
              await onSave(check, { notes: notes.trim() || null });
              setEditing(false);
            }}
          >
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

export function SetupChip({ status }: { status: SetupStatus | null }) {
  if (!status) return <span className="text-xs text-muted-foreground">—</span>;
  return <Chip tone={setupStatusTone[status]}>{status}</Chip>;
}
