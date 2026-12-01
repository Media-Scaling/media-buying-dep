import { Link, useRouterState } from "@tanstack/react-router";
import {
  getNavigationItem,
  isTabActive,
  visibleTabs,
  type NavigationSectionId,
} from "@/components/app/app-navigation-config";
import { canAccess } from "@/features/management/access-control";
import { useCurrentProfile } from "@/features/management/queries";
import { cn } from "@/lib/utils";

/**
 * Tab bar that links between the screens of one sidebar section (F5). Each
 * tab is its own route, so it shows only the tabs the user can open and hides
 * itself when fewer than two remain. Same look as SegmentedControl; scrolls
 * sideways inside itself on narrow screens.
 */
export function SectionTabs({ section }: { section: NavigationSectionId }) {
  const { data: profile } = useCurrentProfile();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const item = getNavigationItem(section);
  const tabs = visibleTabs(item, (capability) => canAccess(profile?.role, capability));

  if (tabs.length < 2) return null;

  return (
    <nav
      aria-label={`${item.label} sections`}
      className="flex w-fit max-w-full overflow-x-auto rounded-[9px] bg-fill p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => {
        const active = isTabActive(pathname, tab);
        return (
          <Link
            key={tab.to}
            to={tab.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-7 shrink-0 items-center rounded-[7px] px-3.5 text-[13px] whitespace-nowrap text-foreground transition-[background-color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none",
              active ? "bg-segment font-semibold shadow-segment" : "font-medium hover:bg-fill",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
