import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Chip } from "@/components/app/chip";
import { Input } from "@/components/ui/input";
import { clientStatusFor, useClientStatuses } from "@/features/portfolio/client-statuses";
import { amDisplayName, type AccountManager, type ClientRiskRow } from "@/lib/am";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  PIPELINE_STAGES,
  compareOperationalRows,
  isInactiveAccount,
  isMissingNextAction,
  isMissingReport,
  isStaleAccount,
  isWaitingOnClient,
  needsActionReasons,
  needsOperationalAction,
  nextActionFor,
  operationStageTone,
  operationalStage,
  pipelineStageFor,
  type PipelineStageKey,
} from "@/features/operations/model/account-operation";

type UrgencyFilter =
  "needs-action" | "not-approved" | "waiting-client" | "no-report" | "missing-action" | "stale";

type QueueFilter = UrgencyFilter | `stage:${PipelineStageKey}` | "inactive" | "all";

const URGENCY_CARDS: Array<{
  filter: UrgencyFilter;
  label: string;
  tone?: "critical" | "attention";
  hint: string;
}> = [
  {
    filter: "needs-action",
    label: "Needs action",
    tone: "attention",
    hint: "Any reason below",
  },
  {
    filter: "not-approved",
    label: "Not approved",
    tone: "critical",
    hint: "Asset rejected by the client",
  },
  {
    filter: "waiting-client",
    label: "Waiting on client",
    tone: "attention",
    hint: "Missing from client",
  },
  { filter: "no-report", label: "No report", tone: "attention", hint: "Live, nothing this month" },
  {
    filter: "missing-action",
    label: "Missing next step",
    tone: "attention",
    hint: "Nothing defined",
  },
  { filter: "stale", label: "Stalled 14d+", tone: "attention", hint: "No update" },
];

export function AccountOperationQueue({
  risks,
  accountManagers,
  isManager,
}: {
  risks: ClientRiskRow[];
  accountManagers: AccountManager[];
  isManager: boolean;
}) {
  const [amFilter, setAmFilter] = useState("");
  const [search, setSearch] = useState("");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("needs-action");
  const { data: clientStatuses } = useClientStatuses();

  const amName = useMemo(() => {
    const map = new Map(accountManagers.map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (map.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  // Cards and table read the same scoped list, so the numbers always match the rows.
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
    for (const card of URGENCY_CARDS) map.set(card.filter, count(card.filter));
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
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {isManager ? "Account operations" : "My action queue"}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Use this queue to decide what needs to move today. Click a card to filter the accounts
          below.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {URGENCY_CARDS.map((card) => (
          <QueueFilterCard
            key={card.filter}
            label={card.label}
            hint={card.hint}
            value={counts.get(card.filter) ?? 0}
            active={queueFilter === card.filter}
            tone={card.tone}
            onClick={() => setQueueFilter(card.filter)}
          />
        ))}
      </div>

      <div className="rounded-xl border border-border bg-card p-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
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
            <option value="">CP: all</option>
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
          {URGENCY_CARDS.map((card) => (
            <option key={card.filter} value={card.filter}>
              {card.label}
            </option>
          ))}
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

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className={cn("w-full text-sm", isManager ? "min-w-[1120px]" : "min-w-[980px]")}>
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Stage</th>
              <th className="px-3 py-2 font-medium">Missing from client</th>
              <th className="px-3 py-2 font-medium">Next step</th>
              <th className="px-3 py-2 font-medium">Assets</th>
              <th className="px-3 py-2 font-medium">Last update</th>
              <th className="px-3 py-2 font-medium">Idle for</th>
              {isManager && <th className="px-3 py-2 font-medium">Client Partner</th>}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={isManager ? 8 : 7}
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
                statusName={
                  clientStatusFor(clientStatuses, row.status_id, row.status)?.name ?? row.status
                }
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function matchesQueueFilter(row: ClientRiskRow, filter: QueueFilter) {
  if (filter === "all") return true;
  // Inactive accounts never count toward a queue indicator; they have their own view.
  if (filter === "inactive") return isInactiveAccount(row);
  if (isInactiveAccount(row)) return false;
  if (filter === "needs-action") return needsOperationalAction(row);
  if (filter === "not-approved") return row.assets_not_approved > 0;
  if (filter === "waiting-client") return isWaitingOnClient(row);
  if (filter === "no-report") return isMissingReport(row);
  if (filter === "missing-action") return isMissingNextAction(row);
  if (filter === "stale") return isStaleAccount(row);
  if (filter.startsWith("stage:")) return `stage:${pipelineStageFor(row)}` === filter;
  return true;
}

function QueueFilterCard({
  label,
  hint,
  value,
  active,
  tone,
  onClick,
}: {
  label: string;
  hint?: string | undefined;
  value: number;
  active: boolean;
  tone?: "critical" | "attention" | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40",
        active && "border-primary bg-primary-soft ring-1 ring-primary/15",
        !active && tone === "critical" && "border-destructive/25",
        !active && tone === "attention" && "border-warning/30",
      )}
    >
      <p
        className={cn(
          "text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground",
          tone === "critical" && "text-destructive",
          tone === "attention" && "text-warning",
        )}
      >
        {label}
      </p>
      <p
        className={cn(
          "mt-2 text-2xl font-extrabold leading-none tabular-nums",
          tone === "critical" && "text-destructive",
          tone === "attention" && "text-warning",
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1.5 truncate text-[11px] text-muted-foreground">{hint}</p>}
    </button>
  );
}

function AccountOperationRow({
  row,
  amName,
  showOwner,
  statusName,
}: {
  row: ClientRiskRow;
  amName: string;
  showOwner: boolean;
  statusName: string;
}) {
  const inactive = isInactiveAccount(row);
  const stage = inactive ? statusName : operationalStage(row);
  const nextAction = nextActionFor(row);
  const reasons = needsActionReasons(row);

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
        {reasons.length > 0 && (
          <div className="mt-1.5 flex max-w-[260px] flex-wrap gap-1">
            {reasons.map((reason) => (
              <span
                key={reason.label}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[11px] font-medium",
                  reason.tone === "critical" && "bg-destructive-soft text-destructive",
                  reason.tone === "warning" && "bg-warning-soft text-warning",
                  reason.tone === "neutral" && "bg-muted text-muted-foreground",
                )}
              >
                {reason.label}
              </span>
            ))}
          </div>
        )}
      </td>
      <td className="px-3 py-3">
        <Chip tone={operationStageTone(row)}>{stage}</Chip>
      </td>
      <td className="max-w-[220px] px-3 py-3">
        {row.missing_from_client?.trim() ? (
          <p className="line-clamp-2 text-xs text-warning">{row.missing_from_client}</p>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td className="max-w-[250px] px-3 py-3">
        {nextAction ? (
          <p className="line-clamp-2 font-medium">{nextAction}</p>
        ) : inactive ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="font-medium text-warning">Define next step</span>
        )}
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
