import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import {
  markAllNotificationsRead,
  markNotificationRead,
  useNotifications,
  useUnreadNotificationCount,
} from "@/features/notifications/queries";
import { notificationKeys } from "@/features/notifications/query-keys";
import { useClientsData, useOverdueLaunches } from "@/features/portfolio/queries";
import { overdueLaunchText, type OverdueLaunch } from "@/features/portfolio/launch-model";
import { businessDate } from "@/lib/business-calendar";
import { formatDateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications | Media Buying Hub" },
      {
        name: "description",
        content: "Overdue ads launches, assignment notifications and operational updates.",
      },
    ],
  }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const queryClient = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { data: notifications, isLoading, error } = useNotifications(unreadOnly);
  const { data: unreadCount = 0 } = useUnreadNotificationCount();
  const { data: clientsData } = useClientsData();
  const overdueQuery = useOverdueLaunches();
  const overdueLaunches = overdueQuery.data ?? [];

  const clientsById = useMemo(
    () => new Map((clientsData ?? []).map(({ client }) => [client.id, client])),
    [clientsData],
  );

  async function refreshNotifications() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: notificationKeys.lists() }),
      queryClient.invalidateQueries({ queryKey: notificationKeys.unreadCount() }),
    ]);
  }

  const markRead = useMutation({
    mutationFn: markNotificationRead,
    onSuccess: refreshNotifications,
  });
  const markAllRead = useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: refreshNotifications,
  });
  const mutationError = markRead.error ?? markAllRead.error;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Account assignments and operational updates for your portfolio."
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={unreadCount === 0 || markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
          >
            <CheckCheck className="h-4 w-4" />
            Mark all as read
          </Button>
        }
      />

      <OverdueLaunches
        items={overdueLaunches}
        error={overdueQuery.isError}
        onRetry={() => void overdueQuery.refetch()}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={unreadOnly ? "outline" : "default"}
          size="sm"
          onClick={() => setUnreadOnly(false)}
        >
          All
        </Button>
        <Button
          variant={unreadOnly ? "default" : "outline"}
          size="sm"
          onClick={() => setUnreadOnly(true)}
        >
          Unread{unreadCount > 0 ? ` (${unreadCount})` : ""}
        </Button>
      </div>

      {(error || mutationError) && (
        <p
          role="alert"
          className="rounded-xl bg-destructive-soft p-4 text-sm font-medium text-destructive"
        >
          {error ? "Notifications couldn't be loaded." : "Notification status couldn't be updated."}
        </p>
      )}

      <div className="overflow-hidden rounded-xl bg-card shadow-card">
        {isLoading && (
          <div className="p-4">
            <QueryFeedback
              error={false}
              loadingLabel="Loading..."
              errorLabel=""
              onRetry={() => undefined}
            />
          </div>
        )}
        {!isLoading && !error && notifications?.length === 0 && (
          <EmptyState
            icon={Bell}
            title={unreadOnly ? "You're all caught up" : "No notifications yet"}
            description="New client assignments will appear here."
          />
        )}
        {(notifications?.length ?? 0) > 0 && (
          <ol className="divide-y divide-separator">
            {notifications?.map((notification) => {
              const client = notification.client_id
                ? clientsById.get(notification.client_id)
                : undefined;
              const isUnread = notification.read_at === null;

              return (
                <li
                  key={notification.id}
                  className={`flex min-h-11 flex-col gap-3 px-4 py-2.5 sm:flex-row sm:items-center ${
                    isUnread ? "bg-primary/[0.04]" : ""
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      isUnread ? "bg-primary" : "bg-muted-foreground/30"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">{notification.title}</p>
                      {isUnread && (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          New
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {client ? `Client: ${client.name}` : notification.body}
                    </p>
                    {!client && notification.client_id && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        This client is no longer available in your portfolio.
                      </p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      {formatDateTime(notification.created_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 pl-5 sm:pl-0">
                    {client && notification.client_id ? (
                      <Button asChild size="sm" variant={isUnread ? "default" : "outline"}>
                        <Link
                          to="/clients/$clientId"
                          params={{ clientId: notification.client_id }}
                          onClick={() => {
                            if (isUnread) markRead.mutate(notification.id);
                          }}
                        >
                          Open client
                        </Link>
                      </Button>
                    ) : (
                      isUnread && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={markRead.isPending}
                          onClick={() => markRead.mutate(notification.id)}
                        >
                          Mark as read
                        </Button>
                      )
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

/**
 * Overdue ads launches of the signed-in Media Buyer (my_overdue_launches, 0024).
 * Computed on read: no read state, an item goes away when the client launches,
 * its date moves or it is paused or churned. Hidden when there is none, so
 * other roles never see the section.
 */
function OverdueLaunches({
  items,
  error,
  onRetry,
}: {
  items: OverdueLaunch[];
  error: boolean;
  onRetry: () => void;
}) {
  const today = businessDate();
  if (error) {
    return (
      <p
        role="alert"
        className="rounded-xl bg-destructive-soft p-4 text-sm font-medium text-destructive"
      >
        Overdue ads launches couldn't be loaded.{" "}
        <button
          type="button"
          onClick={onRetry}
          className="font-semibold underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
        >
          Try again
        </button>
      </p>
    );
  }
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="overdue-launches-title" className="space-y-2">
      <h2 id="overdue-launches-title" className="text-[15px] font-semibold">
        Overdue ads launches
        <span className="ml-1.5 text-sm font-normal text-muted-foreground tabular-nums">
          {items.length}
        </span>
      </h2>
      <ol className="divide-y divide-separator overflow-hidden rounded-xl bg-card shadow-card">
        {items.map((item) => {
          const text = overdueLaunchText(item, today);
          return (
            <li key={item.client_id}>
              <Link
                to="/clients/$clientId"
                params={{ clientId: item.client_id }}
                className="flex min-h-11 items-start gap-3 px-4 py-2.5 transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-2 shrink-0 rounded-full bg-warning"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{text.title}</span>
                  {text.body && (
                    <span className="mt-0.5 block text-sm text-muted-foreground">{text.body}</span>
                  )}
                </span>
                <span className="shrink-0 self-center text-[13px] font-medium text-primary">
                  Open client
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
