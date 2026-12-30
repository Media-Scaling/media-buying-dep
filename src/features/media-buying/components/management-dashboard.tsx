import { Link } from "@tanstack/react-router";
import { BarChart3 } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { FunnelChart } from "@/components/app/funnel-chart";
import { MetricDelta } from "@/components/app/metric-delta";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SourceLabel } from "@/components/app/source-label";
import { StatCard, StatGrid } from "@/components/app/stat-card";
import { toneClass } from "@/components/app/status-tone";
import { compareLabel, type PeriodState } from "@/components/app/use-period-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  CHANGE_TONE_CLASS,
  dashboardCoverageText,
  describeCountChange,
  formatDayLabel,
  formatMetricValue,
  formatRangeLabel,
  metricInfo,
} from "../period-display";
import type { DashboardClientKey, DashboardPeriod, DashboardResultKey } from "../performance-model";
import { useClientOverview } from "@/features/portfolio/queries";
import { periodSource, sumMetaPeriods } from "../meta-model";
import { useMetaPeriod } from "../meta-queries";
import { useManagementDashboard } from "../queries";

const CLIENT_CARDS: Array<{ key: DashboardClientKey; label: string; hint: string }> = [
  { key: "active_clients", label: "Active clients", hint: "Not paused or churned" },
  { key: "new_clients_30d", label: "New, last 30 days", hint: "Entered Onboarding" },
  { key: "new_clients_120d", label: "New, last 120 days", hint: "Entered Onboarding" },
];

const RESULT_CARDS: Array<{ key: DashboardResultKey; label: string }> = [
  { key: "spend", label: "Ad spend" },
  { key: "revenue", label: "Revenue" },
  { key: "roas", label: "ROAS" },
  { key: "sales", label: "Sales" },
  { key: "close_rate", label: "Close rate" },
  { key: "cost_per_sale", label: "Cost per sale (CAC)" },
];

/**
 * The management dashboard block: client counts, results and the sales funnel
 * for the selected period, straight from `management_dashboard`. The Overview
 * shows it as its main content and Reports at the top, so both screens always
 * show the same numbers. Nothing here is computed in the UI.
 */
export function ManagementDashboard({
  period,
  canWrite = false,
}: {
  period: PeriodState;
  /** Writers see "Add report" when the period has no reports. */
  canWrite?: boolean;
}) {
  const query = useManagementDashboard({
    range: period.range,
    compare: period.compare,
    ...period.filters,
    activeOnly: false,
  });
  const metaInScope = useMetaPeriodInScope(period);
  // While another period loads, the numbers on screen are still the old period's.
  const meta = query.isPlaceholderData ? null : metaInScope;

  if (query.isPending) return <ManagementDashboardSkeleton />;
  if (query.isError || !query.data)
    return (
      <QueryFeedback
        error
        loadingLabel=""
        errorLabel="Couldn't load the dashboard totals."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );

  const { current, previous } = query.data;
  const currentLabel = formatRangeLabel(period.range, period.currentYear);
  const previousLabel = period.compare && previous ? compareLabel(period) : null;
  const coverage = dashboardCoverageText({ ...current, fromMeta: Boolean(meta?.metaDays) });
  const empty = current.coverage.isEmpty;
  const source =
    meta && !empty ? (
      <SourceLabel
        source={periodSource({
          metaDays: meta.metaDays,
          coveredDays: current.coverage.coveredClientDays,
          reportCount: current.reportCount,
        })}
        lastSuccessAt={meta.lastSuccessAt}
      />
    ) : null;

  return (
    <div className={cn("space-y-6", query.isFetching && "opacity-70")}>
      <ClientsSection
        period={period}
        current={current}
        previous={previousLabel ? previous : null}
      />

      <section aria-labelledby="dashboard-results" className="space-y-3">
        <div id="dashboard-results">
          <SectionTitle
            title="Results"
            aside={
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {source}
                <PeriodLegend current={currentLabel} previous={previousLabel} />
              </div>
            }
          />
        </div>
        {empty ? (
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
          // Three per row until very wide screens: six money figures don't fit at lg.
          <StatGrid count={RESULT_CARDS.length} className="lg:grid-cols-3 2xl:grid-cols-6">
            {RESULT_CARDS.map((card) => {
              const info = metricInfo(card.key);
              return (
                <StatCard
                  key={card.key}
                  label={card.label}
                  value={formatMetricValue(current[card.key], info.format)}
                  footer={
                    previousLabel && previous ? (
                      <>
                        <MetricDelta
                          current={current[card.key]}
                          previous={previous[card.key]}
                          format={info.format}
                          better={info.better}
                        />
                        <span className="text-muted-foreground">vs {previousLabel}</span>
                      </>
                    ) : undefined
                  }
                />
              );
            })}
          </StatGrid>
        )}
        {!empty && <CoverageLine summary={coverage.summary} partial={coverage.partial} />}
      </section>

      {!empty && (
        <section aria-labelledby="dashboard-funnel" className="space-y-3">
          <div id="dashboard-funnel">
            <SectionTitle
              title="Sales funnel"
              aside={<PeriodLegend current={currentLabel} previous={previousLabel} />}
            />
          </div>
          <div className="rounded-xl bg-card p-4 shadow-card sm:p-5">
            <FunnelChart
              current={current}
              previous={previousLabel ? previous : null}
              currentLabel={currentLabel}
              previousLabel={previousLabel}
            />
            <p className="mt-3 text-xs text-muted-foreground">
              Leads, booked calls and sales summed over every client in scope.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * Meta days and oldest update of the clients in the dashboard's scope. null
 * while it is not known: the dashboard then shows no source.
 */
function useMetaPeriodInScope(period: PeriodState) {
  const { data: byClient } = useMetaPeriod(period.range);
  const { data: clients } = useClientOverview();
  if (!byClient) return null;
  if (byClient.size === 0) return sumMetaPeriods([]);
  if (!clients) return null;
  return sumMetaPeriods(
    clients.flatMap((client) => {
      const entry = period.matchesClient(client) ? byClient.get(client.client_id) : undefined;
      return entry ? [entry] : [];
    }),
  );
}

function ClientsSection({
  period,
  current,
  previous,
}: {
  period: PeriodState;
  current: DashboardPeriod;
  previous: DashboardPeriod | null;
}) {
  const asOf = current.asOf ? formatDayLabel(current.asOf, period.currentYear) : null;
  const previousAsOf = previous?.asOf ? formatDayLabel(previous.asOf, period.currentYear) : null;
  return (
    <section aria-labelledby="dashboard-clients" className="space-y-3">
      <div id="dashboard-clients">
        <SectionTitle
          title="Clients"
          aside={asOf && <p className="text-xs text-muted-foreground">As of {asOf}</p>}
        />
      </div>
      <StatGrid count={CLIENT_CARDS.length}>
        {CLIENT_CARDS.map((card) => {
          const value = current[card.key];
          const change = previous ? describeCountChange(value, previous[card.key]) : null;
          return (
            <StatCard
              key={card.key}
              label={card.label}
              value={value === null ? "—" : formatMetricValue(value, "number")}
              hint={value === null ? "No client history for this date" : card.hint}
              footer={
                change && previousAsOf ? (
                  <>
                    <span className={cn("font-semibold", CHANGE_TONE_CLASS[change.tone])}>
                      <span aria-hidden="true">{change.text}</span>
                      <span className="sr-only">{change.spoken}</span>
                    </span>
                    <span className="text-muted-foreground">vs {previousAsOf}</span>
                  </>
                ) : undefined
              }
            />
          );
        })}
      </StatGrid>
      <p className="px-1 text-xs text-muted-foreground">
        New = entered Onboarding in the last 30 or 120 days. Active = not paused or churned.
      </p>
    </section>
  );
}

function PeriodLegend({ current, previous }: { current: string; previous: string | null }) {
  if (!previous) return null;
  return (
    <Legend
      items={[
        { label: current, fill: "bg-primary" },
        { label: previous, fill: "bg-fill-strong" },
      ]}
    />
  );
}

/** "Based on 4 reports from 2 of 9 clients." plus a Partial chip when days are missing. */
function CoverageLine({ summary, partial }: { summary: string; partial: string | null }) {
  return (
    <p className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted-foreground">
      {partial && <Chip tone={toneClass.amber}>Partial</Chip>}
      <span>
        {summary}
        {partial ? ` ${partial}` : ""}
      </span>
    </p>
  );
}

/** Loading placeholder with the same silhouette as the block. */
export function ManagementDashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5">
        {Array.from({ length: 3 }, (_, index) => (
          <div
            key={index}
            className="h-[118px] animate-pulse rounded-xl bg-card shadow-card last:col-span-2 sm:last:col-span-1"
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 2xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-[118px] animate-pulse rounded-xl bg-card shadow-card" />
        ))}
      </div>
      <div className="h-[280px] animate-pulse rounded-xl bg-card shadow-card" />
    </div>
  );
}
