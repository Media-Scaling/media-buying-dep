import {
  BarChart3,
  CalendarCheck,
  FlaskConical,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import { canAccess, canWrite, type Capability } from "../../features/management/access-control.ts";
import type { UserRole } from "../../lib/am.ts";

export type NavTarget =
  | "/today"
  | "/pipeline"
  | "/clients"
  | "/setup"
  | "/clients/new"
  | "/test-slots"
  | "/dashboard"
  | "/reports"
  | "/team-performance"
  | "/team"
  | "/stage-requirements"
  | "/client-statuses"
  | "/client-lists";

export type NavigationEntryId = "today" | "clients" | "ad-tests" | "reports" | "settings";

/** One screen in the sidebar: a top-level link or a submenu entry. */
export type NavigationLink = {
  label: string;
  to: NavTarget;
  /** The capability its route guard checks. */
  capability: Capability;
  /** The route also turns away read-only roles (viewer), like Add client. */
  write?: boolean;
  /** Other exact paths that belong to this screen (e.g. the CSV import under Add client). */
  alsoActiveOn?: string[];
  /** Also active on its sub-paths (e.g. /clients/:id under All clients). */
  matchSubPaths?: boolean;
};

export type NavigationLeaf = NavigationLink & {
  kind: "link";
  id: NavigationEntryId;
  icon: LucideIcon;
};

export type NavigationGroup = {
  kind: "group";
  id: NavigationEntryId;
  label: string;
  icon: LucideIcon;
  /** Submenu entries, in sidebar order. */
  children: NavigationLink[];
};

export type NavigationEntry = NavigationLeaf | NavigationGroup;

/** Answers whether the current user may open a screen. */
export type NavigationAccess = (link: Pick<NavigationLink, "capability" | "write">) => boolean;

// Approved sidebar (C21, 2026-12-01): menus with submenus replace the F5 tab
// bars. Every screen keeps its own URL, so old links still work. The Queue
// (/operation) is retired and redirects to Today.
export const NAVIGATION: NavigationEntry[] = [
  {
    kind: "link",
    id: "today",
    label: "Today",
    icon: CalendarCheck,
    to: "/today",
    capability: "portfolio.view",
  },
  {
    kind: "group",
    id: "clients",
    label: "Clients",
    icon: Users,
    children: [
      { label: "Pipeline", to: "/pipeline", capability: "portfolio.view" },
      { label: "All clients", to: "/clients", capability: "portfolio.view", matchSubPaths: true },
      { label: "Requirements", to: "/setup", capability: "setup.view" },
      {
        label: "Add client",
        to: "/clients/new",
        capability: "portfolio.view",
        write: true,
        alsoActiveOn: ["/clients/import"],
      },
    ],
  },
  {
    kind: "link",
    id: "ad-tests",
    label: "Ad tests",
    icon: FlaskConical,
    to: "/test-slots",
    capability: "test_slots.view",
  },
  {
    kind: "group",
    id: "reports",
    label: "Reports",
    icon: BarChart3,
    children: [
      { label: "Overview", to: "/dashboard", capability: "dashboard.view" },
      { label: "By client", to: "/reports", capability: "reports.portfolio" },
      { label: "By Client Partner", to: "/team-performance", capability: "reports.team" },
    ],
  },
  {
    kind: "group",
    id: "settings",
    label: "Settings",
    icon: Settings,
    children: [
      { label: "Team & access", to: "/team", capability: "team.manage" },
      { label: "Stage requirements", to: "/stage-requirements", capability: "process.manage" },
      { label: "Client statuses", to: "/client-statuses", capability: "process.manage" },
      { label: "Client lists", to: "/client-lists", capability: "process.manage" },
    ],
  },
];

/** Access check for a role: the route capability, plus write access where the route needs it. */
export function roleAccess(role: UserRole | null | undefined): NavigationAccess {
  return (link) => canAccess(role, link.capability) && (!link.write || canWrite(role));
}

/** Every screen of the sidebar with the entry it sits in (leaves are their own entry). */
export function navigationLinks(): ActiveNavigation[] {
  return NAVIGATION.flatMap((entry): ActiveNavigation[] =>
    entry.kind === "link"
      ? [{ entry, link: entry }]
      : entry.children.map((link) => ({ entry, link })),
  );
}

export type ActiveNavigation = { entry: NavigationEntry; link: NavigationLink };

/**
 * The sidebar screen of a path. Exact matches (a screen's own path or one of
 * its `alsoActiveOn` paths) win over sub-path matches, so /clients/new is Add
 * client while /clients/123 is All clients.
 */
export function getActiveNavigation(pathname: string): ActiveNavigation | null {
  const links = navigationLinks();
  const exact = links.find(
    ({ link }) => link.to === pathname || (link.alsoActiveOn ?? []).includes(pathname),
  );
  if (exact) return exact;
  return links.find(({ link }) => link.matchSubPaths && pathname.startsWith(`${link.to}/`)) ?? null;
}

export function isLinkActive(pathname: string, link: NavigationLink) {
  return getActiveNavigation(pathname)?.link === link;
}

export function getNavigationEntry(id: NavigationEntryId) {
  const entry = NAVIGATION.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`Unknown navigation entry: ${id}`);
  return entry;
}

export type VisibleNavigationEntry =
  | { kind: "link"; entry: NavigationLeaf }
  | { kind: "group"; entry: NavigationGroup; children: NavigationLink[] };

/** Sidebar entries the user can open. A menu with no visible submenu entry is hidden. */
export function visibleNavigation(can: NavigationAccess): VisibleNavigationEntry[] {
  return NAVIGATION.flatMap((entry): VisibleNavigationEntry[] => {
    if (entry.kind === "link") return can(entry) ? [{ kind: "link", entry }] : [];
    const children = entry.children.filter((link) => can(link));
    return children.length > 0 ? [{ kind: "group", entry, children }] : [];
  });
}
