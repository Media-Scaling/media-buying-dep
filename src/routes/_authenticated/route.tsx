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
import { KeyRound, LogOut, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile } from "@/features/management/queries";
import { useRealtimeSync } from "@/features/data-sync";
import { Button } from "@/components/ui/button";
import { ROLE_LABEL, amDisplayName } from "@/lib/am";
import { AppNavigation } from "@/components/app/app-navigation";
import { getActiveNavigation, navigationLabel } from "@/components/app/app-navigation-config";
import { canAccess } from "@/features/management/access-control";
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
  const activeNavigation = getActiveNavigation(pathname);
  const profileName = amDisplayName(profile);
  const profileInitial = profileName === "Unassigned" ? "A" : profileName.charAt(0).toUpperCase();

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
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 lg:flex",
          navCollapsed ? "w-[68px]" : "w-[244px]",
        )}
      >
        <div
          className={cn(
            "flex h-16 items-center border-b border-sidebar-border",
            navCollapsed ? "justify-center px-2" : "px-4",
          )}
        >
          <Link
            to="/dashboard"
            aria-label="Media Scaling, Media Buying Hub"
            className={cn("flex min-w-0 items-center", navCollapsed ? "justify-center" : "gap-3")}
          >
            <BrandMark />
            {!navCollapsed && <BrandWordmark />}
          </Link>
        </div>

        <div
          className={cn("min-h-0 flex-1 overflow-y-auto", navCollapsed ? "px-2 py-4" : "px-3 py-5")}
        >
          <AppNavigation pathname={pathname} role={profile?.role} collapsed={navCollapsed} />
        </div>

        <div className="border-t border-sidebar-border p-2.5">
          <div className={cn("flex items-center", navCollapsed ? "flex-col gap-2" : "gap-2.5")}>
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-[#2356d9] text-xs font-bold text-white">
              {profileInitial}
            </div>
            {!navCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-sidebar-foreground">
                  {profileName}
                </p>
                <p className="truncate font-mono text-[10px] text-sidebar-muted">
                  {profile?.role ? ROLE_LABEL[profile.role] : "Account"}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={toggleDesktopNavigation}
              aria-label={navCollapsed ? "Expand navigation" : "Collapse navigation"}
              title={navCollapsed ? "Expand navigation" : "Collapse navigation"}
              className="rounded-md p-1.5 text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
            >
              {navCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-[env(safe-area-inset-top,0px)] z-20 border-b border-border bg-card/95 backdrop-blur">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => setNavOpen((open) => !open)}
              aria-label={navOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={navOpen}
              aria-controls="mobile-navigation"
              className="-ml-1 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:hidden"
            >
              {navOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            <Link
              to="/dashboard"
              className="flex min-w-0 items-center gap-2 text-sm font-extrabold tracking-[-0.02em] lg:hidden"
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-md bg-cta text-[9px] font-black text-white">
                MS
              </span>
              <span className="truncate">Media Buying Hub</span>
            </Link>

            {activeNavigation && (
              <div className="hidden min-w-0 items-center gap-2 font-mono text-[11px] tracking-[0.08em] uppercase lg:flex">
                <span className="text-muted-foreground">{activeNavigation.group.label}</span>
                <span className="text-muted-foreground/50">/</span>
                <span className="truncate font-medium text-foreground">
                  {navigationLabel(activeNavigation.item, canAccess(profile?.role, "team.manage"))}
                </span>
              </div>
            )}

            <div className="ml-auto flex items-center gap-1 sm:gap-2">
              <ThemeToggle />
              <NotificationBell />
              <Link
                to="/account"
                aria-label="Account security"
                title="Account security"
                className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <KeyRound className="h-4 w-4" />
              </Link>
              <Button variant="ghost" size="sm" onClick={signOut} className="gap-2 px-2 sm:px-3">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            </div>
          </div>
        </header>

        {navOpen && (
          <div id="mobile-navigation" className="fixed inset-0 top-14 z-30 lg:hidden">
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setNavOpen(false)}
              className="absolute inset-0 bg-[#070a12]/50 backdrop-blur-[1px]"
            />
            <aside className="relative flex h-full w-[min(300px,88vw)] flex-col border-r border-sidebar-border bg-sidebar shadow-xl">
              <div className="flex h-16 items-center gap-3 border-b border-sidebar-border px-4">
                <BrandMark />
                <BrandWordmark />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 py-5">
                <AppNavigation
                  pathname={pathname}
                  role={profile?.role}
                  onNavigate={() => setNavOpen(false)}
                />
              </div>
            </aside>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-4 py-5 sm:px-7 sm:py-7 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** Text mark on the navy sidebar: the brand gradient tile with "MS". */
function BrandMark() {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-cta text-[11px] font-black tracking-[-0.02em] text-white shadow-sm ring-1 ring-white/10">
      MS
    </span>
  );
}

/** "Media Scaling" / "Media Buying Hub" wordmark (always on the navy sidebar). */
function BrandWordmark() {
  return (
    <span className="min-w-0 leading-tight">
      <span className="block truncate text-sm font-extrabold tracking-[-0.02em] text-white">
        Media Scaling
      </span>
      <span className="block truncate font-mono text-[10px] tracking-[0.12em] text-[#8fb0ff] uppercase">
        Media Buying Hub
      </span>
    </span>
  );
}
