import {
  BarChart3,
  Columns3,
  FlaskConical,
  LayoutDashboard,
  LayoutGrid,
  ListOrdered,
  Tags,
  Upload,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Capability } from "@/features/management/access-control";

export type NavTarget =
  | "/dashboard"
  | "/pipeline"
  | "/notifications"
  | "/clients"
  | "/clients/import"
  | "/setup"
  | "/test-slots"
  | "/reports"
  | "/team"
  | "/client-statuses"
  | "/client-lists";

export type NavigationItem = {
  label: string;
  /** Label shown to users without team access (Client Partners see their own portfolio). */
  portfolioLabel?: string;
  icon: LucideIcon;
  to: NavTarget;
  capability?: Capability;
};

export type NavigationGroup = {
  id: string;
  label: string;
  capability?: Capability;
  /** Rendered as an expandable section (closed unless the current page is inside it). */
  collapsible?: boolean;
  items: NavigationItem[];
};

// Approved navigation for the Media Buying team: the four priority screens,
// the media-buying tools and the settings. The action queue and team
// performance routes still exist but are not listed.
export const NAVIGATION_GROUPS: NavigationGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      {
        label: "Overview",
        to: "/dashboard",
        icon: LayoutDashboard,
        capability: "dashboard.view",
      },
      { label: "Pipeline", to: "/pipeline", icon: Columns3, capability: "portfolio.view" },
      {
        label: "Clients",
        portfolioLabel: "My clients",
        to: "/clients",
        icon: Users,
        capability: "portfolio.view",
      },
      { label: "Assets", to: "/setup", icon: LayoutGrid, capability: "setup.view" },
    ],
  },
  {
    id: "media-buying",
    label: "Media buying",
    items: [
      {
        label: "Ad tests",
        to: "/test-slots",
        icon: FlaskConical,
        capability: "test_slots.view",
      },
      { label: "Reports", to: "/reports", icon: BarChart3, capability: "reports.portfolio" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    capability: "team.manage",
    collapsible: true,
    items: [
      { label: "Team & access", to: "/team", icon: UserCog, capability: "team.manage" },
      {
        label: "Client statuses",
        to: "/client-statuses",
        icon: Tags,
        capability: "process.manage",
      },
      {
        label: "Partners & niches",
        to: "/client-lists",
        icon: ListOrdered,
        capability: "process.manage",
      },
      { label: "Import", to: "/clients/import", icon: Upload, capability: "portfolio.import" },
    ],
  },
];

/** Client Partners (no team access) see "My clients"; the Media Buying team sees full names. */
export function navigationLabel(item: NavigationItem, hasTeamAccess: boolean) {
  return !hasTeamAccess && item.portfolioLabel ? item.portfolioLabel : item.label;
}

export function isNavigationItemActive(pathname: string, to: NavTarget) {
  if (to === "/clients") {
    if (pathname === "/clients/import" || pathname.startsWith("/clients/import/")) return false;
    return pathname === to || pathname.startsWith(`${to}/`);
  }
  return pathname === to;
}

export function getActiveNavigation(pathname: string) {
  for (const group of NAVIGATION_GROUPS) {
    const item = group.items.find((candidate) => isNavigationItemActive(pathname, candidate.to));
    if (item) return { group, item };
  }

  return null;
}
