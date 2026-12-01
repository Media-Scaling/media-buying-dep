import { DELIVERY_STAGE_COUNT, type ClientPhase } from "@/lib/am";
import { phaseTone, toneFill } from "@/components/app/status-tone";
import { cn } from "@/lib/utils";

/** Stage n of 7 as seven segments; Paused shows an empty grey track. */
export function StageBar({
  phase,
  stage,
  className,
  showLabel = true,
}: {
  phase: ClientPhase;
  stage: number | null;
  className?: string;
  showLabel?: boolean;
}) {
  const fill = toneFill[phaseTone[phase]];
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <div
        role="img"
        aria-label={stage ? `Stage ${stage} of ${DELIVERY_STAGE_COUNT}: ${phase}` : "Paused"}
        className="grid min-w-14 flex-1 grid-cols-7 gap-[3px]"
      >
        {Array.from({ length: DELIVERY_STAGE_COUNT }, (_, index) => (
          <span
            key={index}
            className={cn("h-[5px] rounded-[3px]", stage && index < stage ? fill : "bg-muted")}
          />
        ))}
      </div>
      {showLabel && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {stage ? `${stage}/${DELIVERY_STAGE_COUNT}` : "Paused"}
        </span>
      )}
    </div>
  );
}

/**
 * Approved out of a total as a thin bar plus x/y: every active requirement
 * (`noun` "requirements") or the current stage's (Pipeline card). Shows a dash
 * when there is nothing to approve.
 */
export function AssetBar({
  done,
  total,
  className,
  noun = "requirements",
}: {
  done: number;
  total: number;
  className?: string;
  noun?: string;
}) {
  if (total <= 0) {
    return (
      <span className={cn("block text-xs text-muted-foreground", className)}>
        <span aria-hidden="true">—</span>
        <span className="sr-only">No {noun}</span>
      </span>
    );
  }
  const percent = Math.min(100, Math.round((done / total) * 100));
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <div
        role="img"
        aria-label={`${done} of ${total} ${noun} approved`}
        className="h-[5px] min-w-14 flex-1 overflow-hidden rounded-[3px] bg-muted"
      >
        <div
          className={cn("h-full rounded-[3px]", done >= total ? "bg-success" : "bg-info")}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {done}/{total}
      </span>
    </div>
  );
}
