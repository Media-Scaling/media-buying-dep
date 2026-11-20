import { Link } from "@tanstack/react-router";
import { ChevronDown, Map as RoadmapIcon } from "lucide-react";
import { useState } from "react";
import {
  isNavigationItemActive,
  navigationLabel,
  NAVIGATION_GROUPS,
  REFERENCE_NAVIGATION_ITEM,
  UPCOMING_NAVIGATION_ITEMS,
  type NavigationGroup,
  type NavigationItem,
} from "@/components/app/app-navigation-config";
import { cn } from "@/lib/utils";
import { canAccess } from "@/features/management/access-control";
import type { UserRole } from "@/lib/am";

const OPEN_GROUPS_STORAGE_KEY = "ms-navigation.open-groups.v1";

function readOpenGroups(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(OPEN_GROUPS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeOpenGroups(value: Record<string, boolean>) {
  try {
    window.localStorage.setItem(OPEN_GROUPS_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Per-viewer convenience only.
  }
}

function NavigationLink({
  item,
  label,
  pathname,
  collapsed,
  onNavigate,
}: {
  item: NavigationItem;
  label: string;
  pathname: string;
  collapsed: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  const ItemIcon = item.icon;
  const active = isNavigationItemActive(pathname, item.to);

  return (
    <Link
      to={item.to}
      onClick={onNavigate}
      aria-label={collapsed ? label : undefined}
      aria-current={active ? "page" : undefined}
      title={collapsed ? label : undefined}
      className={cn(
        "group flex h-9 items-center rounded-lg text-[13px] transition-colors",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
        active
          ? "bg-primary/10 font-semibold text-primary"
          : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
      )}
    >
      <ItemIcon className="h-4 w-4 shrink-0" strokeWidth={active ? 2.25 : 1.8} aria-hidden="true" />
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
}

const groupLabelClass =
  "px-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground";

export function AppNavigation({
  pathname,
  role,
  collapsed = false,
  onNavigate,
}: {
  pathname: string;
  role: UserRole | null | undefined;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const hasTeamAccess = canAccess(role, "team.manage");
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(readOpenGroups);
  const [roadmapOpen, setRoadmapOpen] = useState(false);

  const groups: NavigationGroup[] = NAVIGATION_GROUPS.filter(
    (group) => !group.capability || canAccess(role, group.capability),
  )
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.capability || canAccess(role, item.capability)),
    }))
    .filter((group) => group.items.length > 0);

  const upcoming = UPCOMING_NAVIGATION_ITEMS.filter(
    (item) => !item.capability || canAccess(role, item.capability),
  );

  function toggleGroup(groupId: string, isOpen: boolean) {
    const next = { ...openGroups, [groupId]: !isOpen };
    setOpenGroups(next);
    writeOpenGroups(next);
  }

  return (
    <nav aria-label="Main navigation" className="flex min-h-full flex-col">
      <div className={cn("flex flex-col", collapsed ? "gap-2" : "gap-[18px]")}>
        {groups.map((group, index) => {
          const containsActive = group.items.some((item) =>
            isNavigationItemActive(pathname, item.to),
          );
          // A collapsible group opens when the current page is inside it, and
          // otherwise remembers the viewer's last choice.
          const isOpen =
            collapsed || !group.collapsible || containsActive || Boolean(openGroups[group.id]);
          const listId = `nav-group-${group.id}`;

          return (
            <section key={group.id}>
              {collapsed ? (
                index > 0 && <div className="mx-auto mb-2 h-px w-7 bg-sidebar-border" />
              ) : group.collapsible ? (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id, isOpen)}
                  aria-expanded={isOpen}
                  aria-controls={listId}
                  disabled={containsActive}
                  className={cn(
                    groupLabelClass,
                    "mb-1.5 flex h-6 w-full items-center justify-between rounded-md transition-colors hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent",
                  )}
                >
                  <span>{group.label}</span>
                  <ChevronDown
                    className={cn("h-3.5 w-3.5 transition-transform", isOpen && "rotate-180")}
                    aria-hidden="true"
                  />
                </button>
              ) : (
                <p className={cn(groupLabelClass, "mb-1.5")}>{group.label}</p>
              )}
              {isOpen && (
                <div id={listId} className="space-y-0.5">
                  {group.items.map((item) => (
                    <NavigationLink
                      key={item.to}
                      item={item}
                      label={navigationLabel(item, hasTeamAccess)}
                      pathname={pathname}
                      collapsed={collapsed}
                      onNavigate={onNavigate}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div
        className={cn(
          "mt-auto space-y-0.5 border-t border-sidebar-border",
          collapsed ? "pt-3" : "pt-4",
        )}
      >
        <NavigationLink
          item={REFERENCE_NAVIGATION_ITEM}
          label={REFERENCE_NAVIGATION_ITEM.label}
          pathname={pathname}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />
        {upcoming.length > 0 &&
          (collapsed ? (
            <div
              title={`Roadmap: ${upcoming.map((item) => item.label).join(", ")}`}
              className="flex h-9 items-center justify-center rounded-lg text-muted-foreground"
            >
              <RoadmapIcon className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              <span className="sr-only">Roadmap: {upcoming.length} modules coming soon</span>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setRoadmapOpen((open) => !open)}
                aria-expanded={roadmapOpen}
                aria-controls="nav-roadmap"
                className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
              >
                <RoadmapIcon className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span className="flex-1">Roadmap</span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                  {upcoming.length} soon
                </span>
              </button>
              {roadmapOpen && (
                <ul
                  id="nav-roadmap"
                  className="ml-[26px] border-l border-sidebar-border pl-2 text-[12.5px] text-muted-foreground"
                >
                  {upcoming.map((item) => (
                    <li key={item.label} className="flex h-8 items-center px-2.5">
                      {item.label}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ))}
      </div>
    </nav>
  );
}
