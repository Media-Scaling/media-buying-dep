import { useMemo, useState } from "react";
import { Chip } from "@/components/app/chip";
import { SortableTh } from "@/components/app/sortable-th";
import { SummaryCard } from "@/components/app/summary-card";
import {
  ROAS_TARGET,
  amDisplayName,
  blendedRoas,
  fmtMoney,
  fmtRoas,
  pct,
  type AccountManager,
  type AmOperationRow,
} from "@/lib/am";

type SortKey = "am" | "clients" | "shipped" | "launched" | "overdue" | "spend" | "roas";

export function TeamOperationOverview({
  rows,
  accountManagers,
}: {
  rows: AmOperationRow[];
  accountManagers: AccountManager[];
}) {
  const [sortKey, setSortKey] = useState<SortKey>("overdue");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const amName = useMemo(() => {
    const map = new Map(accountManagers.map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (map.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  const totals = useMemo(() => {
    const sum = (pick: (row: AmOperationRow) => number) =>
      rows.reduce((total, row) => total + (pick(row) || 0), 0);
    const spend = sum((row) => Number(row.spend));
    const revenue = sum((row) => Number(row.revenue_est));
    return {
      clients: sum((row) => row.clients),
      ams: rows.filter((row) => row.am_id).length,
      testsRunning: sum((row) => row.tests_running),
      shipped: sum((row) => row.funnels_shipped),
      launched: sum((row) => row.fully_launched),
      overdueSlots: sum((row) => row.overdue_slots),
      overdueCommitments: sum((row) => row.overdue_commitments),
      stale: sum((row) => row.clients_stale),
      belowRoas: sum((row) => row.clients_below_roas),
      unassigned: rows.find((row) => !row.am_id)?.clients ?? 0,
      spend,
      blended: blendedRoas(revenue, spend),
    };
  }, [rows]);

  const sortedRows = useMemo(() => {
    const direction = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortKey === "am") return direction * amName(a.am_id).localeCompare(amName(b.am_id));
      if (sortKey === "clients") return direction * (a.clients - b.clients);
      if (sortKey === "shipped") return direction * (a.funnels_shipped - b.funnels_shipped);
      if (sortKey === "launched") return direction * (a.fully_launched - b.fully_launched);
      if (sortKey === "overdue")
        return (
          direction *
          (a.overdue_slots + a.overdue_commitments - b.overdue_slots - b.overdue_commitments)
        );
      if (sortKey === "spend") return direction * (Number(a.spend) - Number(b.spend));
      const aRoas = blendedRoas(Number(a.revenue_est), Number(a.spend)) ?? -1;
      const bRoas = blendedRoas(Number(b.revenue_est), Number(b.spend)) ?? -1;
      return direction * (aRoas - bRoas);
    });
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
          label="Clients"
          value={String(totals.clients)}
          hint={
            totals.unassigned
              ? `${totals.unassigned} with no AM · ${totals.ams} AMs`
              : `across ${totals.ams} AMs`
          }
        />
        <SummaryCard
          label="Tests running"
          value={String(totals.testsRunning)}
          hint={`${totals.shipped} shipped · ${totals.launched} fully launched`}
        />
        <SummaryCard
          label="Overdue"
          value={String(totals.overdueSlots + totals.overdueCommitments)}
          hint={`${totals.overdueSlots} slots · ${totals.overdueCommitments} commitments`}
        />
        <SummaryCard
          label="Stalled clients"
          value={String(totals.stale)}
          hint="onboarding, 14+ days without movement"
        />
        <SummaryCard label="Spend" value={fmtMoney(totals.spend)} hint="month to date" />
        <SummaryCard
          label="Blended ROAS"
          value={totals.blended === null ? "—" : fmtRoas(totals.blended)}
          hint={`${totals.belowRoas} clients below ${ROAS_TARGET}x`}
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <SortableTh
                label="AM"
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
              <th className="px-3 py-2 font-medium">Checklist</th>
              <th className="px-3 py-2 font-medium">Tests</th>
              <SortableTh
                label="Shipped"
                sortKey="shipped"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Launched"
                sortKey="launched"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Stuck</th>
              <SortableTh
                label="Overdue"
                sortKey="overdue"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Spend"
                sortKey="spend"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="ROAS"
                sortKey="roas"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
            </tr>
          </thead>
          <tbody>
            {!sortedRows.length && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                  No clients registered yet.
                </td>
              </tr>
            )}
            {sortedRows.map((row) => {
              const roas = blendedRoas(Number(row.revenue_est), Number(row.spend));
              const overdue = row.overdue_slots + row.overdue_commitments;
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
                    {pct(row.checklist_done, row.checklist_total)}%
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {row.tests_running}
                    {row.clients_zero_tests > 0 && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        ({row.clients_zero_tests} w/ 0)
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {row.funnels_shipped}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {row.fully_launched}
                  </td>
                  <td
                    className={`px-3 py-2 tabular-nums ${row.stuck_in_qa > 0 ? "text-warning" : "text-muted-foreground"}`}
                  >
                    {row.stuck_in_qa}
                  </td>
                  <td
                    className={`px-3 py-2 tabular-nums ${overdue > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}
                  >
                    {overdue}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-xs text-muted-foreground">
                    {fmtMoney(Number(row.spend))}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {roas === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <Chip
                        tone={
                          roas >= ROAS_TARGET
                            ? "bg-success/12 text-success border-success/30"
                            : "bg-destructive/10 text-destructive border-destructive/30"
                        }
                      >
                        {fmtRoas(roas)}
                      </Chip>
                    )}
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
    { label: "Live", count: row.clients_live, className: "bg-success" },
    { label: "Onboarding", count: row.clients_onboarding, className: "bg-warning" },
    { label: "Start", count: row.clients_start, className: "bg-primary" },
    // Inactive accounts are not part of the workload; row.clients counts active only.
  ].filter((segment) => segment.count > 0);

  if (!row.clients) return <span className="text-xs text-muted-foreground">—</span>;

  return (
    <div className="flex min-w-[120px] items-center gap-2">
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
      {row.clients_critical > 0 && (
        <span className="text-[11px] font-medium text-destructive">
          {row.clients_critical} crit
        </span>
      )}
    </div>
  );
}
