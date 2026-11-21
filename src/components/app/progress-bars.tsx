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
        className="grid flex-1 grid-cols-7 gap-[3px]"
      >
        {Array.from({ length: DELIVERY_STAGE_COUNT }, (_, index) => (
          <span
            key={index}
            className={cn("h-1.5 rounded-full", stage && index < stage ? fill : "bg-muted")}
          />
        ))}
      </div>
      {showLabel && (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
          {stage ? `${stage}/${DELIVERY_STAGE_COUNT}` : "Paused"}
        </span>
      )}
    </div>
  );
}

/** Assets approved out of 9 as a thin bar plus x/9. */
export function AssetBar({
  done,
  total,
  className,
}: {
  done: number;
  total: number;
  className?: string;
}) {
  const safeTotal = total || 9;
  const percent = Math.min(100, Math.round((done / safeTotal) * 100));
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <div
        role="img"
        aria-label={`${done} of ${safeTotal} assets approved`}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn("h-full rounded-full", done >= safeTotal ? "bg-success" : "bg-info")}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
        {done}/{safeTotal}
      </span>
    </div>
  );
}
