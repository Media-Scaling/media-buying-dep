import { Check } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PopUpButton, PopUpButtonFace, type PopUpOption } from "@/components/app/pop-up-button";
import { SegmentedControl } from "@/components/app/segmented";
import {
  activeClientPartners,
  useClientPartnersWithUserNames,
} from "@/features/portfolio/client-partners";
import { activeNiches, useNiches } from "@/features/portfolio/niches";
import { formatRangeLabel } from "@/features/media-buying/period-display";
import { PERIOD_OPTIONS } from "@/features/media-buying/period-search";
import { compareLabel, type PeriodState } from "@/components/app/use-period-state";
import { CP_FILTER_NONE } from "@/lib/am";
import {
  COMPARE_PRESETS,
  comparisonRange,
  isValidRange,
  type ComparePreset,
} from "@/lib/compare-periods";
import { cn } from "@/lib/utils";

export type { PeriodState };

/**
 * The toolbar of a period screen: range segmented control, Compare menu and
 * Partner / Niche filters. Wraps on narrow screens.
 */
export function PeriodControls({
  state,
  allowNone = false,
  showFilters = true,
  partnerOptions,
  nicheOptions,
  className,
}: {
  state: PeriodState;
  allowNone?: boolean;
  showFilters?: boolean;
  /** Replace the default filter options (e.g. archived entries still in use). */
  partnerOptions?: PopUpOption[] | undefined;
  nicheOptions?: PopUpOption[] | undefined;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2 sm:gap-3", className)}>
      <SegmentedControl
        label="Period"
        options={PERIOD_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
        value={state.period}
        onChange={(value) => state.update({ period: value })}
      />
      <CompareMenu state={state} />
      {showFilters && (
        <PartnerNicheFilters
          state={state}
          allowNone={allowNone}
          partnerOptions={partnerOptions}
          nicheOptions={nicheOptions}
        />
      )}
    </div>
  );
}

/** Partner and Niche pop-up filters: All, then the active list entries. */
export function PartnerNicheFilters({
  state,
  allowNone = false,
  partnerOptions: partnerOverride,
  nicheOptions: nicheOverride,
}: {
  state: PeriodState;
  allowNone?: boolean;
  partnerOptions?: PopUpOption[] | undefined;
  nicheOptions?: PopUpOption[] | undefined;
}) {
  const { data: partners } = useClientPartnersWithUserNames();
  const { data: niches } = useNiches();
  const partnerOptions = useMemo(
    () =>
      partnerOverride ??
      listOptions(activeClientPartners(partners), partners, state.partner, allowNone, "Unassigned"),
    [partnerOverride, partners, state.partner, allowNone],
  );
  const nicheOptions = useMemo(
    () =>
      nicheOverride ??
      listOptions(activeNiches(niches), niches, state.niche, allowNone, "No niche"),
    [nicheOverride, niches, state.niche, allowNone],
  );
  return (
    <>
      <PopUpButton
        label="Partner"
        value={state.partner}
        onChange={(value) => state.update({ partner: value })}
        options={partnerOptions}
      />
      <PopUpButton
        label="Niche"
        value={state.niche}
        onChange={(value) => state.update({ niche: value })}
        options={nicheOptions}
      />
    </>
  );
}

function listOptions(
  active: ReadonlyArray<{ id: string; name: string }>,
  all: ReadonlyArray<{ id: string; name: string }> | undefined,
  selected: string,
  allowNone: boolean,
  noneLabel: string,
): PopUpOption[] {
  const options: PopUpOption[] = active.map((entry) => ({ value: entry.id, label: entry.name }));
  // A link may point at an archived entry: keep it selectable so the face shows its name.
  if (selected && selected !== CP_FILTER_NONE && !options.some((o) => o.value === selected)) {
    const archived = all?.find((entry) => entry.id === selected);
    if (archived) options.push({ value: archived.id, label: `${archived.name} (archived)` });
  }
  if (allowNone) options.push({ value: CP_FILTER_NONE, label: noneLabel });
  return options;
}

/**
 * "Compare" pop-up: the comparison presets, each with the range it resolves
 * to, and a custom range with two date inputs.
 */
export function CompareMenu({ state }: { state: PeriodState }) {
  const [open, setOpen] = useState(false);
  const fromId = useId();
  const toId = useId();
  const value = compareLabel(state);
  const customInvalid =
    state.comparePreset === "custom" &&
    Boolean(state.custom.from && state.custom.to) &&
    !isValidRange(state.custom);

  function choose(preset: ComparePreset) {
    if (preset === "custom") {
      // Start the custom range from the current comparison so it is never empty.
      const seed = state.compare ?? comparisonRange(state.range, "previous_period");
      state.update({
        compare: "custom",
        cmpFrom: state.custom.from || seed?.from,
        cmpTo: state.custom.to || seed?.to,
      });
      return;
    }
    state.update({ compare: preset });
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PopUpButtonFace
          label="Compare"
          value={value}
          aria-label={`Compare to: ${value}`}
          aria-haspopup="dialog"
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(300px,calc(100vw-32px))] p-1.5">
        <div role="radiogroup" aria-label="Compare to">
          {COMPARE_PRESETS.map((option) => {
            const selected = option.value === state.comparePreset;
            const range =
              option.value === "custom"
                ? isValidRange(state.custom)
                  ? state.custom
                  : null
                : comparisonRange(state.range, option.value);
            const detail =
              option.value === "none"
                ? "Hide changes"
                : range
                  ? formatRangeLabel(range, state.currentYear)
                  : "Pick two dates";
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => choose(option.value)}
                className={cn(
                  "grid w-full grid-cols-[16px_minmax(0,1fr)] items-start gap-1.5 rounded-md px-2.5 py-[7px] text-left transition-colors focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none",
                  selected ? "bg-primary-fill text-primary-fill-foreground" : "hover:bg-accent",
                )}
              >
                <span aria-hidden="true" className="pt-0.5">
                  {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{option.label}</span>
                  <span className="block truncate text-xs opacity-75">{detail}</span>
                </span>
              </button>
            );
          })}
        </div>
        {state.comparePreset === "custom" && (
          <div className="mx-1 mt-1.5 border-t border-separator px-1.5 pt-2.5 pb-1">
            <p className="mb-2 text-xs font-semibold text-muted-foreground">Custom range</p>
            <div className="flex items-end gap-2">
              <label
                htmlFor={fromId}
                className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-muted-foreground"
              >
                From
                <input
                  id={fromId}
                  type="date"
                  value={state.custom.from}
                  max={state.custom.to || undefined}
                  onChange={(event) =>
                    state.update({
                      compare: "custom",
                      cmpFrom: event.target.value,
                      cmpTo: state.custom.to,
                    })
                  }
                  className="h-8 min-w-0 rounded-md border border-input bg-card px-2 text-xs font-medium text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-elevated"
                />
              </label>
              <label
                htmlFor={toId}
                className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-muted-foreground"
              >
                To
                <input
                  id={toId}
                  type="date"
                  value={state.custom.to}
                  min={state.custom.from || undefined}
                  onChange={(event) =>
                    state.update({
                      compare: "custom",
                      cmpFrom: state.custom.from,
                      cmpTo: event.target.value,
                    })
                  }
                  className="h-8 min-w-0 rounded-md border border-input bg-card px-2 text-xs font-medium text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-elevated"
                />
              </label>
            </div>
            {customInvalid && (
              <p role="alert" className="mt-2 text-xs text-destructive">
                The end date must be on or after the start date.
              </p>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
