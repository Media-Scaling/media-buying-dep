import { Link } from "@tanstack/react-router";
import { Inbox } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { AssetBar } from "@/components/app/progress-bars";
import { phaseTone, toneFill } from "@/components/app/status-tone";
import { CLIENT_PHASES, cpDisplayName, type ClientPhase } from "@/lib/am";
import type { ClientOverviewRow } from "../client-overview";
import { cn } from "@/lib/utils";
import { PIPELINE_COLUMNS, attentionReasons, pipelineColumnFor } from "../overview-model";

const offerTone: Record<string, string> = {
  OSS: "bg-info-soft text-info",
  VSS: "bg-violet-soft text-violet",
  ISS: "bg-success-soft text-success",
};

function columnTitle(phase: ClientPhase) {
  return phase === "Paused" ? "Paused" : `${CLIENT_PHASES.indexOf(phase) + 1} · ${phase}`;
}

/**
 * Board with one column per delivery stage plus Paused. The board scrolls
 * sideways inside its own container; the page never does.
 */
export function PipelineBoard({ rows }: { rows: ClientOverviewRow[] }) {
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
            (a, b) => b.assets_done - a.assets_done || a.name.localeCompare(b.name),
          );
          return (
            <li
              key={phase}
              aria-label={`${columnTitle(phase)}: ${cards.length} clients`}
              className="flex w-[264px] shrink-0 flex-col rounded-xl border border-border bg-sunk/70"
            >
              <div className="flex items-center gap-2 px-3 pt-3 pb-2">
                <span
                  aria-hidden="true"
                  className={cn("size-2.5 rounded-[3px]", toneFill[phaseTone[phase]])}
                />
                <h2 className="flex-1 truncate text-[13px] font-bold tracking-normal">
                  {columnTitle(phase)}
                </h2>
                <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                  {cards.length}
                </span>
              </div>
              <div className="flex min-h-[132px] flex-1 flex-col gap-2 px-2 pb-2">
                {cards.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                    <Inbox className="mb-1.5 h-4 w-4 opacity-60" aria-hidden="true" />
                    No clients here
                  </div>
                ) : (
                  cards.map((row) => (
                    <PipelineCard
                      key={row.client_id}
                      row={row}
                      cpName={cpDisplayName(row.client_partner)}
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

function PipelineCard({ row, cpName }: { row: ClientOverviewRow; cpName: string }) {
  const flagged = attentionReasons(row).length > 0;
  return (
    <Link
      to="/clients/$clientId"
      params={{ clientId: row.client_id }}
      className={cn(
        "block rounded-xl border bg-card p-3 shadow-[0_1px_2px_rgb(10_17_34/0.04)] transition-all hover:-translate-y-px hover:border-primary/40 hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        flagged ? "border-warning/40" : "border-border",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[13.5px] leading-snug font-bold">
            {row.business || row.name}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {row.business ? row.name : "No business set"}
          </p>
        </div>
        {row.offer && <Chip tone={offerTone[row.offer]}>{row.offer}</Chip>}
      </div>
      <p className="mt-2 truncate font-mono text-[11px] text-muted-foreground">CP · {cpName}</p>
      <AssetBar done={row.assets_done} total={row.assets_total} className="mt-2" />
      <p
        className={cn(
          "mt-2 line-clamp-2 text-xs leading-relaxed",
          row.next_step?.trim() ? "text-foreground-2" : "text-muted-foreground italic",
        )}
      >
        {row.next_step?.trim() ? row.next_step : "No next step set"}
      </p>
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
          className="h-64 w-[264px] shrink-0 animate-pulse rounded-xl border border-border bg-card"
        />
      ))}
    </div>
  );
}
