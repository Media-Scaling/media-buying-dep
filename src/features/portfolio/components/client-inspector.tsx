import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/app/chip";
import { InitialsAvatar } from "@/components/app/grouped-list";
import { MetricRow } from "@/components/app/metric-delta";
import { compareLabel, type PeriodState } from "@/components/app/use-period-state";
import { StageBar } from "@/components/app/progress-bars";
import { toneClass } from "@/components/app/status-tone";
import { useClientSetupChecks } from "@/features/operations";
import {
  SETUP_STEPS,
  setupStatusFill,
  setupStepLabel,
  type SetupStatus,
} from "@/features/operations/model/setup";
import { usePerformanceByClient } from "@/features/media-buying/queries";
import { formatRangeLabel } from "@/features/media-buying/period-display";
import { PERIOD_OPTIONS } from "@/features/media-buying/period-search";
import { DELIVERY_STAGE_COUNT, cpDisplayName } from "@/lib/am";
import { cn } from "@/lib/utils";
import { attentionReasons, type ClientOverviewRow } from "../client-overview";

const INSPECTOR_METRICS = ["spend", "leads", "cpl", "booked_calls", "sales", "roas"] as const;

function updatedLabel(days: number) {
  if (days <= 0) return "Updated today";
  if (days === 1) return "Updated yesterday";
  return `Updated ${days} days ago`;
}

/**
 * Details of the selected client on the Clients list: stage, attention,
 * period metrics with changes, assets, next step and actions. Rendered in the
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
  const reasons = attentionReasons(row);
  const stage = row.stage_number;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <InitialsAvatar name={title} size={44} />
          <div className="min-w-0">
            <h2 id={titleId} className="text-[17px] leading-snug font-bold tracking-[-0.01em]">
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

      {reasons.length > 0 && (
        <ul aria-label="Needs attention" className="flex flex-wrap gap-1.5">
          {reasons.map((reason) => (
            <li key={reason.key} className="max-w-full">
              <Chip tone={toneClass.amber}>{reason.label}</Chip>
            </li>
          ))}
        </ul>
      )}

      <InspectorMetrics clientId={row.client_id} period={period} canWrite={canWrite} />
      <InspectorAssets
        clientId={row.client_id}
        approved={row.assets_done}
        total={row.assets_total}
      />

      {row.next_step?.trim() && (
        <section aria-label="Next step" className="rounded-xl bg-sunk px-3.5 py-3 dark:bg-fill">
          <p className="text-xs font-semibold text-muted-foreground">Next step</p>
          <p className="mt-1 text-[13px]">{row.next_step}</p>
        </section>
      )}

      <div className="flex gap-2.5">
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
              search={{ section: "performance", addReport: 1 }}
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
        <div className="h-[200px] animate-pulse rounded-xl bg-sunk dark:bg-fill" />
      ) : query.isError ? (
        <div role="alert" className="rounded-xl bg-destructive-soft px-3.5 py-3 text-[13px]">
          <p className="font-medium text-destructive">Couldn't load this client's metrics.</p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-1 text-xs font-semibold text-destructive underline"
          >
            Try again
          </button>
        </div>
      ) : !current || current.report_count === 0 ? (
        <div className="rounded-xl bg-sunk px-3.5 py-3 text-[13px] text-muted-foreground dark:bg-fill">
          No reports in {formatRangeLabel(period.range, period.currentYear)}.
          {canWrite && " Use Add report below."}
        </div>
      ) : (
        <>
          <ul
            className={cn(
              "overflow-hidden rounded-xl bg-sunk dark:bg-fill [&>li+li]:border-t [&>li+li]:border-separator",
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

function InspectorAssets({
  clientId,
  approved,
  total,
}: {
  clientId: string;
  approved: number;
  total: number;
}) {
  const query = useClientSetupChecks(clientId);
  const byStep = new Map((query.data ?? []).map((check) => [check.asset, check.status]));

  return (
    <section aria-label="Assets">
      <div className="flex items-baseline justify-between">
        <p className="text-[13px] font-semibold text-muted-foreground">Assets</p>
        <span className="text-xs text-muted-foreground">
          {approved} of {total || 9} approved
        </span>
      </div>
      {query.isPending ? (
        <div className="mt-2 h-24 animate-pulse rounded-lg bg-sunk dark:bg-fill" />
      ) : query.isError ? (
        <p className="mt-2 text-xs text-destructive">Couldn't load the assets.</p>
      ) : (
        <ul className="mt-1.5">
          {SETUP_STEPS.map((step) => {
            const status: SetupStatus = byStep.get(step) ?? "Not started";
            return (
              <li key={step} className="flex items-center gap-2.5 py-[5px] text-[13px]">
                <span
                  aria-hidden="true"
                  className={cn("size-2 shrink-0 rounded-full", setupStatusFill[status])}
                />
                <span className="min-w-0 flex-1 truncate">{setupStepLabel[step]}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{status}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
