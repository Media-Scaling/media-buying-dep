import { Link } from "@tanstack/react-router";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getActiveNavigation,
  roleAccess,
  visibleNavigation,
  type NavigationEntryId,
  type NavigationGroup,
  type NavigationLink,
} from "@/components/app/app-navigation-config";
import { cn } from "@/lib/utils";
import type { UserRole } from "@/lib/am";

const OPEN_MENUS_KEY = "ms-navigation.open-menus.v1";

/** Menus the user left open, per user and browser. Empty when storage is unavailable. */
function readOpenMenus(userId: string | null | undefined): NavigationEntryId[] {
  if (typeof window === "undefined" || !userId) return [];
  try {
    const stored = JSON.parse(window.localStorage.getItem(`${OPEN_MENUS_KEY}:${userId}`) ?? "[]");
    return Array.isArray(stored)
      ? stored.filter((id): id is NavigationEntryId => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function writeOpenMenus(userId: string | null | undefined, ids: readonly NavigationEntryId[]) {
  if (!userId) return;
  try {
    window.localStorage.setItem(`${OPEN_MENUS_KEY}:${userId}`, JSON.stringify(ids));
  } catch {
    // The sidebar still works if browser storage is unavailable.
  }
}

const itemFocus =
  "focus-visible:ring-[3px] focus-visible:ring-sidebar-ring focus-visible:outline-none";

function EntryIcon({ icon: Icon, active }: { icon: LucideIcon; active: boolean }) {
  return (
    <Icon
      className={cn(
        "h-4 w-4 shrink-0",
        active ? "text-sidebar-primary-foreground" : "text-primary",
      )}
      strokeWidth={1.6}
      aria-hidden="true"
    />
  );
}

/** A top-level link (Today, Ad tests), or a whole menu while the sidebar is collapsed to icons. */
function TopLink({
  to,
  label,
  icon,
  active,
  collapsed,
  onNavigate,
}: {
  to: NavigationLink["to"];
  label: string;
  icon: LucideIcon;
  active: boolean;
  collapsed: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <Link
      to={to}
      onClick={onNavigate}
      aria-label={collapsed ? label : undefined}
      aria-current={active ? "page" : undefined}
      title={collapsed ? label : undefined}
      className={cn(
        "flex items-center rounded-[7px] text-[13px] transition-colors",
        itemFocus,
        collapsed ? "mx-auto size-9 justify-center" : "h-[30px] gap-2.5 px-2.5",
        active
          ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent",
      )}
    >
      <EntryIcon icon={icon} active={active} />
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
}

/** A menu: a button that opens and closes its submenu, then one link per screen. */
function MenuGroup({
  group,
  items,
  activeLink,
  open,
  onToggle,
  onNavigate,
}: {
  group: NavigationGroup;
  items: NavigationLink[];
  activeLink: NavigationLink | null;
  open: boolean;
  onToggle: () => void;
  onNavigate?: (() => void) | undefined;
}) {
  const listId = `navigation-menu-${group.id}`;
  const containsActive = activeLink !== null && items.includes(activeLink);

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={listId}
        className={cn(
          "flex h-[30px] w-full items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13px] text-sidebar-foreground transition-colors hover:bg-sidebar-accent",
          itemFocus,
          containsActive && "font-semibold",
        )}
      >
        <EntryIcon icon={group.icon} active={false} />
        <span className="truncate">{group.label}</span>
        <ChevronRight
          aria-hidden="true"
          strokeWidth={2}
          className={cn(
            "ml-auto h-3.5 w-3.5 shrink-0 text-sidebar-muted transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
      <ul
        id={listId}
        hidden={!open}
        className="mt-px mb-1 ml-[17px] flex flex-col gap-px border-l-[0.5px] border-sidebar-border pl-1.5"
      >
        {items.map((link) => {
          const active = link === activeLink;
          return (
            <li key={link.to}>
              <Link
                to={link.to}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-[28px] items-center rounded-[7px] px-2.5 text-[13px] transition-colors",
                  itemFocus,
                  active
                    ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground"
                    : "text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground",
                )}
              >
                <span className="truncate">{link.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Sidebar tree (C21): Today, menus with submenus and Ad tests, each screen
 * shown only to roles that can open it. Menus open and close on click and
 * remember their state per user; the menu of the current screen opens on its
 * own. Collapsed to icons, a menu links to its current or first screen.
 */
export function AppNavigation({
  pathname,
  role,
  userId,
  collapsed = false,
  onNavigate,
}: {
  pathname: string;
  role: UserRole | null | undefined;
  userId?: string | null | undefined;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const entries = visibleNavigation(roleAccess(role));
  const active = getActiveNavigation(pathname);
  const activeLink = active?.link ?? null;
  const activeGroupId = active?.entry.kind === "group" ? active.entry.id : null;
  const [openMenus, setOpenMenus] = useState<NavigationEntryId[]>(() => readOpenMenus(userId));

  // The profile (and so the user id) can arrive after the first render.
  useEffect(() => {
    setOpenMenus(readOpenMenus(userId));
  }, [userId]);

  // The menu of the current screen is always opened when the user lands on it.
  useEffect(() => {
    if (!activeGroupId) return;
    setOpenMenus((current) => {
      if (current.includes(activeGroupId)) return current;
      const next = [...current, activeGroupId];
      writeOpenMenus(userId, next);
      return next;
    });
  }, [activeGroupId, userId]);

  function toggleMenu(id: NavigationEntryId) {
    setOpenMenus((current) => {
      const next = current.includes(id)
        ? current.filter((openId) => openId !== id)
        : [...current, id];
      writeOpenMenus(userId, next);
      return next;
    });
  }

  return (
    <nav aria-label="Main navigation" className="flex min-h-full flex-col">
      <div className={cn("flex flex-col", collapsed ? "gap-1" : "gap-px")}>
        {entries.map((visible) => {
          if (visible.kind === "link") {
            return (
              <TopLink
                key={visible.entry.id}
                to={visible.entry.to}
                label={visible.entry.label}
                icon={visible.entry.icon}
                active={activeLink === visible.entry}
                collapsed={collapsed}
                onNavigate={onNavigate}
              />
            );
          }
          const { entry, children } = visible;
          if (collapsed) {
            const current = children.find((link) => link === activeLink);
            const target = current ?? children[0]!;
            return (
              <TopLink
                key={entry.id}
                to={target.to}
                label={current ? `${entry.label}: ${current.label}` : entry.label}
                icon={entry.icon}
                active={Boolean(current)}
                collapsed
                onNavigate={onNavigate}
              />
            );
          }
          return (
            <MenuGroup
              key={entry.id}
              group={entry}
              items={children}
              activeLink={activeLink}
              open={openMenus.includes(entry.id)}
              onToggle={() => toggleMenu(entry.id)}
              onNavigate={onNavigate}
            />
          );
        })}
      </div>
    </nav>
  );
}
