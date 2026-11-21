import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type BandStat = {
  label: string;
  value: string;
  hint?: string | undefined;
};

/**
 * The dark opening band of a main screen: eyebrow, title, one line of context,
 * optional actions and a grid of stats separated by hairlines.
 */
export function PageBand({
  eyebrow,
  title,
  description,
  actions,
  stats,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  stats?: BandStat[];
  children?: ReactNode;
}) {
  const count = stats?.length ?? 0;
  return (
    <section className="overflow-hidden rounded-[22px] bg-ink text-ink-foreground shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-6 pb-5 sm:px-7 sm:pt-7">
        <div className="min-w-0">
          <p className="font-mono text-[11px] font-medium tracking-[0.14em] text-[#8fb0ff] uppercase">
            {eyebrow}
          </p>
          <h1 className="mt-2 text-[28px] leading-[1.1] font-extrabold tracking-[-0.02em] sm:text-[36px]">
            {title}
          </h1>
          {description && <p className="mt-2 max-w-2xl text-sm text-ink-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {stats && count > 0 && (
        <dl
          className={cn(
            "grid grid-cols-2 border-t border-ink-line",
            count >= 5 ? "md:grid-cols-5" : count === 3 ? "md:grid-cols-3" : "md:grid-cols-4",
          )}
        >
          {stats.map((stat, index) => (
            <div
              key={stat.label}
              className={cn(
                "border-ink-line px-5 py-4 sm:px-7",
                index % 2 === 1 && "border-l",
                index >= 2 && "border-t md:border-t-0",
                index > 0 && "md:border-l",
                count % 2 === 1 && index === count - 1 && "col-span-2 md:col-span-1",
              )}
            >
              <dt className="font-mono text-[11px] tracking-[0.12em] text-ink-muted uppercase">
                {stat.label}
              </dt>
              <dd className="mt-1.5 text-[32px] leading-none font-bold tabular-nums">
                {stat.value}
              </dd>
              {stat.hint && <p className="mt-1.5 text-xs text-ink-muted">{stat.hint}</p>}
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}

/** Light page header for secondary screens (settings, reports, ad tests). */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-1.5 text-[26px] leading-tight font-extrabold tracking-[-0.02em] sm:text-[30px]">
          {title}
        </h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Card section title: mono eyebrow + h2 + optional right-side slot. */
export function SectionTitle({
  eyebrow,
  title,
  aside,
}: {
  eyebrow?: string;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 className="mt-1 text-lg leading-tight font-extrabold tracking-[-0.015em] sm:text-[22px]">
          {title}
        </h2>
      </div>
      {aside}
    </div>
  );
}
