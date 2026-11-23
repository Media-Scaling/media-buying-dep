import { Link } from "@tanstack/react-router";
import { BarChart3, CheckCircle2, Users } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/app/chip";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { FunnelChart } from "@/components/app/funnel-chart";
import { GroupedList, GroupedListRow, InitialsAvatar } from "@/components/app/grouped-list";
import { MetricRow } from "@/components/app/metric-delta";
import { PageHeader, SectionTitle } from "@/components/app/page-band";
import { PeriodControls } from "@/components/app/period-controls";
import { usePeriodState, type PeriodState } from "@/components/app/use-period-state";
import { CoverageNote } from "@/components/app/coverage-note";
import { QueryFeedback } from "@/components/app/query-feedback";
import { Sparkline } from "@/components/app/sparkline";
import { StatCard, StatGrid, type StatTone } from "@/components/app/stat-card";
import { toneClass } from "@/components/app/status-tone";
import { usePerformanceSummary } from "@/features/media-buying/queries";
import { formatDayLabel, formatRangeLabel } from "@/features/media-buying/period-display";
import type { PipelineSeriesPoint } from "@/features/media-buying/performance-model";
import { DELIVERY_STAGE_COUNT, cpDisplayName } from "@/lib/am";
import { businessDate } from "@/lib/business-calendar";
import { cn } from "@/lib/utils";
import type { ClientOverviewRow } from "../client-overview";
import { inPipeline, isAdsLive, isPausedClient, needsAttention } from "../overview-model";
import { usePipelineSeries } from "../queries";

function todayLabel() {
  return new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export type OverviewScreenProps = {
  /** Rows of client_overview: every count below reads its flags. */
  rows: ClientOverviewRow[];
  canAddClient: boolean;
  /** Writers see "Add report" in the empty funnel. */
  canWrite: boolean;
};

const sectionLinkClass =
  "rounded-md text-[13px] font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none";

/** The dashboard Logan asked for: every ads client's progress at a glance. */
export function OverviewScreen({ rows, canAddClient, canWrite }: OverviewScreenProps) {
  const period = usePeriodState();
  const scoped = useMemo(() => rows.filter(period.matchesClient), [rows, period]);
  const pipeline = useMemo(() => inPipeline(scoped), [scoped]);
  const attention = useMemo(() => needsAttention(pipeline), [pipeline]);
  const filtered = Boolean(period.partner || period.niche);

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow={todayLabel()}
        title="Overview"
        actions={<PeriodControls state={period} />}
      />

      {rows.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={Users}
            title="No ads clients yet"
            description="Add the first client or import the Client Management sheet. Progress, stages and attention flags show up here as soon as clients exist."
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
          <PipelineCards period={period} pipeline={pipeline} />
          <FunnelSection period={period} canWrite={canWrite} />

          <section aria-labelledby="overview-attention" className="min-w-0 space-y-2.5">
            <div id="overview-attention">
              <SectionTitle
                title="Needs attention"
                aside={
                  attention.length > 0 && (
                    <Link to="/clients" className={sectionLinkClass}>
                      Show all clients
                    </Link>
                  )
                }
              />
            </div>
            {attention.length === 0 ? (
              <div className="rounded-xl bg-card shadow-card">
                <EmptyState
                  compact
                  icon={CheckCircle2}
                  title="All clear"
                  description={
                    filtered
                      ? "No client in this Partner or Niche needs attention."
                      : "Nobody is waiting on the client, no asset was rejected and every client moved in the last 7 days."
                  }
                />
              </div>
            ) : (
              <GroupedList aria-label="Clients that need attention">
                {attention.slice(0, 8).map(({ row, reasons }) => {
                  const title = row.business || row.name;
                  const stage = row.stage_number
                    ? `Stage ${row.stage_number} of ${DELIVERY_STAGE_COUNT}`
                    : "Paused";
                  return (
                    <GroupedListRow
                      key={row.client_id}
                      asChild
                      leading={<InitialsAvatar name={title} />}
                      title={title}
                      subtitle={`${cpDisplayName(row.client_partner)} · ${stage}`}
                      trailing={
                        <span className="flex max-w-[44vw] flex-wrap justify-end gap-1 sm:max-w-[260px]">
                          {reasons.slice(0, 2).map((reason) => (
                            <Chip key={reason.key} tone={toneClass.amber}>
                              {reason.label}
                            </Chip>
                          ))}
                          {reasons.length > 2 && (
                            <Chip tone={toneClass.amber}>+{reasons.length - 2}</Chip>
                          )}
                        </span>
                      }
                    >
                      <Link to="/clients/$clientId" params={{ clientId: row.client_id }} />
                    </GroupedListRow>
                  );
                })}
              </GroupedList>
            )}
            {attention.length > 8 && (
              <p className="px-1 text-xs text-muted-foreground">
                +{attention.length - 8} more on the Clients list.
              </p>
            )}
          </section>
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
  pipeline: ClientOverviewRow[];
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
    <section aria-label="Pipeline">
      <StatGrid count={PIPELINE_CARDS.length}>
        {PIPELINE_CARDS.map((card) => {
          // Today the live view is the source; a past range ends on its last day's snapshot.
          const value = endsToday ? card.count(pipeline) : pointValue(endPoint, card.key);
          const values = points.map((point) => pointValue(point, card.key));
          return (
            <StatCard
              key={card.key}
              label={card.label}
              value={value === null ? "—" : String(value)}
              hint={
                endsToday ? card.hint : `On ${formatDayLabel(period.range.to, period.currentYear)}`
              }
              tone={card.tone}
              footer={
                compareDay ? (
                  <PipelineDelta
                    value={value}
                    previous={
                      compareSeries.isPending ? undefined : pointValue(comparePoint, card.key)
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
        <p role="alert" className="mt-2 px-1 text-xs text-destructive">
          Couldn't load the pipeline history.{" "}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void series.refetch()}
          >
            Try again
          </button>
        </p>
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

// --- Funnel and costs ---

const COST_METRICS = ["spend", "cpl", "cost_per_booking", "revenue", "roas"] as const;

function FunnelSection({ period, canWrite }: { period: PeriodState; canWrite: boolean }) {
  const summary = usePerformanceSummary({
    range: period.range,
    compare: period.compare,
    ...period.filters,
    activeOnly: false,
  });
  const currentLabel = formatRangeLabel(period.range, period.currentYear);
  const previousLabel = period.compare
    ? formatRangeLabel(period.compare, period.currentYear)
    : null;
  const data = summary.data;
  const current = data?.current ?? null;
  const previous = data?.previous ?? null;

  return (
    <section aria-labelledby="overview-funnel" className="space-y-2.5">
      <div id="overview-funnel">
        <SectionTitle
          title="Funnel"
          aside={
            <Legend
              items={[
                { label: currentLabel, fill: "bg-primary" },
                ...(previousLabel ? [{ label: previousLabel, fill: "bg-fill-strong" }] : []),
              ]}
            />
          }
        />
      </div>

      {summary.isPending ? (
        <div className="flex flex-wrap gap-3.5" aria-busy="true" aria-label="Loading funnel">
          <div className="h-[300px] min-w-0 flex-[1_1_520px] animate-pulse rounded-xl bg-card shadow-card" />
          <div className="h-[240px] min-w-0 flex-[1_1_300px] animate-pulse rounded-xl bg-card shadow-card" />
        </div>
      ) : summary.isError || !current ? (
        <QueryFeedback
          error
          loadingLabel=""
          errorLabel="Couldn't load the period totals."
          onRetry={() => void summary.refetch()}
          retrying={summary.isFetching}
        />
      ) : current.coverage.isEmpty ? (
        <div className="rounded-xl bg-card shadow-card">
          <EmptyState
            compact
            icon={BarChart3}
            title="No reports in this period yet"
            description={
              canWrite
                ? `Nothing was reported for ${currentLabel}. Reports are logged per client: open a client and add a report.`
                : `Nothing was reported for ${currentLabel}.`
            }
            action={
              canWrite && (
                <Button asChild>
                  <Link to="/clients">Add report</Link>
                </Button>
              )
            }
          />
        </div>
      ) : (
        <div className={cn("flex flex-wrap gap-3.5", summary.isFetching && "opacity-70")}>
          <div className="min-w-0 flex-[1_1_520px] rounded-xl bg-card p-4 shadow-card sm:p-5">
            <FunnelChart
              current={current}
              previous={previous}
              currentLabel={currentLabel}
              previousLabel={previousLabel}
            />
            <CoverageNote totals={current} />
          </div>
          <ul
            aria-label="Costs and return"
            className="min-w-0 flex-[1_1_300px] self-start overflow-hidden rounded-xl bg-card shadow-card [&>li+li]:border-t [&>li+li]:border-separator"
          >
            {COST_METRICS.map((metric) => (
              <MetricRow
                key={metric}
                metric={metric}
                current={current[metric]}
                previous={previous ? previous[metric] : undefined}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Loading placeholder with the same silhouette as the Overview. */
export function OverviewSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading overview">
      <div className="space-y-2">
        <div className="h-4 w-40 animate-pulse rounded-md bg-fill" />
        <div className="h-9 w-56 animate-pulse rounded-lg bg-fill" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="h-[150px] animate-pulse rounded-xl bg-card shadow-card" />
        ))}
      </div>
      <div className="flex flex-wrap gap-3.5">
        <div className="h-72 min-w-0 flex-[1_1_520px] animate-pulse rounded-xl bg-card shadow-card" />
        <div className="h-60 min-w-0 flex-[1_1_300px] animate-pulse rounded-xl bg-card shadow-card" />
      </div>
    </div>
  );
}
