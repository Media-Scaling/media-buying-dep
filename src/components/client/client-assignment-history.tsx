import { History } from "lucide-react";
import { EmptyState } from "@/components/app/empty-state";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { useTeam } from "@/features/management/queries";
import { useClientAssignmentHistory } from "@/features/portfolio/queries";
import {
  adTestRunEventTitle,
  changeEventTitle,
  type ClientActivityEvent,
} from "@/features/portfolio/assignment-history";
import type { AccountManager } from "@/lib/am";
import { amDisplayName } from "@/lib/am";
import { formatDateTime } from "@/lib/format";

function eventDescription(event: ClientActivityEvent, amName: (id: string | null) => string) {
  switch (event.eventType) {
    case "client.assignment_baseline":
      return `Initial assignment recorded for ${amName(event.assignedAmId)}`;
    case "client.assigned":
      return `Assigned to ${amName(event.assignedAmId)}`;
    case "client.reassigned":
      return `Reassigned from ${amName(event.previousAmId)} to ${amName(event.assignedAmId)}`;
    case "client.unassigned":
      return `Unassigned from ${amName(event.previousAmId)}`;
    case "client.status_automatically_changed":
      return `Status automatically changed from ${event.previousStatusName ?? "previous status"} to ${event.statusName ?? "new status"}`;
    case "client.created":
    case "asset.updated":
    case "requirement.updated":
    case "client.updated":
    case "client.phase_changed":
      return changeEventTitle(event);
    case "ad_test_run.started":
    case "ad_test_run.updated":
    case "ad_test_run.deleted":
      return adTestRunEventTitle(event);
  }
}

function reasonLabel(reason: string | null) {
  switch (reason) {
    case "first_checklist_task_completed":
      return "First checklist task completed";
    case "actual_launch_recorded":
      return "Actual launch recorded";
    case "migration_reconciliation":
      return "Existing account reconciled with lifecycle rules";
    case "status_assignment_reconciled":
      return "Assigned status reconciled with existing client progress";
    default:
      return reason;
  }
}

export function ClientAssignmentHistory({
  clientId,
  accountManagers,
}: {
  clientId: string;
  accountManagers: AccountManager[];
}) {
  const { data, isLoading, error, refetch, isFetching } = useClientAssignmentHistory(clientId);
  const events = data ?? [];
  // Everyone who can act on a client (Client Partners and former users included).
  const { data: team } = useTeam();
  const amById = new Map([...(team ?? []), ...accountManagers].map((am) => [am.id, am]));
  const amName = (id: string | null) => {
    if (!id) return "Unassigned";
    const accountManager = amById.get(id);
    return accountManager ? amDisplayName(accountManager) : "Former or unavailable user";
  };

  return (
    <div className="space-y-3">
      <div>
        <SectionTitle title="Activity history" />
        <p className="mt-1 text-xs text-muted-foreground">
          Immutable database record of every change to this client, its requirements and ad tests
          (who, what, old → new), newest first.
        </p>
      </div>

      <div className="rounded-xl bg-card shadow-card">
        {(isLoading || error) && (
          <div className="p-4">
            <QueryFeedback
              error={Boolean(error)}
              loadingLabel="Loading..."
              errorLabel="Activity history couldn't be loaded."
              onRetry={() => void refetch()}
              retrying={isFetching}
            />
          </div>
        )}
        {!isLoading && !error && events.length === 0 && (
          <EmptyState
            compact
            icon={History}
            title="No tracked activity recorded for this client."
          />
        )}
        {events.length > 0 && (
          <ol className="divide-y divide-separator">
            {events.map((event) => (
              <li key={event.id} className="flex min-h-11 gap-3 px-4 py-2.5">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{eventDescription(event, amName)}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {event.actorId ? `By ${amName(event.actorId)}` : "System"}
                    {event.viaClaude && " via Claude"}
                    {" · "}
                    {formatDateTime(event.createdAt)}
                  </p>
                  {"changes" in event && event.changes.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {event.changes.map((change) => (
                        <li key={change.field} className="break-words">
                          {change.label}: {change.from} → {change.to}
                        </li>
                      ))}
                    </ul>
                  )}
                  {"reason" in event && event.reason && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Reason: {reasonLabel(event.reason)}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
