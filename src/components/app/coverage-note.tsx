import { Chip } from "@/components/app/chip";
import { toneClass } from "@/components/app/status-tone";
import type { PeriodTotals } from "@/features/media-buying/performance-model";

/** "Partial: 18 of 23 days reported" when the period is not fully covered. */
export function CoverageNote({ totals }: { totals: PeriodTotals }) {
  const { coverage } = totals;
  if (!coverage.isPartial) {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {coverage.clientsWithData} of {coverage.clientsInScope} client
        {coverage.clientsInScope === 1 ? "" : "s"} reported.
      </p>
    );
  }
  const text =
    coverage.coveredDays < coverage.days
      ? `${coverage.coveredDays} of ${coverage.days} days reported`
      : `${coverage.coveredClientDays} of ${coverage.clientsWithData * coverage.days} client days reported`;
  return (
    <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <Chip tone={toneClass.amber}>Partial</Chip>
      <span>
        {text} · {coverage.clientsWithData} of {coverage.clientsInScope} client
        {coverage.clientsInScope === 1 ? "" : "s"} reported. Totals may be understated.
      </span>
    </p>
  );
}
