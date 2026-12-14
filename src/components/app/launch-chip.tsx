import { Chip } from "@/components/app/chip";
import { SegmentedControl } from "@/components/app/segmented";
import { toneClass } from "@/components/app/status-tone";
import {
  LAUNCH_FILTER_OPTIONS,
  isLaunchFilter,
  listLaunchChip,
  type LaunchFields,
  type LaunchFilter,
} from "@/features/portfolio/launch-model";
import { cn } from "@/lib/utils";

/**
 * Launch chip of a Today row or Pipeline card (0024): "Overdue 3d", "In 3 days",
 * a date, "No date"; launched clients get muted text ("Ads live", "Ads scheduled Dec 15")
 * or nothing with `hideLaunched`.
 */
export function LaunchListChip({
  launch,
  today,
  hideLaunched = false,
  className,
}: {
  launch: LaunchFields;
  today: string;
  hideLaunched?: boolean;
  className?: string;
}) {
  const chip = listLaunchChip(launch, today);
  if (chip.tone === null) {
    if (hideLaunched) return null;
    return (
      <span title={chip.title} className={cn("text-xs text-muted-foreground", className)}>
        <span className="sr-only">{chip.title}</span>
        <span aria-hidden="true">{chip.label}</span>
      </span>
    );
  }
  return (
    <span title={chip.title} className={cn("inline-flex max-w-full", className)}>
      <Chip tone={toneClass[chip.tone]}>
        <span className="sr-only">{chip.title}</span>
        <span aria-hidden="true">{chip.label}</span>
      </Chip>
    </span>
  );
}

/** The segmented "Ads launch" filter: All, Overdue, This week, This month, No date. */
export function LaunchFilterControl({
  value,
  onChange,
}: {
  value: LaunchFilter;
  onChange: (value: LaunchFilter) => void;
}) {
  return (
    <div className="flex max-w-full min-w-0 items-center gap-2">
      <span aria-hidden="true" className="shrink-0 text-[13px] text-muted-foreground">
        Ads launch
      </span>
      <SegmentedControl
        label="Ads launch"
        value={value}
        onChange={(next) => {
          if (isLaunchFilter(next)) onChange(next);
        }}
        options={LAUNCH_FILTER_OPTIONS}
        className="min-w-0"
      />
    </div>
  );
}
