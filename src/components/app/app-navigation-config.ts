import {
  BarChart3,
  Columns3,
  FlaskConical,
  LayoutDashboard,
  Settings,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Capability } from "@/features/management/access-control";

export type NavTarget =
  | "/dashboard"
  | "/pipeline"
  | "/operation"
  | "/clients"
  | "/setup"
  | "/test-slots"
  | "/reports"
  | "/team-performance"
  | "/team"
  | "/stage-requirements"
  | "/client-statuses"
  | "/client-lists";

export type NavigationSectionId =
  "overview" | "pipeline" | "clients" | "ad-tests" | "reports" | "settings";

/** One screen inside a sidebar section. Sections with two or more visible tabs show a tab bar. */
export type NavigationTab = {
  label: string;
  to: NavTarget;
  capability: Capability;
};

export type NavigationItem = {
  id: NavigationSectionId;
  label: string;
  /** Label shown to users without team access (Client Partners see their own portfolio). */
  portfolioLabel?: string;
  icon: LucideIcon;
  /** The screens of this section, in tab order. The sidebar links to the first one the user can open. */
  tabs: NavigationTab[];
  /** Other paths (and their sub-paths) that belong to this section without being a tab. */
  childPaths?: string[];
};

/** Answers whether the current user has a capability (usually `canAccess` bound to the role). */
export type CapabilityCheck = (capability: Capability) => boolean;

// Approved sidebar (F5, 2026-11-30): six flat sections. Secondary screens are
// tabs inside their section and keep their own URLs, so old links still work.
export const NAVIGATION: NavigationItem[] = [
  {
    id: "overview",
    label: "Overview",
    icon: LayoutDashboard,
    tabs: [{ label: "Overview", to: "/dashboard", capability: "dashboard.view" }],
  },
  {
    id: "pipeline",
    label: "Pipeline",
    icon: Columns3,
    tabs: [
      { label: "Board", to: "/pipeline", capability: "portfolio.view" },
      { label: "Queue", to: "/operation", capability: "operations.view" },
    ],
  },
  {
    id: "clients",
    label: "Clients",
    portfolioLabel: "My clients",
    icon: Users,
    tabs: [
      { label: "List", to: "/clients", capability: "portfolio.view" },
      { label: "Assets", to: "/setup", capability: "setup.view" },
    ],
    // Client detail, new client and the CSV import live under /clients.
    childPaths: ["/clients"],
  },
  {
    id: "ad-tests",
    label: "Ad tests",
    icon: FlaskConical,
    tabs: [{ label: "Ad tests", to: "/test-slots", capability: "test_slots.view" }],
  },
  {
    id: "reports",
    label: "Reports",
    icon: BarChart3,
    tabs: [
      { label: "Clients", to: "/reports", capability: "reports.portfolio" },
      { label: "Team", to: "/team-performance", capability: "reports.team" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: Settings,
    tabs: [
      { label: "Team & access", to: "/team", capability: "team.manage" },
      { label: "Stage requirements", to: "/stage-requirements", capability: "process.manage" },
      { label: "Client statuses", to: "/client-statuses", capability: "process.manage" },
      { label: "Client lists", to: "/client-lists", capability: "process.manage" },
    ],
  },
];

/** Client Partners (no team access) see "My clients"; the Media Buying team sees full names. */
export function navigationLabel(item: NavigationItem, hasTeamAccess: boolean) {
  return !hasTeamAccess && item.portfolioLabel ? item.portfolioLabel : item.label;
}

function isWithin(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** A tab is active only on its own screen. */
export function isTabActive(pathname: string, tab: NavigationTab) {
  return pathname === tab.to;
}

/** A section is active on any of its tabs and on its child paths. */
export function isNavigationItemActive(pathname: string, item: NavigationItem) {
  return (
    item.tabs.some((tab) => isTabActive(pathname, tab)) ||
    (item.childPaths ?? []).some((path) => isWithin(pathname, path))
  );
}

export function getActiveNavigation(pathname: string) {
  return NAVIGATION.find((item) => isNavigationItemActive(pathname, item)) ?? null;
}

export function getNavigationItem(id: NavigationSectionId) {
  const item = NAVIGATION.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`Unknown navigation section: ${id}`);
  return item;
}

/** The tabs of a section the user can open. */
export function visibleTabs(item: NavigationItem, can: CapabilityCheck) {
  return item.tabs.filter((tab) => can(tab.capability));
}

/** Sidebar sections the user can open, each linking to its first visible tab. */
export function visibleNavigation(can: CapabilityCheck) {
  return NAVIGATION.flatMap((item) => {
    const tabs = visibleTabs(item, can);
    const first = tabs[0];
    return first ? [{ item, tabs, to: first.to }] : [];
  });
}
