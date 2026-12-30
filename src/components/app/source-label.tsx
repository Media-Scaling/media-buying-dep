import { useEffect, useState } from "react";
import { Chip } from "@/components/app/chip";
import { toneClass } from "@/components/app/status-tone";
import {
  SOURCE_LABEL,
  periodSource,
  updatedAgoText,
  type PeriodSource,
} from "@/features/media-buying/meta-model";
import { useClientDaySources } from "@/features/media-buying/meta-queries";
import type { DateRange } from "@/lib/compare-periods";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** "Updated 20 min ago", kept current while the screen stays open. */
export function UpdatedAgo({ at }: { at: string | null }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const text = updatedAgoText(at, now);
  return text ? <span title={formatDateTime(at)}>{text}</span> : null;
}

/** Where the numbers next to it come from, and when Meta was last read. */
export function SourceLabel({
  source,
  lastSuccessAt,
  className,
}: {
  source: PeriodSource;
  lastSuccessAt: string | null;
  className?: string | undefined;
}) {
  const fromMeta = source === "meta" || source === "mixed";
  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-normal text-muted-foreground",
        className,
      )}
    >
      <span className="sr-only">Source: </span>
      <Chip tone={fromMeta ? toneClass.blue : undefined}>{SOURCE_LABEL[source]}</Chip>
      {fromMeta && <UpdatedAgo at={lastSuccessAt} />}
    </span>
  );
}

/** Source label of one client's period. Shows nothing until the source is known. */
export function ClientSourceLabel({
  clientId,
  range,
  coveredDays,
  reportCount,
  className,
}: {
  clientId: string;
  range: DateRange;
  coveredDays: number;
  reportCount: number;
  className?: string | undefined;
}) {
  const { status, days } = useClientDaySources(clientId, range);
  if (!status || !days) return null;
  return (
    <SourceLabel
      source={periodSource({
        metaDays: days.filter((row) => row.source === "meta").length,
        coveredDays,
        reportCount,
      })}
      lastSuccessAt={status.last_success_at}
      className={className}
    />
  );
}
