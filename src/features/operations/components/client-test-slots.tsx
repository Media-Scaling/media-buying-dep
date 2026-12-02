import { Link } from "@tanstack/react-router";
import { FlaskConical, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/app/chip";
import { EmptyState } from "@/components/app/empty-state";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { useCanWrite } from "@/features/management/queries";
import { useClientOverviewRow } from "@/features/portfolio/queries";
import { useAdTestActions } from "../api/ad-test-mutations";
import { useAdTestOverview, useClientAdTestRuns } from "../api/test-slot-queries";
import {
  isOpenRunStatus,
  adTestTitle,
  runDateLabel,
  runTotalsLine,
  sortRuns,
  type ClientAdTestRun,
} from "../model/test-slot";
import {
  AdTestIdeaDialog,
  AdTestStatusChip,
  RunEditorDialog,
  RunExistingTestDialog,
} from "./ad-test-dialogs";

type Dialog = { kind: "new" } | { kind: "existing" } | { kind: "run"; run: ClientAdTestRun };

/**
 * Ad tests tab of a client: this client's runs (open first) with their test.
 * New test creates the idea and its first run here in one step
 * (create_ad_test_for_client); an idle test from the library can also start
 * here (start_ad_test_run).
 */
export function ClientTestSlots({ clientId }: { clientId: string }) {
  const runsQuery = useClientAdTestRuns(clientId);
  const testsQuery = useAdTestOverview();
  const clientQuery = useClientOverviewRow(clientId);
  const canWrite = useCanWrite();
  const { createTestForClient } = useAdTestActions();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const runs = useMemo(() => sortRuns(runsQuery.data ?? []), [runsQuery.data]);
  const clientName = clientQuery.data?.name ?? "this client";
  const idleTests = useMemo(
    () => (testsQuery.data ?? []).filter((test) => !test.is_running && !test.is_archived),
    [testsQuery.data],
  );
  const openCount = runs.filter((run) => isOpenRunStatus(run.status)).length;
  const winners = runs.filter((run) => run.status === "Winner").length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionTitle title="Ad tests" />
          <p className="mt-1 text-xs text-muted-foreground">
            {openCount} open · {winners} {winners === 1 ? "winner" : "winners"} · {runs.length}{" "}
            {runs.length === 1 ? "run" : "runs"}
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialog({ kind: "existing" })}
              disabled={testsQuery.isPending}
            >
              Run an existing test
            </Button>
            <Button type="button" onClick={() => setDialog({ kind: "new" })}>
              <Plus aria-hidden="true" />
              New test
            </Button>
          </div>
        )}
      </div>

      <div className="rounded-xl bg-card shadow-card">
        {(runsQuery.isPending || runsQuery.isError) && (
          <div className="p-4">
            <QueryFeedback
              error={runsQuery.isError}
              loadingLabel="Loading ad tests..."
              errorLabel="Couldn't load this client's ad tests."
              onRetry={() => void runsQuery.refetch()}
              retrying={runsQuery.isFetching}
            />
          </div>
        )}
        {!runsQuery.isPending && !runsQuery.isError && runs.length === 0 && (
          <EmptyState
            icon={FlaskConical}
            compact
            title="No ad tests for this client yet"
            description={
              canWrite
                ? "Create a new test or run one from the library."
                : "Tests started for this client show here."
            }
          />
        )}
        {runs.length > 0 && (
          <ul className="divide-y divide-separator">
            {runs.map((run) => {
              const title = adTestTitle(run.test);
              return (
                <li
                  key={run.id}
                  className="flex min-h-11 flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-sm font-semibold break-words">{title}</span>
                      <AdTestStatusChip status={run.status} />
                      {run.test.format && <Chip>{run.test.format}</Chip>}
                      {run.test.awareness_level && <Chip>{run.test.awareness_level}</Chip>}
                    </div>
                    {run.test.hook && (
                      <p className="text-xs break-words text-muted-foreground">{run.test.hook}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {runDateLabel(run)}
                      {run.campaign ? ` · ${run.campaign}` : ""}
                      {run.ad_set ? ` · ${run.ad_set}` : ""}
                    </p>
                    <p className="text-xs tabular-nums">{runTotalsLine(run)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setDialog({ kind: "run", run })}
                    >
                      {canWrite ? "Edit run" : "View run"}
                      <span className="sr-only"> {title}</span>
                    </Button>
                    <Button asChild size="sm" variant="ghost">
                      <Link to="/test-slots" search={{ test: run.test_id }}>
                        All runs
                        <span className="sr-only"> of {title}</span>
                      </Link>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {dialog?.kind === "new" && (
        <AdTestIdeaDialog
          title="New test"
          description={`Creates the test idea and starts its first run for ${clientName} (Briefed).`}
          submitLabel="Create and start"
          onSubmit={(idea) => createTestForClient(clientId, idea)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "existing" && (
        <RunExistingTestDialog
          clientId={clientId}
          clientName={clientName}
          tests={idleTests}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "run" && (
        <RunEditorDialog
          run={dialog.run}
          testTitle={adTestTitle(dialog.run.test)}
          clientName={clientName}
          readOnly={!canWrite}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
