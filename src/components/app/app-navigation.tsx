import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import {
  isNavigationItemActive,
  navigationLabel,
  NAVIGATION_GROUPS,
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
        "group relative flex h-9 items-center rounded-lg text-[13px] transition-colors focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2.5",
        active
          ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
          : "font-medium text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground",
      )}
    >
      {active && !collapsed && (
        <span
          aria-hidden="true"
          className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-[#6f9bff]"
        />
      )}
      <ItemIcon
        className={cn("h-4 w-4 shrink-0", active && "text-[#8fb0ff]")}
        strokeWidth={active ? 2.25 : 1.8}
        aria-hidden="true"
      />
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
}

const groupLabelClass =
  "px-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-sidebar-muted";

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

  const groups: NavigationGroup[] = NAVIGATION_GROUPS.filter(
    (group) => !group.capability || canAccess(role, group.capability),
  )
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.capability || canAccess(role, item.capability)),
    }))
    .filter((group) => group.items.length > 0);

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
                    "mb-1.5 flex h-6 w-full items-center justify-between rounded-md transition-colors hover:text-sidebar-foreground disabled:cursor-default disabled:hover:text-sidebar-muted",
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
    </nav>
  );
}
