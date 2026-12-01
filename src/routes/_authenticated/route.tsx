import {
  createFileRoute,
  Outlet,
  redirect,
  Link,
  useNavigate,
  useRouterState,
} from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LogOut, UserRound, Menu, PanelLeftClose, PanelLeftOpen, Plus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile } from "@/features/management/queries";
import { useRealtimeSync } from "@/features/data-sync";
import { Button } from "@/components/ui/button";
import { ROLE_LABEL, amDisplayName } from "@/lib/am";
import { AppNavigation } from "@/components/app/app-navigation";
import { canAccess, canWrite } from "@/features/management/access-control";
import { GlobalSearch } from "@/components/app/global-search";
import { UserAvatar } from "@/components/app/user-avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/app/notification-bell";
import { ThemeToggle } from "@/components/app/theme-toggle";
import type { AuthExitReason } from "@/lib/auth-access";
import { cn } from "@/lib/utils";

const NAVIGATION_COLLAPSED_KEY = "ms-navigation.collapsed.v1";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    const expired = { to: "/auth", search: { reason: "session-expired" as AuthExitReason } };
    // No stored session (first visit, signed out): plain sign-in screen, no message.
    // A stored session that can't be refreshed or that the server rejects did expire.
    const { data: stored, error: storedError } = await supabase.auth.getSession();
    if (!stored.session) throw redirect(storedError ? expired : { to: "/auth" });

    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect(expired);

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_active")
      .eq("id", data.user.id)
      .maybeSingle();

    if (!profileError && !profile?.is_active) {
      context.queryClient.clear();
      await supabase.auth.signOut({ scope: "local" });
      throw redirect({
        to: "/auth",
        search: { reason: profile ? "deactivated" : "access-denied" },
      });
    }

    return { user: data.user };
  },
  component: AuthedLayout,
});

function readCollapsedNavigation() {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(NAVIGATION_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function AuthedLayout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: profile } = useCurrentProfile();
  // Other tabs and users' changes refresh every screen without a reload.
  useRealtimeSync(profile?.is_active === true);
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(readCollapsedNavigation);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const profileName = amDisplayName(profile);
  const avatarName = profileName === "Unassigned" ? "Account" : profileName;
  const profileRole = profile?.role ? ROLE_LABEL[profile.role] : "Account";
  const canViewPortfolio = canAccess(profile?.role, "portfolio.view");
  // Same rule as the Overview: writers who can see the portfolio may add clients.
  const canAddClient = canWrite(profile?.role) && canViewPortfolio;

  useEffect(() => {
    if (profile?.is_active !== false) return;

    let active = true;
    async function removeInactiveSession() {
      await queryClient.cancelQueries();
      queryClient.clear();
      await supabase.auth.signOut({ scope: "local" });
      if (active) {
        navigate({ to: "/auth", search: { reason: "deactivated" }, replace: true });
      }
    }
    void removeInactiveSession();

    return () => {
      active = false;
    };
  }, [navigate, profile?.is_active, queryClient]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      queryClient.clear();
      navigate({ to: "/auth", replace: true });
    });

    return () => data.subscription.unsubscribe();
  }, [navigate, queryClient]);

  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!navOpen) return;

    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNavOpen(false);
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [navOpen]);

  function toggleDesktopNavigation() {
    setNavCollapsed((collapsed) => {
      const next = !collapsed;
      try {
        window.localStorage.setItem(NAVIGATION_COLLAPSED_KEY, String(next));
      } catch {
        // The layout still works if browser storage is unavailable.
      }
      return next;
    });
  }

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="flex min-h-screen bg-background">
      <aside
        aria-label="Sidebar"
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r-[0.5px] border-sidebar-border bg-sidebar backdrop-blur-[30px] backdrop-saturate-150 transition-[width] duration-200 lg:flex",
          navCollapsed ? "w-[68px]" : "w-[244px]",
        )}
      >
        <div className={cn("pt-3.5 pb-2", navCollapsed ? "px-2" : "px-3")}>
          <HomeButton collapsed={navCollapsed} />
        </div>

        <div
          className={cn("min-h-0 flex-1 overflow-y-auto pt-3 pb-4", navCollapsed ? "px-2" : "px-3")}
        >
          <AppNavigation
            pathname={pathname}
            role={profile?.role}
            userId={profile?.id}
            collapsed={navCollapsed}
          />
        </div>

        <div className={cn("flex p-2", navCollapsed ? "justify-center" : "justify-end")}>
          <button
            type="button"
            onClick={toggleDesktopNavigation}
            aria-label={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={navCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="grid size-8 place-items-center rounded-[7px] text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring focus-visible:outline-none"
          >
            {navCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-[env(safe-area-inset-top,0px)] z-30 bg-background/80 backdrop-blur-xl backdrop-saturate-150">
          <div className="mx-auto flex h-[60px] w-full max-w-[1440px] items-center gap-2 px-4 sm:gap-3 sm:px-8 lg:px-10">
            <button
              type="button"
              onClick={() => setNavOpen(true)}
              aria-label="Open navigation"
              aria-expanded={navOpen}
              aria-controls="mobile-navigation"
              className="-ml-1.5 grid size-8 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-fill focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none lg:hidden"
            >
              <Menu className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </button>

            <GlobalSearch enabled={canViewPortfolio} className="flex-1 sm:max-w-[440px]" />

            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
              {canAddClient && (
                <Button asChild className="max-sm:size-8 max-sm:px-0">
                  <Link to="/clients/new" aria-label="Add client">
                    <Plus className="sm:hidden" strokeWidth={2.25} aria-hidden="true" />
                    <span className="hidden sm:inline">Add client</span>
                  </Link>
                </Button>
              )}
              <ThemeToggle />
              <NotificationBell />
              <AccountMenu
                name={profileName}
                role={profileRole}
                avatarName={avatarName}
                avatarUrl={profile?.avatar_url ?? null}
                onSignOut={() => void signOut()}
              />
            </div>
          </div>
        </header>

        {navOpen && (
          <div
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="fixed inset-0 z-40 lg:hidden"
          >
            <button
              type="button"
              aria-label="Close navigation"
              tabIndex={-1}
              onClick={() => setNavOpen(false)}
              className="absolute inset-0 bg-black/25 backdrop-blur-[2px] dark:bg-black/50"
            />
            <aside className="relative flex h-full w-[min(288px,86vw)] flex-col bg-background/90 shadow-popover backdrop-blur-[30px] backdrop-saturate-150">
              <div className="flex items-center justify-between gap-2 px-3 pt-3.5 pb-2">
                <HomeButton collapsed={false} onNavigate={() => setNavOpen(false)} />
                <button
                  type="button"
                  autoFocus
                  onClick={() => setNavOpen(false)}
                  aria-label="Close navigation"
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-fill text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6">
                <AppNavigation
                  pathname={pathname}
                  role={profile?.role}
                  userId={profile?.id}
                  onNavigate={() => setNavOpen(false)}
                />
              </div>
            </aside>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-4 pt-3 pb-12 sm:px-8 sm:pt-4 lg:px-10">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/**
 * Home button: the Media Scaling mark plus the "MEDIA SCALING" lockup
 * (Montserrat 800, the only Montserrat in the UI) over "Media Buying Hub".
 * Collapsed, only the mark shows. Links to Today, the landing screen.
 */
function HomeButton({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <Link
      to="/today"
      onClick={onNavigate}
      aria-label="Media Scaling, Media Buying Hub: Today"
      title={collapsed ? "Today" : undefined}
      className={cn(
        "flex min-w-0 items-center rounded-lg text-sidebar-foreground transition-colors hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-sidebar-ring focus-visible:outline-none",
        collapsed ? "mx-auto size-11 justify-center" : "gap-2.5 px-2 py-1.5",
      )}
    >
      <img
        src="/brand/media-scaling-mark.png"
        alt=""
        width={28}
        height={28}
        className="size-7 shrink-0 object-contain"
      />
      {!collapsed && (
        <span className="flex min-w-0 flex-col leading-[1.15]">
          <span className="truncate font-display text-[13px] font-extrabold tracking-[0.02em]">
            MEDIA SCALING
          </span>
          <span className="truncate text-[11px] text-sidebar-muted">Media Buying Hub</span>
        </span>
      )}
    </Link>
  );
}

/** Avatar button that opens the account menu: profile and password, and sign out. */
function AccountMenu({
  name,
  role,
  avatarName,
  avatarUrl,
  onSignOut,
}: {
  name: string;
  role: string;
  avatarName: string;
  avatarUrl: string | null;
  onSignOut: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account: ${name}`}
          title={name}
          className="ml-0.5 grid size-8 shrink-0 place-items-center rounded-full transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none data-[state=open]:ring-[3px] data-[state=open]:ring-ring"
        >
          <UserAvatar name={avatarName} src={avatarUrl} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="py-1.5 font-normal">
          <span className="block truncate text-[13px] font-semibold text-foreground">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{role}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/account">
            <UserRound /> Account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onSignOut}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
