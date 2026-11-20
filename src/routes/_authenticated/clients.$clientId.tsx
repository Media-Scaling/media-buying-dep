import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview, useClient } from "@/features/portfolio/queries";
import {
  clientStatusFor,
  clientStatusTone,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { useClientChecklist } from "@/features/process/queries";
import {
  ClientSetup,
  ClientTestSlots,
  operationalStage,
  operationsKeys,
} from "@/features/operations";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import { ClientChecklist } from "@/components/client/client-checklist";
import { ClientAssignmentHistory } from "@/components/client/client-assignment-history";
import { ClientCommitments } from "@/components/client/client-commitments";
import { ClientForm } from "@/components/client/client-form";
import { ClientOverview } from "@/components/client/client-overview";
import { ClientOperationalSummary } from "@/components/client/client-operational-summary";
import { ClientPerformance } from "@/components/client/client-performance";
import { ClientProducts } from "@/components/client/client-products";
import {
  amDisplayName,
  countedChecklistItems,
  nextChecklistItem,
  pct,
  priorityTone,
} from "@/lib/am";

type ClientSection =
  | "overview"
  | "checklist"
  | "products"
  | "setup"
  | "test-slots"
  | "commitments"
  | "performance"
  | "activity"
  | "settings";

export const Route = createFileRoute("/_authenticated/clients/$clientId")({
  head: () => ({
    meta: [
      { title: "Client detail | Media Buying Hub" },
      {
        name: "description",
        content: "Client data and a configurable onboarding checklist with per-item notes.",
      },
      { property: "og:title", content: "Client detail | Media Buying Hub" },
      { property: "og:description", content: "Client data and onboarding checklist." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  component: ClientDetailPage,
});

function ClientDetailPage() {
  const { clientId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: clientStatuses } = useClientStatuses();
  const [activeSection, setActiveSection] = useState<ClientSection>("overview");

  const clientQuery = useClient(clientId);
  const checklistQuery = useClientChecklist(clientId);

  if (clientQuery.isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>;
  if (clientQuery.error || !clientQuery.data)
    return <p className="text-sm text-destructive">Client not found.</p>;

  const client = clientQuery.data;
  const clientStatus = clientStatusFor(clientStatuses, client.status_id, client.status);
  const checklistItems = checklistQuery.data?.items ?? [];
  const template = checklistQuery.data?.template ?? [];
  const assignedAm = amDisplayName(
    (accountManagers ?? []).find((accountManager) => accountManager.id === client.assigned_am_id),
  );
  // Tasks removed for this client only do not count toward progress.
  const removedTemplateIds = new Set(
    checklistItems.filter((item) => item.excluded_at).map((item) => item.template_item_id),
  );
  const countedTemplate = template.filter((item) => !removedTemplateIds.has(item.id));
  const completedChecklistItems = countedChecklistItems(checklistItems).filter(
    (item) => item.status === "Feito",
  ).length;
  const currentChecklistItem = nextChecklistItem(template, checklistItems);
  const checklistUnavailable = checklistQuery.isPending || checklistQuery.isError;
  const stage =
    client.status === "Sleeping"
      ? (clientStatus?.name ?? client.status)
      : operationalStage({
          status: client.status,
          stageKey: currentChecklistItem?.operational_stage_key,
          done: completedChecklistItems,
          total: countedTemplate.length,
        });

  async function removeClient() {
    if (!window.confirm("Delete this client and their entire checklist?")) return;
    const ok = await runWrite(supabase.from("clients").delete().eq("id", clientId), {
      error: "Couldn't delete this client",
      success: "Client deleted",
    });
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.setupSummary() });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.testSlotSummary() });
    await invalidatePortfolioOverview(queryClient);
    navigate({ to: "/clients" });
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            to="/clients"
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            ← Clients
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="mr-1 truncate text-2xl font-semibold tracking-[-0.025em]">
              {client.name}
            </h1>
            <Chip tone={clientStatusTone(clientStatus?.color)}>
              {clientStatus?.name ?? client.status}
            </Chip>
            <Chip tone={priorityTone[client.priority]}>{client.priority}</Chip>
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {client.primary_product_name ?? "Unassigned product"} · {assignedAm}
          </p>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Client actions"
              className="rounded-lg border border-border bg-card p-2 text-muted-foreground shadow-sm transition-colors hover:bg-accent hover:text-foreground"
            >
              <Ellipsis className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onSelect={() => setActiveSection("settings")}>
              <Pencil /> Manage account
            </DropdownMenuItem>
            {profile?.is_manager && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => void removeClient()}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 /> Delete client
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {checklistUnavailable ? (
        <QueryFeedback
          error={checklistQuery.isError}
          loadingLabel="Loading account progress..."
          errorLabel="Couldn't load the checklist. The account stage and progress are unavailable."
          onRetry={() => void checklistQuery.refetch()}
          retrying={checklistQuery.isFetching}
        />
      ) : (
        <ClientOperationalSummary
          client={client}
          stage={stage}
          currentTask={
            client.status === "Sleeping" ? null : (currentChecklistItem?.item_text ?? null)
          }
          assignedAm={assignedAm}
        />
      )}

      <Tabs
        value={activeSection}
        onValueChange={(value) => setActiveSection(value as ClientSection)}
        className="space-y-5"
      >
        {activeSection !== "settings" && (
          <div className="overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="flex min-w-max items-center">
              <TabsList className="h-auto justify-start gap-1 rounded-none bg-transparent p-0">
                {(
                  [
                    ["overview", "Overview"],
                    ["checklist", "Checklist"],
                    ["products", "Products"],
                    ["setup", "Setup"],
                    ["test-slots", "Test slots"],
                    ["commitments", "Commitments"],
                    ["performance", "Performance"],
                    ["activity", "Activity"],
                  ] as const
                ).map(([value, label]) => (
                  <TabsTrigger
                    key={value}
                    value={value}
                    className="rounded-none border-b-2 border-transparent px-3 py-3 text-xs font-medium shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none"
                  >
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </div>
        )}

        <TabsContent value="overview" className="mt-0">
          {!checklistUnavailable && (
            <ClientOverview
              client={client}
              template={template}
              checklistItems={checklistItems}
              assignedAm={assignedAm}
              onOpenWorkspace={(section) => setActiveSection(section)}
              onOpenPerformance={() => setActiveSection("performance")}
              onOpenSettings={() => setActiveSection("settings")}
            />
          )}
        </TabsContent>

        <TabsContent value="checklist" className="mt-0">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Checklist</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Track the client onboarding process.
                </p>
              </div>
              {!checklistUnavailable && (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {completedChecklistItems} of {countedTemplate.length} completed ·{" "}
                  {pct(completedChecklistItems, countedTemplate.length)}%
                </span>
              )}
            </div>
            <ClientChecklist clientId={clientId} />
          </div>
        </TabsContent>

        <TabsContent value="products" className="mt-0">
          <ClientProducts clientId={clientId} canManage={Boolean(profile?.is_manager)} />
        </TabsContent>

        <TabsContent value="setup" className="mt-0">
          <ClientSetup clientId={clientId} />
        </TabsContent>

        <TabsContent value="test-slots" className="mt-0">
          <ClientTestSlots clientId={clientId} />
        </TabsContent>

        <TabsContent value="commitments" className="mt-0">
          <ClientCommitments clientId={clientId} />
        </TabsContent>

        <TabsContent value="performance" className="mt-0">
          <ClientPerformance clientId={clientId} />
        </TabsContent>
        <TabsContent value="activity" className="mt-0">
          <ClientAssignmentHistory clientId={clientId} accountManagers={accountManagers ?? []} />
        </TabsContent>
        <TabsContent value="settings" className="mt-0">
          <ClientForm client={client} onClose={() => setActiveSection("overview")} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
