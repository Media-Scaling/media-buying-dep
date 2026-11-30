import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Chip } from "@/components/app/chip";
import { Input } from "@/components/ui/input";
import { amDisplayName, type AccountManager } from "@/lib/am";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  PIPELINE_STAGES,
  compareOperationalRows,
  isInactiveAccount,
  operationStageTone,
  operationalStage,
  pipelineStageFor,
  type PipelineStageKey,
} from "@/features/operations/model/account-operation";

type QueueFilter = "active" | `stage:${PipelineStageKey}` | "inactive" | "all";

export function AccountOperationQueue({
  risks,
  accountManagers,
  isManager,
}: {
  risks: ClientOverviewRow[];
  accountManagers: AccountManager[];
  isManager: boolean;
}) {
  const [amFilter, setAmFilter] = useState("");
  const [search, setSearch] = useState("");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("active");

  const amName = useMemo(() => {
    const map = new Map(accountManagers.map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (map.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  // Stage cards and table read the same scoped list, so the numbers always match the rows.
  const scoped = useMemo(() => {
    const term = search.trim().toLowerCase();
    return risks
      .filter((row) => !isManager || !amFilter || (row.assigned_am_id ?? "") === amFilter)
      .filter((row) => !term || row.name.toLowerCase().includes(term));
  }, [amFilter, isManager, risks, search]);

  const counts = useMemo(() => {
    const count = (filter: QueueFilter) =>
      scoped.filter((row) => matchesQueueFilter(row, filter)).length;
    const map = new Map<QueueFilter, number>();
    for (const stage of PIPELINE_STAGES) map.set(`stage:${stage.key}`, count(`stage:${stage.key}`));
    map.set("inactive", count("inactive"));
    return map;
  }, [scoped]);
  const activeCount = scoped.length - (counts.get("inactive") ?? 0);

  const rows = useMemo(
    () => scoped.filter((row) => matchesQueueFilter(row, queueFilter)).sort(compareOperationalRows),
    [queueFilter, scoped],
  );

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground">
          {isManager ? "Account operations" : "My action queue"}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Every account and the stage it is in. Click a stage to filter the accounts below.
        </p>
      </div>

      <div className="rounded-xl bg-card shadow-card p-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-xs font-semibold text-muted-foreground">
            Pipeline · where each account is
          </p>
          <p className="text-[11px] tabular-nums text-muted-foreground">
            {activeCount} active account{activeCount === 1 ? "" : "s"}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 xl:grid-cols-7">
          {PIPELINE_STAGES.map((stage) => {
            const filter = `stage:${stage.key}` as const;
            const value = counts.get(filter) ?? 0;
            const active = queueFilter === filter;
            return (
              <button
                key={stage.key}
                type="button"
                aria-pressed={active}
                onClick={() => setQueueFilter(filter)}
                className={cn(
                  "rounded-lg border px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-accent/40",
                  active ? "border-primary bg-primary-soft" : "border-border",
                  value === 0 && !active && "opacity-60",
                )}
              >
                <p className="truncate text-[11px] text-muted-foreground">{stage.label}</p>
                <p className="mt-0.5 text-lg font-bold leading-none tabular-nums">{value}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search client"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-9 w-52"
        />
        {isManager && (
          <select
            value={amFilter}
            onChange={(event) => setAmFilter(event.target.value)}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">Owner: all</option>
            {accountManagers.map((accountManager) => (
              <option key={accountManager.id} value={accountManager.id}>
                {amDisplayName(accountManager)}
              </option>
            ))}
          </select>
        )}
        <select
          value={queueFilter}
          onChange={(event) => setQueueFilter(event.target.value as QueueFilter)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="active">Active accounts</option>
          {PIPELINE_STAGES.map((stage) => (
            <option key={stage.key} value={`stage:${stage.key}`}>
              Stage: {stage.label}
            </option>
          ))}
          <option value="inactive">Inactive (not counted)</option>
          <option value="all">All accounts</option>
        </select>
        <span className="text-xs text-muted-foreground">
          {rows.length} account{rows.length === 1 ? "" : "s"}
          {(counts.get("inactive") ?? 0) > 0 && ` · ${counts.get("inactive")} inactive not counted`}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl bg-card shadow-card">
        <table className={cn("w-full text-sm", isManager ? "min-w-[760px]" : "min-w-[640px]")}>
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Stage</th>
              <th className="px-3 py-2 font-medium">Assets</th>
              <th className="px-3 py-2 font-medium">Last update</th>
              <th className="px-3 py-2 font-medium">Idle for</th>
              {isManager && <th className="px-3 py-2 font-medium">Owner</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={isManager ? 6 : 5}
                  className="px-3 py-8 text-center text-muted-foreground"
                >
                  No accounts match this view.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <AccountOperationRow
                key={row.client_id}
                row={row}
                amName={amName(row.assigned_am_id)}
                showOwner={isManager}
                statusName={row.status_name}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function matchesQueueFilter(row: ClientOverviewRow, filter: QueueFilter) {
  if (filter === "all") return true;
  // Inactive accounts never count toward a queue indicator; they have their own view.
  if (filter === "inactive") return isInactiveAccount(row);
  if (isInactiveAccount(row)) return false;
  if (filter === "active") return true;
  if (filter.startsWith("stage:")) return `stage:${pipelineStageFor(row)}` === filter;
  return true;
}

function AccountOperationRow({
  row,
  amName,
  showOwner,
  statusName,
}: {
  row: ClientOverviewRow;
  amName: string;
  showOwner: boolean;
  statusName: string;
}) {
  const inactive = isInactiveAccount(row);
  const stage = inactive ? statusName : operationalStage(row);

  return (
    <tr className="border-b border-border align-top last:border-0 hover:bg-muted/35">
      <td className="px-3 py-3">
        <Link
          to="/clients/$clientId"
          params={{ clientId: row.client_id }}
          className="font-medium hover:underline"
        >
          {row.name}
        </Link>
        {row.business && <p className="text-[11px] text-muted-foreground">{row.business}</p>}
      </td>
      <td className="px-3 py-3">
        <Chip tone={operationStageTone(row)}>{stage}</Chip>
      </td>
      <td className="px-3 py-3 text-xs tabular-nums">
        {row.assets_done}/{row.assets_total} approved
        {row.assets_sent > 0 && (
          <p className="mt-1 text-muted-foreground">{row.assets_sent} awaiting approval</p>
        )}
      </td>
      <td className="px-3 py-3 text-xs text-muted-foreground">{formatDateTime(row.last_update)}</td>
      <td className="px-3 py-3 text-xs tabular-nums text-muted-foreground">
        {inactive ? "—" : `${row.days_since_update}d`}
      </td>
      {showOwner && <td className="px-3 py-3 text-xs text-muted-foreground">{amName}</td>}
    </tr>
  );
}
