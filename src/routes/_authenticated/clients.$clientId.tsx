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
import { ClientSetup, ClientTestSlots, operationsKeys } from "@/features/operations";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Chip } from "@/components/app/chip";
import { ClientAssignmentHistory } from "@/components/client/client-assignment-history";
import { ClientForm } from "@/components/client/client-form";
import { ClientOverview } from "@/components/client/client-overview";
import { ClientOperationalSummary } from "@/components/client/client-operational-summary";
import { ClientPerformance } from "@/components/client/client-performance";
import { amDisplayName } from "@/lib/am";

type ClientSection = "overview" | "setup" | "test-slots" | "performance" | "activity" | "settings";

export const Route = createFileRoute("/_authenticated/clients/$clientId")({
  head: () => ({
    meta: [
      { title: "Client detail | Media Buying Hub" },
      {
        name: "description",
        content: "Client data, delivery stage, asset checklist, ad tests and performance.",
      },
      { property: "og:title", content: "Client detail | Media Buying Hub" },
      { property: "og:description", content: "Client data and delivery stage." },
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

  if (clientQuery.isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>;
  if (clientQuery.error || !clientQuery.data)
    return <p className="text-sm text-destructive">Client not found.</p>;

  const client = clientQuery.data;
  const clientStatus = clientStatusFor(clientStatuses, client.status_id, client.status);
  const assignedAm = amDisplayName(
    (accountManagers ?? []).find((accountManager) => accountManager.id === client.assigned_am_id),
  );

  async function removeClient() {
    if (!window.confirm("Delete this client with its assets, ad tests and reports?")) return;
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
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {client.business ?? "No business set"} · {assignedAm}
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
              <Pencil /> Edit client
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

      <ClientOperationalSummary client={client} assignedAm={assignedAm} />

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
                    ["setup", "Assets"],
                    ["test-slots", "Ad tests"],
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
          <ClientOverview
            client={client}
            assignedAm={assignedAm}
            onOpenWorkspace={(section) => setActiveSection(section)}
            onOpenPerformance={() => setActiveSection("performance")}
            onOpenSettings={() => setActiveSection("settings")}
          />
        </TabsContent>

        <TabsContent value="setup" className="mt-0">
          <ClientSetup clientId={clientId} />
        </TabsContent>

        <TabsContent value="test-slots" className="mt-0">
          <ClientTestSlots clientId={clientId} />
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
