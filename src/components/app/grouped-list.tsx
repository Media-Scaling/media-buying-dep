import {
  cloneElement,
  isValidElement,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

/**
 * iOS grouped inset list: a rounded surface whose rows are separated by
 * hairlines (inset past the avatar when rows have one).
 */
export function GroupedList({ className, children, ...props }: HTMLAttributes<HTMLUListElement>) {
  return (
    <ul
      className={cn(
        "overflow-hidden rounded-xl bg-card shadow-card [&>li+li]:border-t [&>li+li]:border-separator",
        className,
      )}
      {...props}
    >
      {children}
    </ul>
  );
}

const rowClass =
  "flex min-h-[52px] w-full items-center gap-3.5 px-4 py-2.5 text-left text-foreground transition-colors focus-visible:bg-accent focus-visible:outline-none";
const interactiveRowClass = "cursor-pointer hover:bg-accent active:bg-fill";

/**
 * One row: optional leading avatar/icon, title and subtitle, a trailing slot
 * (chip, value) and the › chevron for rows that navigate.
 *
 * Pass `asChild` with a single link or button element (e.g. a router
 * `<Link to=... />` with no children) to make the whole row interactive; the
 * row content is rendered inside it.
 */
export function GroupedListRow({
  title,
  subtitle,
  leading,
  trailing,
  chevron,
  asChild = false,
  children,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Defaults to true when the row is interactive (asChild). */
  chevron?: boolean;
  asChild?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const showChevron = chevron ?? asChild;
  const content = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{title}</span>
        {subtitle && (
          <span className="mt-px block truncate text-xs text-muted-foreground">{subtitle}</span>
        )}
      </span>
      {trailing && <span className="flex shrink-0 items-center gap-2">{trailing}</span>}
      {showChevron && <Chevron />}
    </>
  );

  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{ className?: string; children?: ReactNode }>;
    return (
      <li>
        {cloneElement(
          child,
          { className: cn(rowClass, interactiveRowClass, child.props.className, className) },
          content,
        )}
      </li>
    );
  }

  return (
    <li className={cn(rowClass, className)}>
      {content}
      {children}
    </li>
  );
}

/** The trailing › of a navigating row (#c7c7cc light). */
export function Chevron({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      width="8"
      height="14"
      viewBox="0 0 8 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("shrink-0 text-chevron", className)}
    >
      <path d="M1 1l6 6-6 6" />
    </svg>
  );
}

const AVATAR_TINTS = ["#2356d9", "#6e3cc8", "#0a6fb8", "#1b7f3b", "#c2410c"] as const;

function initialsOf(name: string) {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const first = words[0]?.[0] ?? "?";
  const second = words[1]?.[0] ?? words[0]?.[1] ?? "";
  return (first + second).toUpperCase();
}

function tintFor(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length];
}

/**
 * 32px rounded-square avatar with initials on a stable brand tint (same name,
 * same color). Decorative: the row title already names the client.
 */
export function InitialsAvatar({
  name,
  size = 32,
  className,
}: {
  name: string;
  size?: 32 | 44;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: tintFor(name) }}
      className={cn(
        "grid shrink-0 place-items-center font-bold text-white",
        size === 44 ? "size-11 rounded-[11px] text-[15px]" : "size-8 rounded-lg text-xs",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
