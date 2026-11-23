import {
  CHANGE_TONE_CLASS,
  describeChange,
  formatMetricValue,
  metricInfo,
  type MetricBetter,
  type MetricFormat,
} from "@/features/media-buying/period-display";
import type { MetricKey } from "@/features/media-buying/performance-model";
import { cn } from "@/lib/utils";

/**
 * The change of a metric vs the comparison period ("▲ 12%"), colored by
 * whether the direction is good for that metric. Renders nothing without a
 * comparison.
 */
export function MetricDelta({
  current,
  previous,
  format,
  better,
  className,
}: {
  current: number | null | undefined;
  previous: number | null | undefined;
  format: MetricFormat;
  better: MetricBetter;
  className?: string;
}) {
  const change = describeChange({ current, previous, format, better });
  if (change.tone === "none") {
    return (
      <span className={cn("text-xs text-muted-foreground", className)}>
        <span aria-hidden="true">—</span>
        <span className="sr-only">no comparison</span>
      </span>
    );
  }
  return (
    <span className={cn("text-xs font-semibold", CHANGE_TONE_CLASS[change.tone], className)}>
      <span aria-hidden="true">{change.text}</span>
      <span className="sr-only">{change.spoken}</span>
    </span>
  );
}

/**
 * One metric row for grouped lists and the inspector: label, change and value.
 * `previous` undefined = no comparison period (no change column).
 */
export function MetricRow({
  metric,
  current,
  previous,
  className,
}: {
  metric: MetricKey;
  current: number | null;
  previous: number | null | undefined;
  className?: string;
}) {
  const info = metricInfo(metric);
  return (
    <li
      className={cn(
        "flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-sm",
        className,
      )}
    >
      <span className="min-w-0 truncate">{info.label}</span>
      <span className="flex shrink-0 items-baseline gap-2.5">
        {previous !== undefined && (
          <MetricDelta
            current={current}
            previous={previous}
            format={info.format}
            better={info.better}
          />
        )}
        <span className="text-[15px] font-semibold tabular-nums">
          {formatMetricValue(current, info.format)}
        </span>
      </span>
    </li>
  );
}
