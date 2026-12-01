import { Link } from "@tanstack/react-router";
import {
  isNavigationItemActive,
  navigationLabel,
  visibleNavigation,
  type NavigationItem,
  type NavTarget,
} from "@/components/app/app-navigation-config";
import { cn } from "@/lib/utils";
import { canAccess } from "@/features/management/access-control";
import type { UserRole } from "@/lib/am";

function NavigationLink({
  item,
  to,
  label,
  pathname,
  collapsed,
  onNavigate,
}: {
  item: NavigationItem;
  to: NavTarget;
  label: string;
  pathname: string;
  collapsed: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  const ItemIcon = item.icon;
  const active = isNavigationItemActive(pathname, item);

  return (
    <Link
      to={to}
      onClick={onNavigate}
      aria-label={collapsed ? label : undefined}
      aria-current={active ? "page" : undefined}
      title={collapsed ? label : undefined}
      className={cn(
        "flex items-center rounded-[7px] text-[13px] transition-colors focus-visible:ring-[3px] focus-visible:ring-sidebar-ring focus-visible:outline-none",
        collapsed ? "mx-auto size-9 justify-center" : "h-[30px] gap-2.5 px-2.5",
        active
          ? "bg-sidebar-primary font-semibold text-sidebar-primary-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent",
      )}
    >
      <ItemIcon
        className={cn(
          "h-4 w-4 shrink-0",
          active ? "text-sidebar-primary-foreground" : "text-primary",
        )}
        strokeWidth={1.6}
        aria-hidden="true"
      />
      {!collapsed && <span className="truncate">{label}</span>}
    </Link>
  );
}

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
  const sections = visibleNavigation((capability) => canAccess(role, capability));

  return (
    <nav aria-label="Main navigation" className="flex min-h-full flex-col">
      <div className={cn("flex flex-col", collapsed ? "gap-1" : "gap-px")}>
        {sections.map(({ item, to }) => (
          <NavigationLink
            key={item.id}
            item={item}
            to={to}
            label={navigationLabel(item, hasTeamAccess)}
            pathname={pathname}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        ))}
      </div>
    </nav>
  );
}
