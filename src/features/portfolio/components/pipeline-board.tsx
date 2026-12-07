import { Link } from "@tanstack/react-router";
import { Inbox } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { LaunchListChip } from "@/components/app/launch-chip";
import { AssetBar } from "@/components/app/progress-bars";
import { phaseTone, toneFill } from "@/components/app/status-tone";
import { CLIENT_PHASES, cpDisplayName, type ClientPhase } from "@/lib/am";
import type { ClientOverviewRow } from "../client-overview";
import { cn } from "@/lib/utils";
import { compareByLaunch } from "../launch-model";
import { PIPELINE_COLUMNS, pipelineColumnFor } from "../overview-model";

const offerTone: Record<string, string> = {
  OSS: "bg-info-soft text-info",
  VSS: "bg-violet-soft text-violet",
  ISS: "bg-success-soft text-success",
};

/** Share of the current stage's requirements approved (0 when the stage has none). */
function stageProgress(row: ClientOverviewRow) {
  return row.stage_requirements_total > 0
    ? row.stage_requirements_done / row.stage_requirements_total
    : 0;
}

function columnTitle(phase: ClientPhase) {
  return phase === "Paused" ? "Paused" : `${CLIENT_PHASES.indexOf(phase) + 1} · ${phase}`;
}

/**
 * Board with one column per delivery stage plus Paused. The board scrolls
 * sideways inside its own container; the page never does. Cards run in launch
 * order (expected date, earliest first; launched; no date), then by stage progress.
 */
export function PipelineBoard({ rows, today }: { rows: ClientOverviewRow[]; today: string }) {
  const byColumn = new Map<ClientPhase, ClientOverviewRow[]>(
    PIPELINE_COLUMNS.map((phase) => [phase, []]),
  );
  for (const row of rows) {
    const column = pipelineColumnFor(row);
    if (column) byColumn.get(column)?.push(row);
  }

  return (
    <div
      className="-mx-4 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0"
      tabIndex={0}
      aria-label="Pipeline board"
    >
      <ol className="flex min-w-max gap-3">
        {PIPELINE_COLUMNS.map((phase) => {
          const cards = (byColumn.get(phase) ?? []).sort(
            (a, b) =>
              compareByLaunch(a, b) ||
              stageProgress(b) - stageProgress(a) ||
              b.stage_requirements_done - a.stage_requirements_done ||
              a.name.localeCompare(b.name),
          );
          return (
            <li
              key={phase}
              aria-label={`${columnTitle(phase)}: ${cards.length} clients`}
              className="flex w-[264px] shrink-0 flex-col rounded-xl bg-fill/70"
            >
              <div className="flex items-center gap-2 px-3 pt-3 pb-2">
                <span
                  aria-hidden="true"
                  className={cn("size-2.5 rounded-[3px]", toneFill[phaseTone[phase]])}
                />
                <h2 className="flex-1 truncate text-[15px] leading-snug font-semibold tracking-[-0.01em]">
                  {columnTitle(phase)}
                </h2>
                <span className="rounded-full bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums dark:bg-elevated">
                  {cards.length}
                </span>
              </div>
              <div className="flex min-h-[132px] flex-1 flex-col gap-2 px-2 pb-2">
                {cards.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-lg bg-card/50 px-3 py-6 text-center text-xs text-muted-foreground">
                    <Inbox className="mb-1.5 h-4 w-4 opacity-60" aria-hidden="true" />
                    No clients here
                  </div>
                ) : (
                  cards.map((row) => (
                    <PipelineCard
                      key={row.client_id}
                      row={row}
                      cpName={cpDisplayName(row.client_partner)}
                      today={today}
                    />
                  ))
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function PipelineCard({
  row,
  cpName,
  today,
}: {
  row: ClientOverviewRow;
  cpName: string;
  today: string;
}) {
  return (
    <Link
      to="/clients/$clientId"
      params={{ clientId: row.client_id }}
      className="block rounded-xl bg-card p-3 shadow-card transition-[transform,box-shadow] hover:-translate-y-px hover:shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-elevated"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm leading-snug font-semibold">{row.business || row.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {row.business ? row.name : "No business set"}
          </p>
        </div>
        {row.offer && <Chip tone={offerTone[row.offer]}>{row.offer}</Chip>}
      </div>
      <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs text-muted-foreground">CP · {cpName}</p>
        <LaunchListChip launch={row} today={today} hideLaunched className="shrink-0" />
      </div>
      {row.stage_requirements_total > 0 && (
        <AssetBar
          done={row.stage_requirements_done}
          total={row.stage_requirements_total}
          noun={`${row.phase} requirements`}
          className="mt-2"
        />
      )}
    </Link>
  );
}

/** Column skeleton while the board loads. */
export function PipelineSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden" aria-busy="true" aria-label="Loading pipeline">
      {Array.from({ length: 4 }, (_, index) => (
        <div
          key={index}
          className="h-64 w-[264px] shrink-0 animate-pulse rounded-xl bg-card shadow-card"
        />
      ))}
    </div>
  );
}
