import { Link } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader, SectionTitle } from "@/components/app/page-band";
import { PeriodControls } from "@/components/app/period-controls";
import { usePeriodState, type PeriodState } from "@/components/app/use-period-state";
import { Sparkline } from "@/components/app/sparkline";
import { QueryFeedback } from "@/components/app/query-feedback";
import { StatCard, StatGrid, type StatTone } from "@/components/app/stat-card";
import {
  ManagementDashboard,
  ManagementDashboardSkeleton,
} from "@/features/media-buying/components/management-dashboard";
import { SyncAllMeta } from "@/features/media-buying/components/sync-all-meta";
import { formatDayLabel, formatRangeLabel } from "@/features/media-buying/period-display";
import type { PipelineSeriesPoint } from "@/features/media-buying/performance-model";
import { businessDate } from "@/lib/business-calendar";
import { cn } from "@/lib/utils";
import type { ClientOverviewRow } from "../client-overview";
import { inPipeline, isAdsLive, isPausedClient } from "../overview-model";
import { usePipelineSeries } from "../queries";

function todayLabel() {
  return new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export type OverviewScreenProps = {
  /** Rows of client_overview: every count below reads its flags. Undefined while loading. */
  rows: ClientOverviewRow[] | undefined;
  /** client_overview failed to load (and nothing is cached). */
  rowsFailed: boolean;
  retryRows: () => void;
  retryingRows: boolean;
  canAddClient: boolean;
  /** Writers see "Add report" in the empty funnel. */
  canWrite: boolean;
};

/**
 * The management dashboard: the same block as the top of Reports (clients,
 * results, sales funnel from management_dashboard), then the pipeline stage
 * counts with their history.
 */
export function OverviewScreen({
  rows,
  rowsFailed,
  retryRows,
  retryingRows,
  canAddClient,
  canWrite,
}: OverviewScreenProps) {
  const period = usePeriodState();
  const pipeline = useMemo(
    () => (rows ? inPipeline(rows.filter(period.matchesClient)) : null),
    [rows, period],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={todayLabel()}
        title="Overview"
        actions={
          <>
            <SyncAllMeta range={period.range} />
            <PeriodControls state={period} />
          </>
        }
      />

      {rows?.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={Users}
            title="No ads clients yet"
            description="Add the first client or import the Client Management sheet. Progress and stages show up here as soon as clients exist."
            action={
              canAddClient && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button asChild>
                    <Link to="/clients/new">Add client</Link>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link to="/clients/import">Import CSV</Link>
                  </Button>
                </div>
              )
            }
          />
        </section>
      ) : (
        <>
          <ManagementDashboard period={period} canWrite={canWrite} />
          {rowsFailed && (
            <QueryFeedback
              error
              loadingLabel=""
              errorLabel="Couldn't load the client overview."
              onRetry={retryRows}
              retrying={retryingRows}
            />
          )}
          <PipelineCards period={period} pipeline={pipeline} />
        </>
      )}
    </div>
  );
}

// --- Pipeline cards ---

type PipelineKey = "in_pipeline" | "building" | "onboarding" | "ads_live" | "paused";

const PIPELINE_CARDS: Array<{
  key: PipelineKey;
  label: string;
  hint: string;
  tone: StatTone;
  /** Sparkline color. */
  lineClass: string;
  /** Color of an increase (a decrease is shown neutral). */
  increaseClass: string;
  count: (rows: ClientOverviewRow[]) => number;
}> = [
  {
    key: "in_pipeline",
    label: "In pipeline",
    hint: "Churn excluded",
    tone: "accent",
    lineClass: "text-primary",
    increaseClass: "text-success",
    count: (rows) => rows.length,
  },
  {
    key: "building",
    label: "Building",
    hint: "Stages 1 to 4",
    tone: "violet",
    lineClass: "text-violet",
    increaseClass: "text-success",
    count: (rows) => rows.filter((row) => row.is_building).length,
  },
  {
    key: "onboarding",
    label: "Onboarding",
    hint: "Stage 1",
    tone: "info",
    lineClass: "text-info",
    increaseClass: "text-success",
    count: (rows) => rows.filter((row) => row.pipeline_column === "Onboarding").length,
  },
  {
    key: "ads_live",
    label: "Ads live",
    hint: "Stage 5 and up",
    tone: "success",
    lineClass: "text-success",
    increaseClass: "text-success",
    count: (rows) => rows.filter(isAdsLive).length,
  },
  {
    key: "paused",
    label: "Paused",
    hint: "On hold",
    tone: "neutral",
    lineClass: "text-grey",
    increaseClass: "text-warning",
    count: (rows) => rows.filter(isPausedClient).length,
  },
];

function PipelineCards({
  period,
  pipeline,
}: {
  period: PeriodState;
  /** null while client_overview loads (or failed): today's counts wait for it. */
  pipeline: ClientOverviewRow[] | null;
}) {
  const today = businessDate();
  const endsToday = period.range.to >= today;
  const compareDay = period.compare?.to ?? null;
  const series = usePipelineSeries({ range: period.range, ...period.filters });
  const compareSeries = usePipelineSeries(
    { range: { from: compareDay ?? today, to: compareDay ?? today }, ...period.filters },
    Boolean(compareDay),
  );
  const rangeLabel = formatRangeLabel(period.range, period.currentYear);
  const points = series.data ?? [];
  const endPoint = points.find((point) => point.day === period.range.to) ?? null;
  const comparePoint = compareSeries.data?.[0] ?? null;

  return (
    <section aria-labelledby="overview-pipeline" className="space-y-3">
      <div id="overview-pipeline">
        <SectionTitle title="Pipeline" />
      </div>
      <StatGrid count={PIPELINE_CARDS.length}>
        {PIPELINE_CARDS.map((card) => {
          // Today the live view is the source; a past range ends on its last day's snapshot.
          const value = endsToday
            ? pipeline
              ? card.count(pipeline)
              : null
            : pointValue(endPoint, card.key);
          const valueLoading = endsToday && !pipeline;
          const values = points.map((point) => pointValue(point, card.key));
          return (
            <StatCard
              key={card.key}
              label={card.label}
              value={
                valueLoading ? (
                  <span
                    aria-label="Loading"
                    className="inline-block h-[1em] w-12 animate-pulse rounded-md bg-fill align-middle"
                  />
                ) : value === null ? (
                  "—"
                ) : (
                  String(value)
                )
              }
              hint={
                endsToday ? card.hint : `On ${formatDayLabel(period.range.to, period.currentYear)}`
              }
              tone={card.tone}
              footer={
                compareDay ? (
                  <PipelineDelta
                    value={value}
                    previous={
                      compareSeries.isPending || valueLoading
                        ? undefined
                        : pointValue(comparePoint, card.key)
                    }
                    day={formatDayLabel(compareDay, period.currentYear)}
                    increaseClass={card.increaseClass}
                    failed={compareSeries.isError}
                  />
                ) : undefined
              }
            >
              <div className={cn("mt-2.5", card.lineClass)}>
                {series.isPending ? (
                  <div className="h-8 animate-pulse rounded-md bg-fill" />
                ) : (
                  <Sparkline values={values} label={sparkLabel(card.label, rangeLabel, values)} />
                )}
              </div>
            </StatCard>
          );
        })}
      </StatGrid>
      {series.isError && (
        <QueryFeedback
          error
          loadingLabel=""
          errorLabel="Couldn't load the pipeline history."
          onRetry={() => void series.refetch()}
          retrying={series.isFetching}
        />
      )}
    </section>
  );
}

function pointValue(point: PipelineSeriesPoint | null, key: PipelineKey) {
  if (!point || !point.has_data) return null;
  return point[key];
}

function sparkLabel(label: string, rangeLabel: string, values: Array<number | null>) {
  const known = values.filter((value): value is number => value !== null);
  if (known.length === 0) return `${label}, ${rangeLabel}: no history yet`;
  return `${label}, ${rangeLabel}: from ${known[0]} to ${known[known.length - 1]}`;
}

function PipelineDelta({
  value,
  previous,
  day,
  increaseClass,
  failed,
}: {
  value: number | null;
  /** undefined while loading, null when that day has no history. */
  previous: number | null | undefined;
  day: string;
  increaseClass: string;
  failed: boolean;
}) {
  if (failed) return <span className="text-muted-foreground">Comparison unavailable</span>;
  if (previous === undefined) return <span className="text-muted-foreground">Loading…</span>;
  if (previous === null || value === null)
    return <span className="text-muted-foreground">No history yet</span>;
  const delta = value - previous;
  return (
    <>
      <span className={cn("font-semibold", delta > 0 ? increaseClass : "text-muted-foreground")}>
        {delta === 0 ? "No change" : delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}
      </span>
      <span className="text-muted-foreground">vs {day}</span>
    </>
  );
}

/** Loading placeholder with the same silhouette as the Overview. */
export function OverviewSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading overview">
      <div className="space-y-2">
        <div className="h-4 w-40 animate-pulse rounded-md bg-fill" />
        <div className="h-9 w-56 animate-pulse rounded-lg bg-fill" />
      </div>
      <ManagementDashboardSkeleton />
    </div>
  );
}
