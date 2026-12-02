import type { ReactNode } from "react";
import { StatCard, StatGrid, type StatTone } from "@/components/app/stat-card";
import { cn } from "@/lib/utils";

export type BandStat = {
  label: string;
  value: string;
  hint?: string | undefined;
  tone?: StatTone | undefined;
};

type TitleProps = {
  eyebrow?: string | undefined;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
};

/**
 * Large title (34px/700) with an optional small caps line above, one line of
 * context and page actions on the right. Navigation between screens lives in
 * the sidebar only (C21).
 */
function LargeTitle({ eyebrow, title, description, actions }: TitleProps) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="mt-0.5 text-[28px] leading-[1.15] font-bold tracking-[-0.022em] break-words sm:text-[34px]">
          {title}
        </h1>
        {description && (
          <div className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</div>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/**
 * Opening of a main screen: the large-title header, a row of stat cards and an
 * optional surface card for extra context (children). Replaces the old dark
 * "ink" band; the props are unchanged so screens keep working.
 */
export function PageBand({
  eyebrow,
  title,
  description,
  actions,
  stats,
  children,
}: TitleProps & {
  stats?: BandStat[];
  children?: ReactNode;
}) {
  const count = stats?.length ?? 0;
  return (
    <section className="space-y-6">
      <LargeTitle eyebrow={eyebrow} title={title} description={description} actions={actions} />
      {stats && count > 0 && (
        <StatGrid count={count}>
          {stats.map((stat) => (
            <StatCard
              key={stat.label}
              label={stat.label}
              value={stat.value}
              hint={stat.hint}
              tone={stat.tone}
            />
          ))}
        </StatGrid>
      )}
      {children && <div className="rounded-xl bg-card p-4 shadow-card sm:p-5">{children}</div>}
    </section>
  );
}

/** Large-title header for secondary screens (settings, reports, ad tests). */
export function PageHeader(props: TitleProps) {
  return <LargeTitle {...props} />;
}

/**
 * Section title (22px/700) with an optional right-side slot. `eyebrow` is
 * accepted for compatibility but no longer shown: the Apple layout titles
 * sections with the heading alone.
 */
export function SectionTitle({
  title,
  aside,
  id,
}: {
  eyebrow?: string | undefined;
  title: string;
  aside?: ReactNode;
  /** Optional id on the heading, for a section's aria-labelledby. */
  id?: string | undefined;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2
        id={id}
        className="text-[19px] leading-tight font-bold tracking-[-0.015em] sm:text-[22px]"
      >
        {title}
      </h2>
      {aside}
    </div>
  );
}

/**
 * Card title (15px/600): the third and smallest heading level, used inside a
 * surface card or its header strip. Renders an h2 by default; pass `as="h3"`
 * when the card sits under a SectionTitle.
 */
export function CardTitle({
  children,
  as: Tag = "h2",
  className,
  id,
}: {
  children: ReactNode;
  as?: "h2" | "h3";
  className?: string | undefined;
  id?: string | undefined;
}) {
  return (
    <Tag
      id={id}
      className={cn("text-[15px] leading-snug font-semibold tracking-[-0.01em]", className)}
    >
      {children}
    </Tag>
  );
}
