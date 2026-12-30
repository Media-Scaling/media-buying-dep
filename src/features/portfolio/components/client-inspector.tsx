import { Link } from "@tanstack/react-router";
import { ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InitialsAvatar } from "@/components/app/grouped-list";
import { MetricRow } from "@/components/app/metric-delta";
import { compareLabel, type PeriodState } from "@/components/app/use-period-state";
import { ClientSourceLabel } from "@/components/app/source-label";
import { StageBar } from "@/components/app/progress-bars";
import { AssetStatusMenu } from "@/features/operations/components/asset-status-menu";
import { useClientRequirements, useUpdateRequirement } from "@/features/operations";
import {
  NO_REQUIREMENTS_TEXT,
  isRequirementStage,
  linkHref,
} from "@/features/operations/model/requirements";
import { hasPeriodData } from "@/features/media-buying/performance-model";
import { usePerformanceByClient } from "@/features/media-buying/queries";
import { formatRangeLabel } from "@/features/media-buying/period-display";
import { PERIOD_OPTIONS } from "@/features/media-buying/period-search";
import { DELIVERY_STAGE_COUNT, cpDisplayName } from "@/lib/am";
import { cn } from "@/lib/utils";
import type { ClientOverviewRow } from "../client-overview";

const INSPECTOR_METRICS = ["spend", "leads", "cpl", "booked_calls", "sales", "roas"] as const;

function updatedLabel(days: number) {
  if (days <= 0) return "Updated today";
  if (days === 1) return "Updated yesterday";
  return `Updated ${days} days ago`;
}

/**
 * Details of the selected client on the Clients list: stage, period metrics
 * with changes, the current stage's requirements and actions. Rendered in the
 * right column on desktop and inside a Sheet on phones (the caller decides).
 */
export function ClientInspector({
  row,
  period,
  canWrite,
  onClose,
  titleId,
}: {
  row: ClientOverviewRow;
  period: PeriodState;
  canWrite: boolean;
  /** Shows the close button (the Sheet has its own). */
  onClose?: (() => void) | undefined;
  titleId?: string | undefined;
}) {
  const title = row.business || row.name;
  const stage = row.stage_number;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <InitialsAvatar name={title} size={44} />
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] leading-snug font-semibold tracking-[-0.01em]">
              {title}
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {row.business ? `${row.name} · ` : ""}
              {cpDisplayName(row.client_partner)}
              {row.niche_name ? ` · ${row.niche_name}` : ""}
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="grid size-7 shrink-0 place-items-center rounded-full bg-fill text-muted-foreground transition-colors hover:bg-fill-strong hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2.5} />
          </button>
        )}
      </div>

      <div>
        <div className="flex flex-wrap justify-between gap-x-3 text-xs">
          <span className="font-semibold">
            {stage ? `Stage ${stage} of ${DELIVERY_STAGE_COUNT} · ${row.phase}` : "Paused"}
          </span>
          <span className="text-muted-foreground">{updatedLabel(row.days_since_update)}</span>
        </div>
        <StageBar
          phase={row.pipeline_column ?? row.phase}
          stage={row.is_paused ? null : stage}
          showLabel={false}
          className="mt-2"
        />
      </div>

      <InspectorMetrics clientId={row.client_id} period={period} canWrite={canWrite} />
      <InspectorRequirements row={row} canWrite={canWrite} />

      <div className="flex flex-wrap gap-2.5">
        <Button asChild className="flex-1">
          <Link to="/clients/$clientId" params={{ clientId: row.client_id }}>
            Open client
          </Link>
        </Button>
        {canWrite && (
          <Button asChild variant="secondary" className="flex-1">
            <Link
              to="/clients/$clientId"
              params={{ clientId: row.client_id }}
              search={{ section: "results", addReport: 1 }}
            >
              Add report
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}

function InspectorMetrics({
  clientId,
  period,
  canWrite,
}: {
  clientId: string;
  period: PeriodState;
  canWrite: boolean;
}) {
  const query = usePerformanceByClient({
    range: period.range,
    compare: period.compare,
    clientIds: [clientId],
    activeOnly: false,
  });
  const performance = query.data?.find((item) => item.client_id === clientId) ?? null;
  const current = performance?.current ?? null;
  const previous = performance?.previous ?? null;
  const periodName =
    PERIOD_OPTIONS.find((option) => option.value === period.period)?.label ?? "Period";
  const heading = `${periodName === "Month" ? "Month to date" : periodName} · ${
    period.compare
      ? `vs ${compareLabel(period)}`
      : formatRangeLabel(period.range, period.currentYear)
  }`;

  return (
    <section aria-label="Period metrics">
      <p className="mb-2 text-[13px] font-semibold text-muted-foreground">{heading}</p>
      {query.isPending ? (
        <div className="h-[200px] animate-pulse rounded-lg bg-sunk dark:bg-fill" />
      ) : query.isError ? (
        <div role="alert" className="rounded-lg bg-destructive-soft px-3.5 py-3 text-[13px]">
          <p className="font-medium text-destructive">Couldn't load this client's metrics.</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-1 text-xs font-semibold text-destructive underline"
          >
            Try again
          </button>
        </div>
      ) : !current || !hasPeriodData(current) ? (
        <div className="rounded-lg bg-sunk px-3.5 py-3 text-[13px] text-muted-foreground dark:bg-fill">
          No reports in {formatRangeLabel(period.range, period.currentYear)}.
          {canWrite && " Use Add report below."}
        </div>
      ) : (
        <>
          <ul
            className={cn(
              "overflow-hidden rounded-lg bg-sunk dark:bg-fill [&>li+li]:border-t [&>li+li]:border-separator",
              query.isFetching && "opacity-70",
            )}
          >
            {INSPECTOR_METRICS.map((metric) => (
              <MetricRow
                key={metric}
                metric={metric}
                current={current[metric]}
                previous={period.compare ? (previous ? previous[metric] : null) : undefined}
                className="min-h-10 px-3 text-[13px]"
              />
            ))}
          </ul>
          {!query.isPlaceholderData && (
            <ClientSourceLabel
              clientId={clientId}
              range={period.range}
              coveredDays={current.covered_days}
              reportCount={current.report_count}
              className="mt-2"
            />
          )}
          {current.isPartial && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Partial: {current.covered_days} of {current.days} days reported.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** Checklist of the current stage: status menu (writers) or pill (viewers) and the link. */
function InspectorRequirements({ row, canWrite }: { row: ClientOverviewRow; canWrite: boolean }) {
  const query = useClientRequirements(row.client_id);
  const update = useUpdateRequirement();
  const stage = isRequirementStage(row.phase) ? row.phase : null;
  // Only the requirements that apply to the client's close model (0027).
  const items = (query.data ?? []).filter(
    (item) => item.applies && item.stage_requirements.stage === stage,
  );
  const done = row.stage_requirements_done ?? 0;
  const total = row.stage_requirements_total ?? 0;

  return (
    <section aria-label={stage ? `${stage} requirements` : "Requirements"}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] font-semibold text-muted-foreground">
          {stage ? `${stage} requirements` : "Requirements"}
        </p>
        {total > 0 && (
          <span
            className={cn(
              "text-xs tabular-nums",
              done >= total ? "font-semibold text-success" : "text-muted-foreground",
            )}
          >
            {done} of {total} approved
          </span>
        )}
      </div>
      {!stage ? (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Paused clients don't move automatically. Open the client to see every stage.
        </p>
      ) : query.isPending ? (
        <div className="mt-2 h-24 animate-pulse rounded-lg bg-sunk dark:bg-fill" />
      ) : query.isError ? (
        <div role="alert" className="mt-2 text-xs text-destructive">
          Couldn't load the requirements.{" "}
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="font-semibold underline"
          >
            Try again
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="mt-1.5 text-xs text-muted-foreground">{NO_REQUIREMENTS_TEXT}</p>
      ) : (
        <ul className="mt-1.5">
          {items.map((item) => {
            const name = item.stage_requirements.name;
            const href = item.link ? linkHref(item.link) : null;
            return (
              <li key={item.id} className="flex items-center gap-2 py-1 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{name}</span>
                {href && (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label={`Open ${name} link`}
                    title="Open link"
                    className="shrink-0 rounded-md p-1 text-primary hover:bg-primary-soft"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <AssetStatusMenu
                  status={item.status}
                  label={name}
                  readOnly={!canWrite}
                  onChange={(status) => update(item.id, { status })}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
