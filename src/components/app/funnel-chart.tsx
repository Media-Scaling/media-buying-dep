import { useId, useState } from "react";
import { metricChange } from "@/lib/compare-periods";
import {
  CHANGE_TONE_CLASS,
  describeChange,
  formatMetricValue,
  funnelBarScale,
  metricInfo,
} from "@/features/media-buying/period-display";
import type { DashboardPeriod } from "@/features/media-buying/performance-model";
import { cn } from "@/lib/utils";

/** The values the sales funnel reads; all come from management_dashboard. */
export type FunnelValues = Pick<
  DashboardPeriod,
  "leads" | "booked_calls" | "sales" | "booking_rate" | "close_rate" | "cost_per_sale"
>;

type FunnelColumn = {
  key: "leads" | "booked_calls" | "sales";
  label: string;
  /** Conversion from the previous column, shown under it ("Booked 46%"). */
  step: { key: "booking_rate" | "close_rate"; label: string } | null;
  /** Related metric shown in the tooltip. */
  related: "booking_rate" | "cost_per_sale" | null;
  barClass: string;
};

const COLUMNS: FunnelColumn[] = [
  { key: "leads", label: "Leads", step: null, related: null, barClass: "bg-primary" },
  {
    key: "booked_calls",
    label: "Booked calls",
    step: { key: "booking_rate", label: "Booked" },
    related: "booking_rate",
    barClass: "bg-primary/70",
  },
  {
    key: "sales",
    label: "Sales",
    step: { key: "close_rate", label: "Close" },
    related: "cost_per_sale",
    barClass: "bg-success",
  },
];

const BAR_AREA = 150;

function stepText(value: number | null) {
  return value === null ? "—" : formatMetricValue(value, "percent");
}

/**
 * Sales funnel of the period (Leads to Booked calls to Sales, summed over every
 * client in scope): the value centered on top of each column, its change below, the current bar beside a grey previous-period
 * bar, and the step conversion under each column. Each column is a button
 * that shows an Apple Health style tooltip on hover, focus or tap (Escape
 * closes it).
 */
export function FunnelChart({
  current,
  previous,
  currentLabel,
  previousLabel,
}: {
  current: FunnelValues;
  /** null = no comparison period. */
  previous: FunnelValues | null;
  currentLabel: string;
  previousLabel: string | null;
}) {
  const [active, setActive] = useState<number | null>(null);
  const baseId = useId();
  const max = Math.max(
    0,
    ...COLUMNS.flatMap((column) => [current[column.key] ?? 0, previous?.[column.key] ?? 0]),
  );

  return (
    <div
      role="group"
      className="mx-auto max-w-[640px]"
      aria-label={`Sales funnel, ${currentLabel}${previousLabel ? ` compared with ${previousLabel}` : ""}`}
    >
      <div className="grid grid-cols-3 items-end gap-3 sm:gap-6">
        {COLUMNS.map((column, index) => {
          const value = current[column.key];
          const before = previous ? previous[column.key] : null;
          const info = metricInfo(column.key);
          const change = describeChange({
            current: value,
            previous: previous ? before : undefined,
            format: info.format,
            better: info.better,
          });
          const tipId = `${baseId}-tip-${index}`;
          const open = active === index;
          const currentHeight = funnelBarScale(value, max) * BAR_AREA;
          const previousHeight = funnelBarScale(before, max) * BAR_AREA;
          const spoken = `${column.label}: ${formatMetricValue(value, info.format)}${
            previous ? `, ${change.spoken} vs ${previousLabel}` : ""
          }`;
          return (
            <div key={column.key} className="relative flex min-w-0 flex-col items-center">
              {open && (
                <FunnelTooltip
                  id={tipId}
                  column={column}
                  index={index}
                  current={current}
                  previous={previous}
                  currentLabel={currentLabel}
                  previousLabel={previousLabel}
                />
              )}
              <button
                type="button"
                aria-label={spoken}
                aria-describedby={open ? tipId : undefined}
                aria-expanded={open}
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() =>
                  setActive((currentIndex) => (currentIndex === index ? null : currentIndex))
                }
                onFocus={() => setActive(index)}
                onBlur={() =>
                  setActive((currentIndex) => (currentIndex === index ? null : currentIndex))
                }
                onClick={() => setActive(index)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setActive(null);
                }}
                className="flex w-full min-w-0 flex-col items-center gap-1 rounded-lg pt-1 text-center focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="max-w-full truncate text-[15px] leading-tight font-bold tabular-nums sm:text-[17px]">
                  {formatMetricValue(value, info.format)}
                </span>
                {previous ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "max-w-full truncate text-[11px] font-semibold sm:text-xs",
                      CHANGE_TONE_CLASS[change.tone],
                    )}
                  >
                    {change.text}
                  </span>
                ) : (
                  <span aria-hidden="true" className="text-xs">
                    &nbsp;
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className="mt-1.5 flex w-full items-end gap-[3px] sm:gap-1"
                  style={{ height: BAR_AREA }}
                >
                  {previous && (
                    <span
                      className="flex-1 rounded-[5px] bg-fill-strong"
                      style={{ height: Math.max(previousHeight, before ? 2 : 0) }}
                    />
                  )}
                  <span
                    className={cn(
                      "rounded-[5px]",
                      previous ? "flex-[1.6]" : "flex-1",
                      column.barClass,
                    )}
                    style={{ height: Math.max(currentHeight, value ? 2 : 0) }}
                  />
                </span>
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-3 text-center sm:gap-6">
        {COLUMNS.map((column) => (
          <div key={column.key} className="min-w-0">
            <p className="truncate text-xs font-semibold">{column.label}</p>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-xs">
              {column.step ? (
                <>
                  <span className="hidden sm:inline">{column.step.label} </span>
                  {stepText(current[column.step.key])}
                  <span className="sr-only">
                    {previous ? ` (${previousLabel}: ${stepText(previous[column.step.key])})` : ""}
                  </span>
                </>
              ) : (
                <span>
                  <span className="hidden sm:inline">Top of funnel</span>
                  <span className="sm:hidden">Top</span>
                </span>
              )}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function FunnelTooltip({
  id,
  column,
  index,
  current,
  previous,
  currentLabel,
  previousLabel,
}: {
  id: string;
  column: FunnelColumn;
  index: number;
  current: FunnelValues;
  previous: FunnelValues | null;
  currentLabel: string;
  previousLabel: string | null;
}) {
  const info = metricInfo(column.key);
  const value = current[column.key];
  const before = previous ? previous[column.key] : null;
  const change = describeChange({
    current: value,
    previous: previous ? before : undefined,
    format: info.format,
    better: info.better,
  });
  const raw = metricChange(value, before);
  const changeText =
    raw.delta === null
      ? "—"
      : raw.delta === 0
        ? "No change"
        : `${raw.delta > 0 ? "+" : "−"}${formatMetricValue(Math.abs(raw.delta), info.format)}${
            raw.percent !== null ? ` (${Math.abs(Math.round(raw.percent))}%)` : ""
          }`;

  return (
    <span
      id={id}
      role="tooltip"
      className={cn(
        "pointer-events-none absolute bottom-[calc(100%+8px)] z-20 w-[196px] rounded-xl bg-popover px-3 py-2.5 text-left text-xs text-popover-foreground shadow-popover backdrop-blur-xl",
        index === 0
          ? "left-0"
          : index === COLUMNS.length - 1
            ? "right-0"
            : "left-1/2 -translate-x-1/2",
      )}
    >
      <span className="block text-[13px] font-bold">{column.label}</span>
      <span className="mt-1.5 flex justify-between gap-2">
        <span className="truncate font-semibold text-primary">{currentLabel}</span>
        <span className="font-bold tabular-nums">{formatMetricValue(value, info.format)}</span>
      </span>
      {previous && previousLabel && (
        <>
          <span className="mt-0.5 flex justify-between gap-2">
            <span className="truncate text-muted-foreground">{previousLabel}</span>
            <span className="tabular-nums">{formatMetricValue(before, info.format)}</span>
          </span>
          <span className="mt-1.5 flex justify-between gap-2 border-t border-separator pt-1.5">
            <span className="text-muted-foreground">Change</span>
            <span className={cn("font-bold tabular-nums", CHANGE_TONE_CLASS[change.tone])}>
              {changeText}
            </span>
          </span>
        </>
      )}
      {column.related && (
        <span
          className={cn(
            "mt-0.5 flex justify-between gap-2",
            !previous && "mt-1.5 border-t border-separator pt-1.5",
          )}
        >
          <span className="truncate text-muted-foreground">{metricInfo(column.related).label}</span>
          <span className="tabular-nums">
            {formatMetricValue(current[column.related], metricInfo(column.related).format)}
          </span>
        </span>
      )}
    </span>
  );
}
