import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ellipsis, Trash2, UserX } from "lucide-react";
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
import {
  ClientSetup,
  ClientTestSlots,
  operationsKeys,
  useClientSetupChecks,
  useClientTestSlots,
} from "@/features/operations";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/app/chip";
import { EmptyState } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { StageBar } from "@/components/app/progress-bars";
import { phaseTone, toneClass } from "@/components/app/status-tone";
import { ClientAssignmentHistory } from "@/components/client/client-assignment-history";
import { ClientForm } from "@/components/client/client-form";
import { ClientPerformance } from "@/components/client/client-performance";
import { DELIVERY_STAGE_COUNT, amDisplayName, stageNumber } from "@/lib/am";
import { formatDate } from "@/lib/format";

type ClientSection = "summary" | "assets" | "ad-tests" | "performance" | "activity";

const SECTIONS: Array<[ClientSection, string]> = [
  ["summary", "Summary"],
  ["assets", "Assets"],
  ["ad-tests", "Ad tests"],
  ["performance", "Performance"],
  ["activity", "Activity"],
];

export const Route = createFileRoute("/_authenticated/clients/$clientId")({
  head: () => ({
    meta: [
      { title: "Client | Media Buying Hub" },
      {
        name: "description",
        content: "Client summary, delivery stage, assets, ad tests, performance and activity.",
      },
      { property: "og:title", content: "Client | Media Buying Hub" },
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
  const [activeSection, setActiveSection] = useState<ClientSection>("summary");

  const clientQuery = useClient(clientId);
  const assetsQuery = useClientSetupChecks(clientId);
  const testsQuery = useClientTestSlots(clientId);

  if (clientQuery.isPending)
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading client">
        <div className="h-56 animate-pulse rounded-[22px] bg-ink" />
        <div className="h-96 animate-pulse rounded-xl border border-border bg-card" />
      </div>
    );
  if (clientQuery.error || !clientQuery.data)
    return (
      <section className="rounded-xl border border-border bg-card">
        <EmptyState
          icon={UserX}
          title="Client not found"
          description="It may have been deleted, or it belongs to another Client Partner's portfolio."
          action={
            <Button asChild variant="outline">
              <Link to="/clients">Back to clients</Link>
            </Button>
          }
        />
      </section>
    );

  const client = clientQuery.data;
  const clientStatus = clientStatusFor(clientStatuses, client.status_id, client.status);
  const cpName = amDisplayName(
    (accountManagers ?? []).find((accountManager) => accountManager.id === client.assigned_am_id),
  );
  const stage = stageNumber(client.phase);
  const assets = assetsQuery.data ?? [];
  const approved = assets.filter((asset) => asset.status === "Approved").length;
  const notApproved = assets.filter((asset) => asset.status === "Not approved").length;
  const tests = testsQuery.data ?? [];
  const liveTests = tests.filter((test) => test.status === "Live").length;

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
      <Link
        to="/clients"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Clients
      </Link>

      <PageBand
        eyebrow={`Client · CP ${cpName}`}
        title={client.business || client.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {client.business && <span className="text-white/80">{client.name}</span>}
            <Chip tone={clientStatusTone(clientStatus?.color)}>
              {clientStatus?.name ?? client.status}
            </Chip>
            <Chip tone={toneClass[phaseTone[client.phase]]}>{client.phase}</Chip>
            {client.offer && <Chip tone={toneClass.blue}>{client.offer}</Chip>}
          </span>
        }
        actions={
          profile?.is_manager && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Client actions"
                  className="rounded-lg border border-white/20 p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <Ellipsis className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  onSelect={() => void removeClient()}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 /> Delete client
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
        stats={[
          {
            label: "Stage",
            value: stage ? `${stage}/${DELIVERY_STAGE_COUNT}` : "Paused",
            hint: client.phase,
          },
          {
            label: "Assets approved",
            value: `${approved}/${assets.length || 9}`,
            hint: notApproved > 0 ? `${notApproved} not approved` : "of 9 assets",
          },
          { label: "Ad tests", value: String(tests.length), hint: `${liveTests} live` },
          { label: "Last update", value: formatDate(client.last_update), hint: cpName },
        ]}
      >
        <div className="border-t border-ink-line px-5 py-4 sm:px-7 [&_.bg-muted]:bg-white/12 [&_.text-muted-foreground]:text-ink-muted">
          <StageBar phase={client.phase} stage={stage} />
          {client.next_step?.trim() && (
            <p className="mt-2.5 text-sm text-white/85">
              <span className="font-mono text-[11px] tracking-[0.12em] text-ink-muted uppercase">
                Next step ·{" "}
              </span>
              {client.next_step}
            </p>
          )}
        </div>
      </PageBand>

      <Tabs
        value={activeSection}
        onValueChange={(value) => setActiveSection(value as ClientSection)}
        className="space-y-5"
      >
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <TabsList aria-label="Client sections">
            {SECTIONS.map(([value, label]) => (
              <TabsTrigger key={value} value={value}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="summary" className="mt-0">
          <ClientForm client={client} />
        </TabsContent>
        <TabsContent value="assets" className="mt-0">
          <ClientSetup clientId={clientId} />
        </TabsContent>
        <TabsContent value="ad-tests" className="mt-0">
          <ClientTestSlots clientId={clientId} />
        </TabsContent>
        <TabsContent value="performance" className="mt-0">
          <ClientPerformance clientId={clientId} />
        </TabsContent>
        <TabsContent value="activity" className="mt-0">
          <ClientAssignmentHistory clientId={clientId} accountManagers={accountManagers ?? []} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
