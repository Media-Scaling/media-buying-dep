import { useMemo, useState } from "react";
import { SortableTh } from "@/components/app/sortable-th";
import { SummaryCard } from "@/components/app/summary-card";
import { amDisplayName, fmtMoney, pct, type AccountManager, type AmOperationRow } from "@/lib/am";

type SortKey = "am" | "clients" | "assets" | "attention" | "spend" | "leads" | "booked";

function attentionCount(row: AmOperationRow) {
  return (
    row.assets_not_approved + row.clients_missing_info + row.clients_stale + row.clients_no_report
  );
}

/** One row per Client Partner (view am_operation_overview, manager-only). */
export function TeamOperationOverview({
  rows,
  accountManagers,
}: {
  rows: AmOperationRow[];
  accountManagers: AccountManager[];
}) {
  const [sortKey, setSortKey] = useState<SortKey>("attention");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const amName = useMemo(() => {
    const map = new Map(accountManagers.map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (map.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  const totals = useMemo(() => {
    const sum = (pick: (row: AmOperationRow) => number) =>
      rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0);
    const spend = sum((row) => row.spend);
    const leads = sum((row) => row.leads);
    return {
      clients: sum((row) => row.clients - row.clients_paused - row.clients_churn),
      cps: rows.filter((row) => row.am_id).length,
      live: sum((row) => row.clients_live),
      building: sum((row) => row.clients_building),
      assetsDone: sum((row) => row.assets_done),
      assetsTotal: sum((row) => row.assets_total),
      awaiting: sum((row) => row.assets_awaiting_approval),
      notApproved: sum((row) => row.assets_not_approved),
      missingInfo: sum((row) => row.clients_missing_info),
      stale: sum((row) => row.clients_stale),
      unassigned: rows.find((row) => !row.am_id)?.clients ?? 0,
      spend,
      leads,
      booked: sum((row) => row.booked_calls),
      cpl: leads > 0 ? spend / leads : null,
    };
  }, [rows]);

  const sortedRows = useMemo(() => {
    const direction = sortDir === "asc" ? 1 : -1;
    const value = (row: AmOperationRow) => {
      switch (sortKey) {
        case "clients":
          return row.clients;
        case "assets":
          return pct(row.assets_done, row.assets_total);
        case "attention":
          return attentionCount(row);
        case "spend":
          return Number(row.spend);
        case "leads":
          return Number(row.leads);
        case "booked":
          return Number(row.booked_calls);
        default:
          return 0;
      }
    };
    return [...rows].sort((a, b) =>
      sortKey === "am"
        ? direction * amName(a.am_id).localeCompare(amName(b.am_id))
        : direction * (value(a) - value(b)),
    );
  }, [amName, rows, sortDir, sortKey]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((direction) => (direction === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "am" ? "asc" : "desc");
    }
  }

  return (
    <>
      <div className="pt-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Team overview
        </h2>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <SummaryCard
          label="Active clients"
          value={String(totals.clients)}
          hint={
            totals.unassigned
              ? `${totals.unassigned} with no CP · ${totals.cps} CPs`
              : `across ${totals.cps} CPs`
          }
        />
        <SummaryCard
          label="Live"
          value={String(totals.live)}
          hint={`${totals.building} still building (stages 1-4)`}
        />
        <SummaryCard
          label="Assets approved"
          value={`${pct(totals.assetsDone, totals.assetsTotal)}%`}
          hint={`${totals.awaiting} awaiting · ${totals.notApproved} not approved`}
          tone={totals.notApproved > 0 ? "attention" : undefined}
        />
        <SummaryCard
          label="Waiting on clients"
          value={String(totals.missingInfo)}
          hint={`${totals.stale} stalled 14+ days`}
        />
        <SummaryCard label="Spend" value={fmtMoney(totals.spend)} hint="month to date" />
        <SummaryCard
          label="Blended CPL"
          value={totals.cpl === null ? "—" : fmtMoney(totals.cpl)}
          hint={`${totals.leads} leads · ${totals.booked} booked calls`}
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <SortableTh
                label="CP"
                sortKey="am"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Clients"
                sortKey="clients"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Workload</th>
              <SortableTh
                label="Assets"
                sortKey="assets"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Attention"
                sortKey="attention"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Ad tests live</th>
              <SortableTh
                label="Spend"
                sortKey="spend"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Leads"
                sortKey="leads"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Booked"
                sortKey="booked"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
            </tr>
          </thead>
          <tbody>
            {!sortedRows.length && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-muted-foreground">
                  No clients registered yet.
                </td>
              </tr>
            )}
            {sortedRows.map((row) => {
              const attention = attentionCount(row);
              return (
                <tr
                  key={row.am_id ?? "unassigned"}
                  className="border-b border-border last:border-0 hover:bg-muted/40"
                >
                  <td className="px-3 py-2 font-medium">
                    {row.am_id ? (
                      amName(row.am_id)
                    ) : (
                      <span className="text-muted-foreground">Unassigned</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{row.clients}</td>
                  <td className="px-3 py-2">
                    <WorkloadBar row={row} />
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {row.assets_done}/{row.assets_total}
                  </td>
                  <td
                    className={`px-3 py-2 tabular-nums ${attention > 0 ? "font-medium text-warning" : "text-muted-foreground"}`}
                  >
                    {attention}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {row.ad_tests_live}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {fmtMoney(Number(row.spend))}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {Number(row.leads)}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {Number(row.booked_calls)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function WorkloadBar({ row }: { row: AmOperationRow }) {
  const segments = [
    { label: "Live (stages 5-7)", count: row.clients_live, className: "bg-success" },
    { label: "Building (stages 1-4)", count: row.clients_building, className: "bg-primary" },
    {
      label: "Paused / churn",
      count: row.clients_paused + row.clients_churn,
      className: "bg-muted-foreground/40",
    },
  ].filter((segment) => segment.count > 0);

  if (!row.clients) return <span className="text-xs text-muted-foreground">—</span>;

  return (
    <div className="flex h-1.5 w-24 overflow-hidden rounded bg-muted">
      {segments.map((segment) => (
        <div
          key={segment.label}
          className={segment.className}
          style={{ width: `${(segment.count / row.clients) * 100}%` }}
          title={`${segment.label}: ${segment.count}`}
        />
      ))}
    </div>
  );
}
