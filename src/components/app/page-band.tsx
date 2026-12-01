import type { ReactNode } from "react";
import type { NavigationSectionId } from "@/components/app/app-navigation-config";
import { SectionTabs } from "@/components/app/section-tabs";
import { StatCard, StatGrid, type StatTone } from "@/components/app/stat-card";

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
  /** Sidebar section whose tab bar shows under the title (screens that are tabs of one section). */
  section?: NavigationSectionId | undefined;
};

/**
 * Large title (34px/700) with an optional small caps line above, one line of
 * context, page actions on the right and the section tab bar below.
 */
function LargeTitle({ eyebrow, title, description, actions, section }: TitleProps) {
  const header = (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="mt-0.5 text-[28px] leading-[1.15] font-bold tracking-[-0.022em] sm:text-[34px]">
          {title}
        </h1>
        {description && (
          <div className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</div>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
  if (!section) return header;
  return (
    <div className="space-y-4">
      {header}
      <SectionTabs section={section} />
    </div>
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
  section,
  stats,
  children,
}: TitleProps & {
  stats?: BandStat[];
  children?: ReactNode;
}) {
  const count = stats?.length ?? 0;
  return (
    <section className="space-y-5">
      <LargeTitle
        eyebrow={eyebrow}
        title={title}
        description={description}
        actions={actions}
        section={section}
      />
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
      {children && (
        <div className="rounded-xl bg-card px-4 py-4 shadow-card sm:px-5">{children}</div>
      )}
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
}: {
  eyebrow?: string | undefined;
  title: string;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="text-[19px] leading-tight font-bold tracking-[-0.015em] sm:text-[22px]">
        {title}
      </h2>
      {aside}
    </div>
  );
}
