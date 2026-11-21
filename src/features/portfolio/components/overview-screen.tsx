import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, CheckCircle2, Users } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/app/chip";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { PageBand, SectionTitle } from "@/components/app/page-band";
import { AssetBar, StageBar } from "@/components/app/progress-bars";
import { phaseTone, toneClass, toneFill } from "@/components/app/status-tone";
import { CLIENT_PHASES, DELIVERY_STAGE_COUNT, type ClientRiskRow } from "@/lib/am";
import { cn } from "@/lib/utils";
import {
  inPipeline,
  isAdsLive,
  isPausedClient,
  needsAttention,
  pipelineColumnFor,
  stageDistribution,
} from "../overview-model";

function todayLabel() {
  return new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

function stageLabel(phase: (typeof CLIENT_PHASES)[number]) {
  const index = CLIENT_PHASES.indexOf(phase);
  return phase === "Paused" ? phase : `${index + 1} ${phase}`;
}

export type OverviewScreenProps = {
  rows: ClientRiskRow[];
  /** Client ids whose "VSL recorded" asset is approved. */
  vslRecordedIds: ReadonlySet<string>;
  cpName: (id: string | null) => string;
  canAddClient: boolean;
};

/** The dashboard Logan asked for: every ads client's progress at a glance. */
export function OverviewScreen({
  rows,
  vslRecordedIds,
  cpName,
  canAddClient,
}: OverviewScreenProps) {
  const pipeline = useMemo(() => inPipeline(rows), [rows]);
  const distribution = useMemo(() => stageDistribution(pipeline), [pipeline]);
  const attention = useMemo(() => needsAttention(pipeline), [pipeline]);
  const progressRows = useMemo(
    () =>
      [...pipeline].sort(
        (a, b) =>
          Number(isPausedClient(a)) - Number(isPausedClient(b)) ||
          (b.stage_number ?? 0) - (a.stage_number ?? 0) ||
          b.assets_done - a.assets_done ||
          a.name.localeCompare(b.name),
      ),
    [pipeline],
  );

  const paused = pipeline.filter(isPausedClient).length;
  const live = pipeline.filter(isAdsLive).length;
  const vslRecorded = pipeline.filter((row) => vslRecordedIds.has(row.client_id)).length;
  const building = pipeline.length - paused - live;
  const maxCount = Math.max(1, ...distribution.map((d) => d.count));

  const addClient = canAddClient ? (
    <Button asChild className="bg-white text-[#0a1122] hover:bg-white/90">
      <Link to="/clients/new">Add client</Link>
    </Button>
  ) : null;

  return (
    <div className="space-y-5">
      <PageBand
        eyebrow={`Media Buying · ${todayLabel()}`}
        title="Ads client progress"
        description="Where every ads client stands across the 7 delivery stages, and who needs a push."
        actions={addClient}
        stats={[
          { label: "In pipeline", value: String(pipeline.length), hint: "churn excluded" },
          { label: "Building", value: String(building), hint: "stages 1-4" },
          { label: "VSLs recorded", value: String(vslRecorded), hint: "asset approved" },
          { label: "Ads live", value: String(live), hint: "stage 5+ (Go live)" },
          { label: "Paused", value: String(paused), hint: "on hold" },
        ]}
      >
        <div className="border-t border-ink-line px-5 py-4 sm:px-7">
          <p className="font-mono text-[11px] tracking-[0.12em] text-ink-muted uppercase">
            Clients at each stage
          </p>
          <ol className="mt-2.5 grid grid-cols-4 gap-1.5 sm:grid-cols-8">
            {distribution.map(({ phase, count }) => (
              <li
                key={phase}
                className={cn(
                  "rounded-lg border border-ink-line px-2.5 py-2",
                  count > 0 ? "bg-white/[0.06]" : "opacity-60",
                )}
              >
                <span className="block font-mono text-[10px] text-ink-muted">
                  {phase === "Paused" ? "P" : CLIENT_PHASES.indexOf(phase) + 1}
                </span>
                <span className="block truncate text-[11px] font-semibold text-white/85">
                  {phase}
                </span>
                <span className="mt-0.5 block text-xl leading-none font-bold tabular-nums">
                  {count}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </PageBand>

      {pipeline.length === 0 ? (
        <section className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={Users}
            title="No ads clients yet"
            description="Add the first client or import the Client Management sheet. Progress, stages and attention flags show up here as soon as clients exist."
            action={
              canAddClient && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button asChild variant="cta">
                    <Link to="/clients/new">Add client</Link>
                  </Button>
                  <Button asChild variant="outline">
                    <Link to="/clients/import">Import CSV</Link>
                  </Button>
                </div>
              )
            }
          />
        </section>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <section className="min-w-0 rounded-xl border border-border bg-card p-[18px] sm:p-5">
              <SectionTitle
                eyebrow="Distribution"
                title="Clients by stage"
                aside={
                  <Link
                    to="/pipeline"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                  >
                    Open pipeline <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                }
              />
              <ol className="mt-4 space-y-2.5">
                {distribution.map(({ phase, count }) => (
                  <li key={phase} className="grid grid-cols-[104px_1fr_28px] items-center gap-3">
                    <span className="truncate text-[13px] font-medium">{stageLabel(phase)}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                      <span
                        className={cn("block h-full rounded-full", toneFill[phaseTone[phase]])}
                        style={{
                          width: `${count === 0 ? 0 : Math.max(6, (count / maxCount) * 100)}%`,
                        }}
                      />
                    </span>
                    <span className="text-right font-mono text-[13px] font-medium tabular-nums">
                      {count}
                    </span>
                  </li>
                ))}
              </ol>
              <div className="mt-4 border-t border-border pt-3">
                <Legend
                  items={[
                    { label: "Onboarding", fill: toneFill.blue },
                    { label: "Building", fill: toneFill.violet },
                    { label: "Client approval", fill: toneFill.amber },
                    { label: "Live", fill: toneFill.green },
                    { label: "Paused", fill: toneFill.grey },
                  ]}
                />
              </div>
            </section>

            <section className="min-w-0 rounded-xl border border-border bg-card p-[18px] sm:p-5">
              <SectionTitle
                eyebrow="Today"
                title="Needs attention"
                aside={
                  attention.length > 0 && (
                    <Chip tone={toneClass.amber}>
                      {attention.length} client{attention.length === 1 ? "" : "s"}
                    </Chip>
                  )
                }
              />
              {attention.length === 0 ? (
                <EmptyState
                  compact
                  icon={CheckCircle2}
                  title="All clear"
                  description="Nobody is waiting on the client, no asset was rejected and every client moved in the last 7 days."
                />
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {attention.slice(0, 8).map(({ row, reasons }) => (
                    <li key={row.client_id}>
                      <Link
                        to="/clients/$clientId"
                        params={{ clientId: row.client_id }}
                        className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-warning-soft text-warning">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline gap-x-2">
                            <span className="truncate text-sm font-bold">
                              {row.business || row.name}
                            </span>
                            <span className="truncate text-xs text-muted-foreground">
                              {row.business ? row.name : ""} · {cpName(row.assigned_am_id)}
                            </span>
                          </span>
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {reasons.map((reason) => (
                              <span
                                key={reason.key}
                                className="max-w-full truncate rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning"
                              >
                                {reason.label}
                              </span>
                            ))}
                          </span>
                        </span>
                        <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground sm:block">
                          {row.stage_number
                            ? `${row.stage_number}/${DELIVERY_STAGE_COUNT}`
                            : "Paused"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {attention.length > 8 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  +{attention.length - 8} more on the Clients list.
                </p>
              )}
            </section>
          </div>

          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="p-[18px] pb-3 sm:p-5 sm:pb-3">
              <SectionTitle
                eyebrow="Per client"
                title="Progress"
                aside={
                  <Legend
                    items={[
                      { label: "Stage n/7", fill: toneFill.violet },
                      { label: "Assets approved of 9", fill: toneFill.blue },
                    ]}
                  />
                }
              />
            </div>
            <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_110px_minmax(0,1.2fr)_minmax(0,1fr)] gap-4 border-y border-border bg-sunk px-5 py-2 text-xs font-semibold text-muted-foreground md:grid">
              <span>Client</span>
              <span>Client Partner</span>
              <span>Stage</span>
              <span>Progress</span>
              <span>Assets</span>
            </div>
            <ul className="divide-y divide-border border-t border-border md:border-t-0">
              {progressRows.map((row) => {
                const column = pipelineColumnFor(row);
                return (
                  <li key={row.client_id}>
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: row.client_id }}
                      className="grid grid-cols-2 gap-x-4 gap-y-2 px-[18px] py-3 transition-colors hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none sm:px-5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,0.9fr)_110px_minmax(0,1.2fr)_minmax(0,1fr)] md:items-center"
                    >
                      <span className="col-span-2 min-w-0 md:col-span-1">
                        <span className="block truncate text-sm font-bold">
                          {row.business || row.name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.business ? row.name : "No business set"}
                          <span className="md:hidden"> · {cpName(row.assigned_am_id)}</span>
                        </span>
                      </span>
                      <span className="hidden truncate text-[13px] text-muted-foreground md:block">
                        {cpName(row.assigned_am_id)}
                      </span>
                      <span className="col-span-2 md:col-span-1">
                        <Chip tone={toneClass[phaseTone[column]]}>{column}</Chip>
                      </span>
                      <StageBar
                        phase={column}
                        stage={isPausedClient(row) ? null : row.stage_number}
                      />
                      <AssetBar done={row.assets_done} total={row.assets_total} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/** Loading placeholder with the same silhouette as the Overview. */
export function OverviewSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading overview">
      <div className="h-[260px] animate-pulse rounded-[22px] bg-ink" />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="h-72 animate-pulse rounded-xl border border-border bg-card" />
        <div className="h-72 animate-pulse rounded-xl border border-border bg-card" />
      </div>
    </div>
  );
}
