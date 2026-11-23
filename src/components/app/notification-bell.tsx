import { Link } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useUnreadNotificationCount } from "@/features/notifications/queries";

export function NotificationBell() {
  const { data: unreadCount = 0 } = useUnreadNotificationCount();
  const label = unreadCount
    ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}`
    : "Notifications";

  return (
    <Link
      to="/notifications"
      aria-label={label}
      title={label}
      className="relative inline-flex size-8 items-center justify-center rounded-full text-foreground transition-colors hover:bg-fill focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
    >
      <Bell className="h-[17px] w-[17px]" strokeWidth={1.75} />
      {unreadCount > 0 && (
        <span className="absolute -top-0.5 -right-0.5 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground tabular-nums ring-2 ring-background">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </Link>
  );
}
