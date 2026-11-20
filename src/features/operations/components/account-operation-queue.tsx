import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Chip } from "@/components/app/chip";
import { Input } from "@/components/ui/input";
import { clientStatusFor, useClientStatuses } from "@/features/portfolio/client-statuses";
import { amDisplayName, formatDate, type AccountManager, type ClientRiskRow } from "@/lib/am";
import { cn } from "@/lib/utils";
import {
  PIPELINE_STAGES,
  compareOperationalRows,
  hasPendingChecklistWork,
  isBlockedAccount,
  isInactiveAccount,
  isMissingNextAction,
  isOverdueAccount,
  isRowActionDueToday,
  isRowActionOverdue,
  isStaleAccount,
  needsActionReasons,
  needsOperationalAction,
  nextActionFor,
  operationStageFor,
  operationStageTone,
  pipelineStageFor,
  type PipelineStageKey,
} from "@/features/operations/model/account-operation";

type UrgencyFilter =
  "needs-action" | "overdue" | "due-today" | "blocked" | "missing-action" | "stale";

type QueueFilter =
  | UrgencyFilter
  | "waiting-client"
  | "waiting-internal"
  | "waiting-external"
  | `stage:${PipelineStageKey}`
  | "inactive"
  | "all";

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
    hint: "Everything pending with us",
  },
  { filter: "overdue", label: "Overdue", tone: "critical", hint: "Action, slot or commitment" },
  { filter: "due-today", label: "Due today", tone: "attention", hint: "Next action due today" },
  { filter: "blocked", label: "Blocked / QA", tone: "attention", hint: "Blocker or stuck in QA" },
  {
    filter: "missing-action",
    label: "Missing next action",
    tone: "attention",
    hint: "Nothing defined",
  },
  { filter: "stale", label: "Stalled 14d+", tone: "attention", hint: "No movement" },
];

const WAITING_FILTERS: Array<{ filter: QueueFilter; label: string }> = [
  { filter: "waiting-client", label: "Client" },
  { filter: "waiting-internal", label: "Internal" },
  { filter: "waiting-external", label: "External" },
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
    for (const waiting of WAITING_FILTERS) map.set(waiting.filter, count(waiting.filter));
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
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 xl:grid-cols-9">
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
            <option value="">AM: all</option>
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
          {WAITING_FILTERS.map((waiting) => (
            <option key={waiting.filter} value={waiting.filter}>
              Waiting on {waiting.label.toLowerCase()}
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
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <span>Waiting on:</span>
          {WAITING_FILTERS.map((waiting) => (
            <button
              key={waiting.filter}
              type="button"
              aria-pressed={queueFilter === waiting.filter}
              onClick={() => setQueueFilter(waiting.filter)}
              className={cn(
                "rounded-full border px-2 py-0.5 tabular-nums hover:border-primary/40",
                queueFilter === waiting.filter
                  ? "border-primary bg-primary-soft text-foreground"
                  : "border-border",
              )}
            >
              {waiting.label} {counts.get(waiting.filter) ?? 0}
            </button>
          ))}
        </div>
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
              <th className="px-3 py-2 font-medium">Current stage</th>
              <th className="px-3 py-2 font-medium">Blocker</th>
              <th className="px-3 py-2 font-medium">Next action</th>
              <th className="px-3 py-2 font-medium">Waiting on</th>
              <th className="px-3 py-2 font-medium">Due date</th>
              <th className="px-3 py-2 font-medium">Stuck for</th>
              {isManager && <th className="px-3 py-2 font-medium">Owner</th>}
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
  if (filter === "overdue") return isOverdueAccount(row);
  if (filter === "due-today") return isRowActionDueToday(row);
  if (filter === "blocked") return isBlockedAccount(row);
  if (filter === "missing-action") return isMissingNextAction(row);
  if (filter === "stale") return isStaleAccount(row);
  if (filter === "waiting-client") return row.waiting_on === "Client";
  if (filter === "waiting-internal")
    return ["Account Manager", "Tech", "Media Buyer"].includes(row.waiting_on ?? "");
  if (filter === "waiting-external") return row.waiting_on === "External";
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
  const stage = operationStageFor(row, statusName);
  const nextAction = nextActionFor(row);
  const hasManualOverride = Boolean(row.next_action?.trim());
  const overdue = isRowActionOverdue(row);
  const reasons = needsActionReasons(row);
  const hasBlocker = Boolean(row.blocker_notes?.trim());
  const terminalInactive = isInactiveAccount(row);
  const terminal = (row.status === "Live" && !hasPendingChecklistWork(row)) || terminalInactive;
  const dueToday = isRowActionDueToday(row);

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
        <Chip tone={operationStageTone(stage, row.status)}>{stage}</Chip>
        {!terminal && row.current_checklist_item && (
          <p className="mt-1.5 max-w-[230px] line-clamp-2 text-xs text-muted-foreground">
            {row.current_checklist_item}
          </p>
        )}
      </td>
      <td className="max-w-[220px] px-3 py-3">
        {hasBlocker ? (
          <p className="line-clamp-2 text-xs text-warning">{row.blocker_notes}</p>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td className="max-w-[250px] px-3 py-3">
        {nextAction ? (
          <>
            <p className="line-clamp-2 font-medium">{nextAction}</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {hasManualOverride ? "Manual override" : "From checklist"}
            </p>
          </>
        ) : terminal ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="font-medium text-warning">Define next action</span>
        )}
      </td>
      <td className="px-3 py-3 text-xs">
        {row.waiting_on ? <Chip tone="bg-muted text-muted-foreground">{row.waiting_on}</Chip> : "—"}
      </td>
      <td className="px-3 py-3 text-xs">
        {/* Overdue / due today already show as reasons under the client name. */}
        <span
          className={cn(
            overdue && "font-semibold text-destructive",
            dueToday && "font-semibold text-warning",
          )}
        >
          {row.action_due_date ? formatDate(row.action_due_date) : "—"}
        </span>
        {!terminalInactive && row.next_launch_deadline && (
          <p
            className={cn(
              "mt-1",
              isPastDay(row.next_launch_deadline)
                ? "font-medium text-destructive"
                : "text-muted-foreground",
            )}
          >
            Launch {formatDate(row.next_launch_deadline)}
          </p>
        )}
      </td>
      <td className="px-3 py-3 text-xs tabular-nums text-muted-foreground">
        {terminal ? "—" : `${row.days_since_movement}d`}
      </td>
      {showOwner && <td className="px-3 py-3 text-xs text-muted-foreground">{amName}</td>}
    </tr>
  );
}

function isPastDay(date: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${date}T00:00:00`).getTime() < today.getTime();
}
