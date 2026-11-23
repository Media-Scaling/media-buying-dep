import type { ReactNode } from "react";

/**
 * Status chip used in lists, tables and detail pages: a small pill with a
 * tinted background and strong text in the same hue.
 *
 * `tone` comes from each domain's visual map (see status-tone.ts). Without a
 * tone the chip is neutral, which is right for categories.
 */
export function Chip({ children, tone }: { children: ReactNode; tone?: string | undefined }) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 truncate rounded-full px-2.5 py-0.5 text-xs leading-5 font-semibold whitespace-nowrap ${
        tone ?? "bg-grey-soft text-grey"
      }`}
    >
      {children}
    </span>
  );
}
