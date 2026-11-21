import {
  Activity,
  BarChart3,
  Cable,
  ChartNoAxesCombined,
  ClipboardList,
  FlaskConical,
  Inbox,
  LayoutDashboard,
  ListTodo,
  RadioTower,
  Shapes,
  ShieldCheck,
  Tags,
  Timer,
  TrendingUp,
  UserCog,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { Capability } from "@/features/management/access-control";

export type NavTarget =
  | "/dashboard"
  | "/notifications"
  | "/clients"
  | "/setup"
  | "/test-slots"
  | "/reports"
  | "/team-performance"
  | "/operation"
  | "/team"
  | "/client-statuses";

export type NavigationItem = {
  label: string;
  /** Label shown to users without team access (AMs see their own portfolio). */
  portfolioLabel?: string;
  icon: LucideIcon;
  to: NavTarget;
  capability?: Capability;
};

export type UpcomingNavigationItem = {
  label: string;
  icon: LucideIcon;
  comingSoon: true;
  capability?: Capability;
};

export type NavigationEntry = NavigationItem | UpcomingNavigationItem;

export type NavigationGroup = {
  id: string;
  label: string;
  capability?: Capability;
  /** Rendered as an expandable section (closed unless the current page is inside it). */
  collapsible?: boolean;
  items: NavigationItem[];
};

// Grouped by intent: what I do today, per-client delivery, numbers, catalog,
// and configuration. Every item has its own icon.
export const NAVIGATION_GROUPS: NavigationGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      {
        label: "Dashboard",
        to: "/dashboard",
        icon: LayoutDashboard,
        capability: "dashboard.view",
      },
      {
        label: "Action queue",
        portfolioLabel: "My queue",
        to: "/operation",
        icon: Inbox,
        capability: "operations.view",
      },
      {
        label: "Clients",
        portfolioLabel: "My clients",
        to: "/clients",
        icon: Users,
        capability: "portfolio.view",
      },
    ],
  },
  {
    id: "delivery",
    label: "Delivery",
    items: [
      { label: "Assets", to: "/setup", icon: Wrench, capability: "setup.view" },
      {
        label: "Ad tests",
        to: "/test-slots",
        icon: FlaskConical,
        capability: "test_slots.view",
      },
    ],
  },
  {
    id: "performance",
    label: "Performance",
    items: [
      { label: "Reports", to: "/reports", icon: BarChart3, capability: "reports.portfolio" },
      {
        label: "Team performance",
        to: "/team-performance",
        icon: TrendingUp,
        capability: "reports.team",
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    capability: "team.manage",
    collapsible: true,
    items: [
      { label: "Team", to: "/team", icon: UserCog, capability: "team.manage" },
      {
        label: "Client statuses",
        to: "/client-statuses",
        icon: Tags,
        capability: "process.manage",
      },
    ],
  },
];

/** Modules on the roadmap: shown together under one collapsed "Roadmap" entry. */
export const UPCOMING_NAVIGATION_ITEMS: UpcomingNavigationItem[] = [
  { label: "Client tasks", icon: ListTodo, comingSoon: true, capability: "commitments.view" },
  {
    label: "Media overview",
    icon: ChartNoAxesCombined,
    comingSoon: true,
    capability: "reports.portfolio",
  },
  { label: "Channels", icon: RadioTower, comingSoon: true, capability: "reports.portfolio" },
  { label: "Performance scores", icon: Activity, comingSoon: true, capability: "reports.team" },
  { label: "Deliverables", icon: ClipboardList, comingSoon: true, capability: "catalog.manage" },
  { label: "Roles and groups", icon: ShieldCheck, comingSoon: true, capability: "roles.manage" },
  { label: "Custom fields", icon: Shapes, comingSoon: true, capability: "process.manage" },
  { label: "SLA tracker", icon: Timer, comingSoon: true, capability: "team.manage" },
  { label: "Integrations", icon: Cable, comingSoon: true, capability: "roles.manage" },
];

export function isUpcomingNavigationItem(item: NavigationEntry): item is UpcomingNavigationItem {
  return "comingSoon" in item && item.comingSoon;
}

/** AMs (no team access) see "My queue" / "My clients"; managers see the full names. */
export function navigationLabel(item: NavigationItem, hasTeamAccess: boolean) {
  return !hasTeamAccess && item.portfolioLabel ? item.portfolioLabel : item.label;
}

export function isNavigationItemActive(pathname: string, to: NavTarget) {
  if (to === "/clients") return pathname === to || pathname.startsWith(`${to}/`);
  return pathname === to;
}

export function getActiveNavigation(pathname: string) {
  for (const group of NAVIGATION_GROUPS) {
    const item = group.items.find((candidate) => isNavigationItemActive(pathname, candidate.to));
    if (item) return { group, item };
  }

  return null;
}
