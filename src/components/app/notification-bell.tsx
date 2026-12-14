import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useUnreadNotificationCount } from "@/features/notifications/queries";
import { useOverdueLaunches } from "@/features/portfolio/queries";

/**
 * Header bell. The count is unread notifications plus the signed-in Media
 * Buyer's overdue ads launches (0024), which have no read state: they count until
 * the client launches or its date moves.
 */
export function NotificationBell() {
  const { data: unreadCount = 0 } = useUnreadNotificationCount();
  const { data: overdueLaunches } = useOverdueLaunches();
  const overdueCount = overdueLaunches?.length ?? 0;
  const count = unreadCount + overdueCount;
  const parts = [
    unreadCount ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}` : null,
    overdueCount ? `${overdueCount} overdue ads launch${overdueCount === 1 ? "" : "es"}` : null,
  ].filter(Boolean);
  const label = parts.length ? `Notifications: ${parts.join(", ")}` : "Notifications";

  return (
    <Link
      to="/notifications"
      aria-label={label}
      title={label}
      className="relative inline-flex size-8 items-center justify-center rounded-full text-foreground transition-colors hover:bg-fill focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
    >
      <Bell className="h-[17px] w-[17px]" strokeWidth={1.75} />
      {count > 0 && (
        <span className="absolute -top-0.5 -right-0.5 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground tabular-nums ring-2 ring-background">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}
