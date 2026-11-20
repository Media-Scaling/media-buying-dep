import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SummaryCard } from "@/components/app/summary-card";
import { useAccountManagers } from "@/features/management/queries";
import { useClientsData } from "@/features/portfolio/queries";
import { amDisplayName, isInactiveStatus } from "@/lib/am";
import { useSetupSummary } from "../api/setup-queries";
import { SetupChip } from "../components/client-setup";
import { SETUP_STEPS, setupStepLabel, setupStepShort } from "../model/setup";

export function SetupPage() {
  const clientsQuery = useClientsData();
  const summaryQuery = useSetupSummary();
  const accountManagersQuery = useAccountManagers();
  // Inactive accounts are not worked actively: no totals or rows for them.
  const clientsData = useMemo(
    () => (clientsQuery.data ?? []).filter(({ client }) => !isInactiveStatus(client.status)),
    [clientsQuery.data],
  );
  const inactiveCount = (clientsQuery.data?.length ?? 0) - clientsData.length;
  const summary = useMemo(() => {
    const activeIds = new Set(clientsData.map(({ client }) => client.id));
    return (summaryQuery.data ?? []).filter((setup) => activeIds.has(setup.client_id));
  }, [clientsData, summaryQuery.data]);
  const accountManagers = accountManagersQuery.data;

  const [search, setSearch] = useState("");
  const [amFilter, setAmFilter] = useState("");
  const [onlyProblems, setOnlyProblems] = useState(false);

  const isLoading =
    clientsQuery.isPending || summaryQuery.isPending || accountManagersQuery.isPending;
  const isError = clientsQuery.isError || summaryQuery.isError || accountManagersQuery.isError;
  const byClient = useMemo(
    () => new Map((summary ?? []).map((setup) => [setup.client_id, setup])),
    [summary],
  );

  const amName = useMemo(() => {
    const map = new Map((accountManagers ?? []).map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (map.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  const rows = useMemo(() => {
    return (clientsData ?? [])
      .map(({ client }) => ({ client, setup: byClient.get(client.id) ?? null }))
      .filter((row) => !search || row.client.name.toLowerCase().includes(search.toLowerCase()))
      .filter((row) => !amFilter || (row.client.assigned_am_id ?? "") === amFilter)
      .filter((row) => !onlyProblems || (row.setup?.steps_issue ?? 0) > 0)
      .sort(
        (first, second) =>
          (second.setup?.steps_issue ?? 0) - (first.setup?.steps_issue ?? 0) ||
          (first.setup?.steps_ok ?? 0) - (second.setup?.steps_ok ?? 0) ||
          first.client.name.localeCompare(second.client.name),
      );
  }, [clientsData, byClient, search, amFilter, onlyProblems]);

  const totals = useMemo(() => {
    const all = summary ?? [];
    return {
      clients: all.length,
      withIssues: all.filter((setup) => setup.steps_issue > 0).length,
      fullyOk: all.filter((setup) => setup.steps_ok === SETUP_STEPS.length).length,
      pending: all.reduce((total, setup) => total + setup.steps_pending, 0),
    };
  }, [summary]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Setup</h1>
        <p className="text-sm text-muted-foreground">
          Every client against the {SETUP_STEPS.length} setup steps. Edit a client's steps on their
          Setup tab.
          {inactiveCount > 0 &&
            ` ${inactiveCount} inactive client${inactiveCount === 1 ? "" : "s"} not counted.`}
        </p>
      </div>

      {(isLoading || isError) && (
        <QueryFeedback
          error={isError}
          loadingLabel="Loading setup overview..."
          errorLabel="Couldn't load the setup overview. No totals or client checks are being shown."
          onRetry={() => {
            void clientsQuery.refetch();
            void summaryQuery.refetch();
            void accountManagersQuery.refetch();
          }}
          retrying={
            clientsQuery.isFetching || summaryQuery.isFetching || accountManagersQuery.isFetching
          }
        />
      )}

      {!isLoading && !isError && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryCard label="Clients" value={String(totals.clients)} />
            <SummaryCard
              label="With issues"
              value={String(totals.withIssues)}
              hint="at least one step marked Issue"
            />
            <SummaryCard
              label="Fully set up"
              value={String(totals.fullyOk)}
              hint={`all ${SETUP_STEPS.length} steps OK`}
            />
            <SummaryCard
              label="Steps pending"
              value={String(totals.pending)}
              hint="never checked"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Search client"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-9 w-56"
            />
            <select
              value={amFilter}
              onChange={(event) => setAmFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">AM: all</option>
              {(accountManagers ?? []).map((accountManager) => (
                <option key={accountManager.id} value={accountManager.id}>
                  {amDisplayName(accountManager)}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={onlyProblems}
                onChange={(event) => setOnlyProblems(event.target.checked)}
              />
              Only clients with issues
            </label>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">AM</th>
                  <th className="px-3 py-2 font-medium">OK</th>
                  {SETUP_STEPS.map((step) => (
                    <th key={step} className="px-2 py-2 font-medium" title={setupStepLabel[step]}>
                      {setupStepShort[step]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td
                      colSpan={3 + SETUP_STEPS.length}
                      className="px-3 py-6 text-center text-muted-foreground"
                    >
                      No clients match these filters.
                    </td>
                  </tr>
                )}
                {rows.map(({ client, setup }) => (
                  <tr
                    key={client.id}
                    className="border-b border-border last:border-0 hover:bg-muted/40"
                  >
                    <td className="px-3 py-2">
                      <Link
                        to="/clients/$clientId"
                        params={{ clientId: client.id }}
                        className="font-medium hover:underline"
                      >
                        {client.name}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {amName(client.assigned_am_id)}
                    </td>
                    <td className="px-3 py-2 text-xs tabular-nums">
                      <span
                        className={
                          setup && setup.steps_issue > 0
                            ? "font-medium text-destructive"
                            : "text-muted-foreground"
                        }
                      >
                        {setup ? `${setup.steps_ok}/${SETUP_STEPS.length}` : "—"}
                      </span>
                    </td>
                    {SETUP_STEPS.map((step) => (
                      <td key={step} className="px-2 py-2">
                        <SetupChip status={setup ? setup[step] : null} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
