import { useMemo } from "react";
import { QueryFeedback } from "@/components/app/query-feedback";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { useAmOperationOverview, useClientOverview } from "@/features/portfolio/queries";
import { AccountOperationQueue } from "@/features/operations/components/account-operation-queue";
import { TeamOperationOverview } from "@/features/operations/components/team-operation-overview";

export function OperationPage() {
  const profileQuery = useCurrentProfile();
  const profile = profileQuery.data;
  const isManager = Boolean(profile?.is_manager);
  const amQuery = useAmOperationOverview(isManager);
  const riskQuery = useClientOverview();
  const accountManagersQuery = useAccountManagers(isManager);

  const risks = useMemo(() => {
    const available = riskQuery.data ?? [];
    if (!profile || isManager) return available;
    return available.filter((row) => row.assigned_am_id === profile.id);
  }, [isManager, profile, riskQuery.data]);

  const isLoading =
    profileQuery.isPending ||
    riskQuery.isPending ||
    (isManager && (amQuery.isPending || accountManagersQuery.isPending));
  const isError =
    profileQuery.isError ||
    riskQuery.isError ||
    (isManager && (amQuery.isError || accountManagersQuery.isError));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] leading-[1.15] font-bold tracking-[-0.022em] sm:text-[34px]">
          {isManager ? "Company operations" : "My accounts"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {isManager
            ? "Prioritize accounts, compare workload, and monitor delivery across the whole team."
            : "See what needs your attention today and move each account to its next milestone."}
        </p>
      </div>

      {(isLoading || isError) && (
        <QueryFeedback
          error={isError}
          loadingLabel="Loading operation..."
          errorLabel="Couldn't load operation data. Account counts and progress are unavailable."
          onRetry={() => {
            void profileQuery.refetch();
            void amQuery.refetch();
            void riskQuery.refetch();
            void accountManagersQuery.refetch();
          }}
          retrying={
            profileQuery.isFetching ||
            amQuery.isFetching ||
            riskQuery.isFetching ||
            accountManagersQuery.isFetching
          }
        />
      )}

      {!isLoading && !isError && (
        <>
          <AccountOperationQueue
            risks={risks}
            accountManagers={accountManagersQuery.data ?? []}
            isManager={isManager}
          />
          {isManager && (
            <TeamOperationOverview
              rows={amQuery.data ?? []}
              accountManagers={accountManagersQuery.data ?? []}
            />
          )}
        </>
      )}
    </div>
  );
}
