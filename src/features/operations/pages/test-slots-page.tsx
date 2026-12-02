import { Link } from "@tanstack/react-router";
import { ChevronRight, FlaskConical, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/app/chip";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { StatGrid } from "@/components/app/stat-card";
import { SummaryCard } from "@/components/app/summary-card";
import { useCanWrite } from "@/features/management/queries";
import { useClientOverview } from "@/features/portfolio/queries";
import { formatCurrency, formatInteger, formatRoasValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAdTestActions } from "../api/ad-test-mutations";
import { useAdTestOverview, useAdTestRuns } from "../api/test-slot-queries";
import {
  AdTestIdeaDialog,
  AdTestStatusChip,
  DisabledWithReason,
  RunEditorDialog,
  StartRunDialog,
} from "../components/ad-test-dialogs";
import {
  AD_TEST_STATUS_FILTERS,
  adTestDisplayStatus,
  adTestStatusTone,
  adTestTitle,
  filterAdTests,
  ideaFromTest,
  runDateLabel,
  sortRuns,
  startRunBlockedReason,
  type AdTestOverview,
  type AdTestRunWithClient,
} from "../model/test-slot";

const filterClass =
  "h-8 cursor-pointer rounded-lg bg-card px-2.5 text-[13px] font-medium shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-elevated";

type Dialog =
  | { kind: "new" }
  | { kind: "edit"; test: AdTestOverview }
  | { kind: "start"; test: AdTestOverview }
  | { kind: "run"; test: AdTestOverview; run: AdTestRunWithClient };

/**
 * Ad tests: a shared library of reusable test ideas. Each run belongs to one
 * client; a test has at most one open run and can run again once it finishes.
 * Rows and statuses come from ad_test_overview (DATA_MODEL section 15).
 */
export function TestSlotsPage({ openTestId }: { openTestId?: string | undefined }) {
  const testsQuery = useAdTestOverview();
  const runsQuery = useAdTestRuns();
  const clientsQuery = useClientOverview();
  const canWrite = useCanWrite();
  const actions = useAdTestActions();
  const tests = useMemo(() => testsQuery.data ?? [], [testsQuery.data]);
  const runs = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [clientId, setClientId] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(openTestId ? [openTestId] : []),
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);

  // A new ?test= (global search while this page is open) expands that test.
  const [requestedTest, setRequestedTest] = useState(openTestId);
  if (requestedTest !== openTestId) {
    setRequestedTest(openTestId);
    if (openTestId) setExpanded((current) => new Set(current).add(openTestId));
  }

  const clients = useMemo(
    () =>
      (clientsQuery.data ?? []).map((client) => ({
        id: client.client_id,
        name: client.name,
        inactive: client.is_inactive,
      })),
    [clientsQuery.data],
  );
  const clientOptions = useMemo(() => {
    const withRuns = new Set(runs.map((run) => run.client_id));
    return clients.filter((client) => withRuns.has(client.id));
  }, [clients, runs]);

  const runsByTest = useMemo(() => {
    const map = new Map<string, AdTestRunWithClient[]>();
    for (const run of runs) map.set(run.test_id, [...(map.get(run.test_id) ?? []), run]);
    for (const [key, list] of map) map.set(key, sortRuns(list));
    return map;
  }, [runs]);

  const rows = useMemo(() => {
    const filtered = filterAdTests(tests, runs, { status, clientId, search });
    // The test opened from global search stays visible whatever the filters.
    const focused = openTestId ? tests.find((test) => test.test_id === openTestId) : undefined;
    return focused && !filtered.includes(focused) ? [focused, ...filtered] : filtered;
  }, [tests, runs, status, clientId, search, openTestId]);

  const loaded = !testsQuery.isPending && !testsQuery.isError;
  useEffect(() => {
    if (!loaded || !openTestId) return;
    document
      .getElementById(`ad-test-${openTestId}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [loaded, openTestId]);

  const active = tests.filter((test) => !test.is_archived);
  const filtersOn = Boolean(search.trim() || status || clientId);

  function toggle(testId: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(testId)) next.delete(testId);
      else next.add(testId);
      return next;
    });
  }

  async function remove(test: AdTestOverview) {
    if (!window.confirm(`Delete the ad test "${adTestTitle(test)}"? This can't be undone.`)) return;
    await actions.deleteTest(test.test_id);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ad tests"
        description="Reusable test ideas. Each run belongs to one client; once it ends as Winner or Loser, the test can run again for another client."
        actions={
          canWrite && (
            <Button type="button" onClick={() => setDialog({ kind: "new" })}>
              <Plus aria-hidden="true" />
              New test
            </Button>
          )
        }
      />

      {(testsQuery.isPending || testsQuery.isError) && (
        <QueryFeedback
          error={testsQuery.isError}
          loadingLabel="Loading ad tests..."
          errorLabel="Couldn't load the ad tests."
          onRetry={() => void testsQuery.refetch()}
          retrying={testsQuery.isFetching}
        />
      )}

      {loaded && (
        <>
          <StatGrid count={4}>
            <SummaryCard label="Tests" value={String(active.length)} />
            <SummaryCard
              label="Ideas"
              value={String(active.filter((test) => adTestDisplayStatus(test) === "Idea").length)}
            />
            <SummaryCard
              label="Running"
              value={String(active.filter((test) => test.is_running).length)}
            />
            <SummaryCard
              label="Winning runs"
              value={String(tests.reduce((sum, test) => sum + test.winner_count, 0))}
            />
          </StatGrid>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              aria-label="Search ad tests"
              placeholder="Search angle, hook, client or campaign"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-8 w-full rounded-lg bg-fill shadow-none sm:w-64 dark:bg-fill"
            />
            <select
              aria-label="Status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className={filterClass}
            >
              <option value="">Status: all active</option>
              {AD_TEST_STATUS_FILTERS.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
            <select
              aria-label="Client"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              className={cn(filterClass, "max-w-[220px]")}
            >
              <option value="">Client: all</option>
              {clientOptions.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
            {filtersOn && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setStatus("");
                  setClientId("");
                }}
              >
                Clear filters
              </Button>
            )}
          </div>

          <div className="rounded-xl bg-card shadow-card">
            {rows.length === 0 ? (
              <EmptyState
                icon={FlaskConical}
                compact
                title={tests.length === 0 ? "No ad tests yet" : "No ad tests match these filters"}
                description={
                  tests.length === 0
                    ? "Create a test idea, then start a run for a client."
                    : "Change or clear the filters to see more tests."
                }
                action={
                  tests.length === 0 && canWrite ? (
                    <Button type="button" onClick={() => setDialog({ kind: "new" })}>
                      New test
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <ul className="divide-y divide-separator">
                {rows.map((test) => (
                  <AdTestRow
                    key={test.test_id}
                    test={test}
                    runs={runsByTest.get(test.test_id) ?? []}
                    runsState={runsQuery}
                    expanded={expanded.has(test.test_id)}
                    highlighted={test.test_id === openTestId}
                    canWrite={canWrite}
                    onToggle={() => toggle(test.test_id)}
                    onStart={() => setDialog({ kind: "start", test })}
                    onEdit={() => setDialog({ kind: "edit", test })}
                    onArchive={(archived) =>
                      void actions.updateTest(
                        test.test_id,
                        { archived_at: archived ? new Date().toISOString() : null },
                        archived ? "Ad test archived" : "Ad test restored",
                      )
                    }
                    onDelete={() => void remove(test)}
                    onOpenRun={(run) => setDialog({ kind: "run", test, run })}
                  />
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {dialog?.kind === "new" && (
        <AdTestIdeaDialog
          title="New test"
          description="Save the idea first. Start a run for a client when it's ready."
          submitLabel="Create test"
          onSubmit={actions.createTest}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "edit" && (
        <AdTestIdeaDialog
          title="Edit test"
          description="Changes apply to every run of this test."
          submitLabel="Save"
          initial={ideaFromTest(dialog.test)}
          onSubmit={(idea) => actions.updateTest(dialog.test.test_id, idea)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "start" && (
        <StartRunDialog test={dialog.test} clients={clients} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "run" && (
        <RunEditorDialog
          run={dialog.run}
          testTitle={adTestTitle(dialog.test)}
          clientName={dialog.run.client_name}
          readOnly={!canWrite}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function AdTestRow({
  test,
  runs,
  runsState,
  expanded,
  highlighted,
  canWrite,
  onToggle,
  onStart,
  onEdit,
  onArchive,
  onDelete,
  onOpenRun,
}: {
  test: AdTestOverview;
  runs: AdTestRunWithClient[];
  runsState: { isPending: boolean; isError: boolean; refetch: () => unknown; isFetching: boolean };
  expanded: boolean;
  highlighted: boolean;
  canWrite: boolean;
  onToggle: () => void;
  onStart: () => void;
  onEdit: () => void;
  onArchive: (archived: boolean) => void;
  onDelete: () => void;
  onOpenRun: (run: AdTestRunWithClient) => void;
}) {
  const status = adTestDisplayStatus(test);
  const title = adTestTitle(test);
  const blocked = startRunBlockedReason(test);
  const panelId = `ad-test-runs-${test.test_id}`;
  const lastResult = test.last_result;

  return (
    <li id={`ad-test-${test.test_id}`} className={cn(highlighted && "bg-primary-soft/40")}>
      <div className="flex min-h-11 flex-col gap-3 px-4 py-2.5 lg:flex-row lg:items-center lg:gap-4">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-start gap-2 rounded-md text-left focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-90",
            )}
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold break-words">{title}</span>
            {test.hook && (
              <span className="block text-xs break-words text-muted-foreground">{test.hook}</span>
            )}
            <span className="sr-only">
              {expanded ? ", hide runs" : `, show ${test.run_count} runs`}
            </span>
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-1.5 pl-6 lg:w-[220px] lg:pl-0">
          <AdTestStatusChip status={status} />
          {test.format && <Chip>{test.format}</Chip>}
          {test.awareness_level && <Chip>{test.awareness_level}</Chip>}
        </div>

        <div className="pl-6 text-xs lg:w-[180px] lg:pl-0">
          <p className="text-muted-foreground">Current client</p>
          {test.open_run_client_id && test.open_run_client_name ? (
            <Link
              to="/clients/$clientId"
              params={{ clientId: test.open_run_client_id }}
              search={{ section: "ad-tests" }}
              className="font-medium text-primary hover:underline"
            >
              {test.open_run_client_name}
            </Link>
          ) : (
            <p>{test.is_running ? "Another client" : "None"}</p>
          )}
        </div>

        <div className="pl-6 text-xs lg:w-[170px] lg:pl-0">
          <p className="text-muted-foreground">
            {test.run_count} {test.run_count === 1 ? "run" : "runs"}
          </p>
          {lastResult ? (
            <p>
              Last:{" "}
              <span
                className={cn(
                  "font-semibold",
                  lastResult === "Winner" ? "text-success" : "text-warning",
                )}
              >
                {lastResult}
              </span>
              {test.last_finished_client_name ? ` (${test.last_finished_client_name})` : ""}
            </p>
          ) : (
            <p>No result yet</p>
          )}
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-1.5 pl-6 lg:justify-end lg:pl-0">
            {blocked ? (
              <DisabledWithReason reason={blocked}>
                <Button type="button" size="sm" variant="outline" disabled>
                  Start run
                </Button>
              </DisabledWithReason>
            ) : (
              <Button type="button" size="sm" variant="outline" onClick={onStart}>
                Start run
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={onEdit}>
              Edit
            </Button>
            {test.is_archived ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => onArchive(false)}>
                Restore
              </Button>
            ) : test.run_count > 0 || test.is_running ? (
              test.is_running ? (
                <DisabledWithReason reason="Finish the open run (Winner or Loser) before archiving.">
                  <Button type="button" size="sm" variant="ghost" disabled>
                    Archive
                  </Button>
                </DisabledWithReason>
              ) : (
                <Button type="button" size="sm" variant="ghost" onClick={() => onArchive(true)}>
                  Archive
                </Button>
              )
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={onDelete}
              >
                Delete
              </Button>
            )}
          </div>
        )}
      </div>

      {expanded && (
        <div id={panelId} className="space-y-3 px-4 pb-4 lg:pl-10">
          {(test.creative_link || test.notes) && (
            <div className="space-y-1 text-xs text-muted-foreground">
              {test.creative_link && (
                <p className="break-all">
                  Creative:{" "}
                  <a
                    href={test.creative_link}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary hover:underline"
                  >
                    {test.creative_link}
                  </a>
                </p>
              )}
              {test.notes && <p className="whitespace-pre-line">{test.notes}</p>}
            </div>
          )}
          <RunHistory runs={runs} runsState={runsState} canWrite={canWrite} onOpenRun={onOpenRun} />
        </div>
      )}
    </li>
  );
}

function RunHistory({
  runs,
  runsState,
  canWrite,
  onOpenRun,
}: {
  runs: AdTestRunWithClient[];
  runsState: { isPending: boolean; isError: boolean; refetch: () => unknown; isFetching: boolean };
  canWrite: boolean;
  onOpenRun: (run: AdTestRunWithClient) => void;
}) {
  if (runsState.isPending || runsState.isError) {
    return (
      <QueryFeedback
        error={runsState.isError}
        loadingLabel="Loading runs..."
        errorLabel="Couldn't load the runs."
        onRetry={() => void runsState.refetch()}
        retrying={runsState.isFetching}
      />
    );
  }
  if (runs.length === 0) {
    return (
      <p className="rounded-lg bg-sunk px-3 py-3 text-sm text-muted-foreground">
        No runs yet. Start a run to test this idea with a client.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto rounded-lg bg-sunk">
      <table className="w-full min-w-[960px] text-sm">
        <caption className="sr-only">Runs of this test, open first</caption>
        <thead className="border-b border-separator text-left text-muted-foreground">
          <tr>
            <th scope="col" className="h-9 px-3 font-semibold">
              Client
            </th>
            <th scope="col" className="h-9 px-3 font-semibold">
              Dates
            </th>
            <th scope="col" className="h-9 px-3 font-semibold">
              Status
            </th>
            {["Spend", "Leads", "Booked", "Sales", "Revenue", "CPL", "ROAS"].map((label) => (
              <th key={label} scope="col" className="h-9 px-3 text-right font-semibold">
                {label}
              </th>
            ))}
            <th scope="col" className="h-9 px-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr
              key={run.id}
              className="border-t border-separator transition-colors hover:bg-muted/40"
            >
              <td className="px-3 py-2.5">
                <Link
                  to="/clients/$clientId"
                  params={{ clientId: run.client_id }}
                  search={{ section: "ad-tests" }}
                  className="font-medium hover:underline"
                >
                  {run.client_name}
                </Link>
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap">{runDateLabel(run)}</td>
              <td className="px-3 py-2.5">
                <Chip tone={adTestStatusTone[run.status]}>{run.status}</Chip>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(run.spend)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatInteger(run.leads)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {formatInteger(run.booked_calls)}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatInteger(run.sales)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(run.revenue)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatCurrency(run.cpl)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{formatRoasValue(run.roas)}</td>
              <td className="px-3 py-2.5 text-right">
                <Button type="button" size="sm" variant="ghost" onClick={() => onOpenRun(run)}>
                  {canWrite ? "Edit" : "View"}
                  <span className="sr-only"> run for {run.client_name}</span>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
