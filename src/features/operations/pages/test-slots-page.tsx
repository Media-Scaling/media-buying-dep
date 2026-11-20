import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SummaryCard } from "@/components/app/summary-card";
import { useAccountManagers } from "@/features/management/queries";
import { useClientsData } from "@/features/portfolio/queries";
import { type Client, amDisplayName, formatDate, onlyActive } from "@/lib/am";
import { useTestSlotSummary } from "../api/test-slot-queries";
import type { TestSlotSummaryRow } from "../model/test-slot";

type ClientAggregate = {
  client: Client;
  amName: string;
  amId: string;
  productsFilled: number;
  shipped: number;
  launched: number;
  stuckInQa: number;
  overdue: number;
  dueSoon: number;
  zeroTests: boolean;
  nextLaunchDeadline: string | null;
  lastLaunchDate: string | null;
};

const EMPTY_SUMMARY: Omit<TestSlotSummaryRow, "client_id"> = {
  products_filled: 0,
  funnels_shipped: 0,
  fully_launched: 0,
  stuck_in_qa: 0,
  overdue_funnels: 0,
  funnels_due_soon: 0,
  overdue_launches: 0,
  launches_due_soon: 0,
  overdue_slots: 0,
  slots_due_soon: 0,
  next_launch_deadline: null,
  last_launch_date: null,
};

export function TestSlotsPage() {
  const clientsQuery = useClientsData();
  const summaryQuery = useTestSlotSummary();
  const accountManagersQuery = useAccountManagers();
  const allClients = useMemo(
    () => (clientsQuery.data ?? []).map(({ client }) => client),
    [clientsQuery.data],
  );
  // Inactive accounts are not worked actively: no totals, breakdowns or rows for them.
  const clients = useMemo(() => onlyActive(allClients), [allClients]);
  const inactiveCount = allClients.length - clients.length;
  const slots = useMemo(() => {
    const activeIds = new Set(clients.map((client) => client.id));
    return (summaryQuery.data ?? []).filter((summary) => activeIds.has(summary.client_id));
  }, [clients, summaryQuery.data]);
  const accountManagers = useMemo(
    () => accountManagersQuery.data ?? [],
    [accountManagersQuery.data],
  );

  const [search, setSearch] = useState("");
  const [amFilter, setAmFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState("");

  const isPending =
    clientsQuery.isPending || summaryQuery.isPending || accountManagersQuery.isPending;
  const isError = clientsQuery.isError || summaryQuery.isError || accountManagersQuery.isError;
  const slotsByClient = useMemo(
    () => new Map(slots.map((summary) => [summary.client_id, summary])),
    [slots],
  );
  const accountManagerMap = useMemo(
    () => new Map(accountManagers.map((accountManager) => [accountManager.id, accountManager])),
    [accountManagers],
  );

  const clientAggregates: ClientAggregate[] = useMemo(() => {
    return clients.map((client) => {
      const summary = slotsByClient.get(client.id) ?? EMPTY_SUMMARY;
      const accountManager = client.assigned_am_id
        ? accountManagerMap.get(client.assigned_am_id)
        : null;
      return {
        client,
        amId: client.assigned_am_id ?? "",
        amName: amDisplayName(accountManager),
        productsFilled: summary.products_filled,
        shipped: summary.funnels_shipped,
        launched: summary.fully_launched,
        stuckInQa: summary.stuck_in_qa,
        overdue:
          summary.overdue_slots ?? Math.max(summary.overdue_funnels, summary.overdue_launches),
        dueSoon:
          summary.slots_due_soon ?? Math.max(summary.funnels_due_soon, summary.launches_due_soon),
        zeroTests: summary.products_filled === 0,
        nextLaunchDeadline: summary.next_launch_deadline ?? null,
        lastLaunchDate: summary.last_launch_date ?? null,
      };
    });
  }, [clients, slotsByClient, accountManagerMap]);

  const overview = useMemo(() => {
    const sum = (pick: (summary: TestSlotSummaryRow) => number) =>
      slots.reduce((total, summary) => total + (pick(summary) || 0), 0);
    return {
      totalClients: clients.length,
      funnelsShipped: sum((summary) => summary.funnels_shipped),
      fullyLaunched: sum((summary) => summary.fully_launched),
      stuckInQa: sum((summary) => summary.stuck_in_qa),
      overdueSlots: sum(
        (summary) =>
          summary.overdue_slots ?? Math.max(summary.overdue_funnels, summary.overdue_launches),
      ),
      dueNext7Slots: sum(
        (summary) =>
          summary.slots_due_soon ?? Math.max(summary.funnels_due_soon, summary.launches_due_soon),
      ),
      clientsWithZeroTests: clientAggregates.filter((client) => client.zeroTests).length,
    };
  }, [clients, slots, clientAggregates]);

  const accountManagerBreakdown = useMemo(() => {
    const breakdown = new Map<
      string,
      {
        amId: string;
        amName: string;
        clients: number;
        shipped: number;
        launched: number;
        stuckInQa: number;
        overdue: number;
        dueSoon: number;
      }
    >();
    for (const aggregate of clientAggregates) {
      const key = aggregate.amId || "unassigned";
      if (!breakdown.has(key)) {
        breakdown.set(key, {
          amId: key,
          amName: aggregate.amId ? aggregate.amName : "Unassigned",
          clients: 0,
          shipped: 0,
          launched: 0,
          stuckInQa: 0,
          overdue: 0,
          dueSoon: 0,
        });
      }
      const row = breakdown.get(key)!;
      row.clients += 1;
      row.shipped += aggregate.shipped;
      row.launched += aggregate.launched;
      row.stuckInQa += aggregate.stuckInQa;
      row.overdue += aggregate.overdue;
      row.dueSoon += aggregate.dueSoon;
    }
    return [...breakdown.values()].sort((first, second) => second.clients - first.clients);
  }, [clientAggregates]);

  const filteredClients = useMemo(() => {
    return clientAggregates
      .filter(
        (aggregate) =>
          !search || aggregate.client.name.toLowerCase().includes(search.toLowerCase()),
      )
      .filter((aggregate) => !amFilter || aggregate.amId === amFilter)
      .filter((aggregate) => {
        if (!riskFilter) return true;
        if (riskFilter === "overdue") return aggregate.overdue > 0;
        if (riskFilter === "due-soon") return aggregate.dueSoon > 0;
        if (riskFilter === "zero") return aggregate.zeroTests;
        return true;
      })
      .sort(
        (first, second) =>
          second.overdue - first.overdue || first.client.name.localeCompare(second.client.name),
      );
  }, [clientAggregates, search, amFilter, riskFilter]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Test Slots</h1>
        <p className="text-sm text-muted-foreground">
          10 product test slots per client — replica of the Account Manager Master Tracker sheet.
          {inactiveCount > 0 &&
            ` ${inactiveCount} inactive client${inactiveCount === 1 ? "" : "s"} not counted.`}
        </p>
      </div>

      {(isPending || isError) && (
        <QueryFeedback
          error={isError}
          loadingLabel="Loading test slot overview..."
          errorLabel="Couldn't load the test slot overview. No totals or client slots are being shown."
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

      {!isPending && !isError && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryCard label="Clients" value={String(overview.totalClients)} />
            <SummaryCard
              label="Funnels shipped"
              value={String(overview.funnelsShipped)}
              hint="out of 10 per client"
            />
            <SummaryCard
              label="Fully launched"
              value={String(overview.fullyLaunched)}
              hint="actual launch date reached"
            />
            <SummaryCard label="Stuck in Tech QA" value={String(overview.stuckInQa)} />
            <SummaryCard
              label="Overdue test slots"
              value={String(overview.overdueSlots)}
              hint="one count per unfinished slot"
            />
            <SummaryCard label="Test slots due next 7d" value={String(overview.dueNext7Slots)} />
            <SummaryCard
              label="Clients w/ 0 tests"
              value={String(overview.clientsWithZeroTests)}
              hint="no product in any slot"
            />
          </div>

          <AccountManagerBreakdown rows={accountManagerBreakdown} />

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
              {accountManagers.map((accountManager) => (
                <option key={accountManager.id} value={accountManager.id}>
                  {amDisplayName(accountManager)}
                </option>
              ))}
            </select>
            <select
              value={riskFilter}
              onChange={(event) => setRiskFilter(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">Risk: all</option>
              <option value="overdue">Has overdue</option>
              <option value="due-soon">Due next 7 days</option>
              <option value="zero">0 tests</option>
            </select>
            {(search || amFilter || riskFilter) && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setAmFilter("");
                  setRiskFilter("");
                }}
                className="text-xs text-muted-foreground hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          <ClientTestSlotTable rows={filteredClients} />
        </>
      )}
    </div>
  );
}

function AccountManagerBreakdown({
  rows,
}: {
  rows: Array<{
    amId: string;
    amName: string;
    clients: number;
    shipped: number;
    launched: number;
    stuckInQa: number;
    overdue: number;
    dueSoon: number;
  }>;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        By account manager
      </h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              {[
                "AM",
                "Clients",
                "Shipped",
                "Fully launched",
                "Stuck in QA",
                "Overdue slots",
                "Slots due next 7d",
              ].map((label) => (
                <th key={label} className="py-2 pr-3 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.amId} className="border-b border-border last:border-0">
                <td className="py-2 pr-3 font-medium">{row.amName}</td>
                <MetricCell value={row.clients} />
                <MetricCell value={row.shipped} />
                <MetricCell value={row.launched} />
                <MetricCell value={row.stuckInQa} />
                <MetricCell value={row.overdue} critical={row.overdue > 0} />
                <MetricCell value={row.dueSoon} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ClientTestSlotTable({ rows }: { rows: ClientAggregate[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {[
              "Client",
              "AM",
              "Products",
              "Shipped",
              "Fully launched",
              "Stuck in QA",
              "Overdue slots",
              "Slots due next 7d",
              "Next launch deadline",
              "Last launch",
            ].map((label) => (
              <th key={label} className="px-3 py-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                No clients match these filters.
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr
              key={row.client.id}
              className="border-b border-border last:border-0 hover:bg-muted/40"
            >
              <td className="px-3 py-2">
                <Link
                  to="/clients/$clientId"
                  params={{ clientId: row.client.id }}
                  className="font-medium hover:underline"
                >
                  {row.client.name}
                </Link>
              </td>
              <td className="px-3 py-2 text-muted-foreground">{row.amName}</td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">
                {row.productsFilled}/10
              </td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.shipped}/10</td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.launched}/10</td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.stuckInQa}</td>
              <td
                className={`px-3 py-2 tabular-nums ${row.overdue > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}
              >
                {row.overdue}
              </td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">{row.dueSoon}</td>
              <td
                className={`px-3 py-2 tabular-nums ${row.overdue > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}
              >
                {row.nextLaunchDeadline ? formatDate(row.nextLaunchDeadline) : "—"}
              </td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">
                {row.lastLaunchDate ? formatDate(row.lastLaunchDate) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MetricCell({ value, critical = false }: { value: number; critical?: boolean }) {
  return (
    <td
      className={`py-2 pr-3 tabular-nums ${critical ? "font-medium text-destructive" : "text-muted-foreground"}`}
    >
      {value}
    </td>
  );
}
