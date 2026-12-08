import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Tint of a stat card label. The label carries the color; the number stays in
 * the text color so it reads first. `critical` and `attention` also tint the
 * number because then the number itself is the problem (an overdue total).
 */
export type StatTone =
  "neutral" | "accent" | "violet" | "info" | "success" | "warning" | "attention" | "critical";

const labelTone: Record<StatTone, string> = {
  neutral: "text-muted-foreground",
  accent: "text-primary",
  violet: "text-violet",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  attention: "text-warning",
  critical: "text-destructive",
};

const valueTone: Partial<Record<StatTone, string>> = {
  attention: "text-warning",
  critical: "text-destructive",
};

/**
 * Apple-style metric card: label (13px/600), large number (34px/700,
 * tabular), one line of context and an optional footer under a hairline
 * (reserved for the period comparison of the next redesign step).
 */
export function StatCard({
  label,
  value,
  hint,
  tone = "neutral",
  footer,
  children,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: StatTone | undefined;
  footer?: ReactNode;
  /** Extra content between the hint and the footer (e.g. a sparkline). */
  children?: ReactNode;
  className?: string | undefined;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col rounded-xl bg-card px-4 pt-3.5 pb-4 shadow-card",
        className,
      )}
    >
      <p className={cn("truncate text-[13px] font-semibold", labelTone[tone])}>{label}</p>
      <p
        className={cn(
          "mt-2 truncate text-[28px] leading-[1.1] font-bold tracking-[-0.02em] tabular-nums sm:text-[34px]",
          valueTone[tone],
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>}
      {children}
      {footer && (
        // mt-auto keeps footers aligned across a row of cards of different heights.
        <div className="mt-auto pt-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 border-t border-separator pt-2.5 text-xs">
            {footer}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Responsive row of stat cards: 2 per row on phones, all in one row on desktop.
 * `className` can narrow the columns when the grid sits in a narrow column.
 */
export function StatGrid({
  children,
  count,
  className,
}: {
  children: ReactNode;
  count: number;
  className?: string | undefined;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3 sm:gap-3.5",
        count === 8
          ? "sm:grid-cols-4"
          : count === 6
            ? "sm:grid-cols-3 lg:grid-cols-6"
            : count >= 5
              ? "sm:grid-cols-3 lg:grid-cols-5"
              : count === 4
                ? "lg:grid-cols-4"
                : count === 3
                  ? "sm:grid-cols-3"
                  : "",
        // An odd last card spans the row on phones instead of leaving a gap.
        count % 2 === 1 && "[&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1",
        className,
      )}
    >
      {children}
    </div>
  );
}
