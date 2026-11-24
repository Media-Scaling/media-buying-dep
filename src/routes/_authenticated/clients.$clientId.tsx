import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Ellipsis, Trash2, UserX } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useAccountManagers, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useClient, useClientOverviewRow } from "@/features/portfolio/queries";
import { invalidateAfterWrite } from "@/features/data-sync";
import {
  clientStatusFor,
  clientStatusTone,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { ClientSetup, ClientTestSlots } from "@/features/operations";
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
import { DELIVERY_STAGE_COUNT, cpDisplayName } from "@/lib/am";
import { formatDate } from "@/lib/format";

type ClientSection = "summary" | "assets" | "ad-tests" | "performance" | "activity";

const SECTIONS: Array<[ClientSection, string]> = [
  ["summary", "Summary"],
  ["assets", "Assets"],
  ["ad-tests", "Ad tests"],
  ["performance", "Performance"],
  ["activity", "Activity"],
];

type ClientPageSearch = { section?: ClientSection; addReport?: 1 };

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
  // ?section=performance&addReport=1 opens a tab (and the new-report form) directly.
  validateSearch: (search: Record<string, unknown>): ClientPageSearch => {
    const out: ClientPageSearch = {};
    const section = SECTIONS.find(([value]) => value === search["section"]);
    if (section) out.section = section[0];
    if (search["addReport"] === 1 || search["addReport"] === "1" || search["addReport"] === true) {
      out.addReport = 1;
    }
    return out;
  },
  component: ClientDetailPage,
});

function ClientDetailPage() {
  const { clientId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const canWrite = useCanWrite();
  const { data: clientStatuses } = useClientStatuses();
  // Tab clicks stay local (no navigation, so no route guard round trip), but a
  // new navigation to this page (e.g. from the global search) applies its
  // ?section= even when the page is already mounted.
  const requestedSection: ClientSection =
    search.section ?? (search.addReport ? "performance" : "summary");
  const locationKey = useLocation({
    select: (location) => location.state.__TSR_key ?? location.href,
  });
  const [tab, setTab] = useState({ locationKey, section: requestedSection });
  let activeSection = tab.section;
  if (tab.locationKey !== locationKey) {
    setTab({ locationKey, section: requestedSection });
    activeSection = requestedSection;
  }
  function setActiveSection(section: ClientSection) {
    setTab({ locationKey, section });
  }

  const clientQuery = useClient(clientId);
  // Same cache entry as useClient: the client's canonical indicators.
  const overviewQuery = useClientOverviewRow(clientId);

  if (clientQuery.isPending)
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading client">
        <div className="h-9 w-64 animate-pulse rounded-lg bg-fill" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-[112px] animate-pulse rounded-xl bg-card shadow-card" />
          ))}
        </div>
        <div className="h-96 animate-pulse rounded-xl bg-card shadow-card" />
      </div>
    );
  if (clientQuery.error || !clientQuery.data)
    return (
      <section className="rounded-xl bg-card shadow-card">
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
  const overview = overviewQuery.data;
  const clientStatus = clientStatusFor(clientStatuses, client.status_id);
  const cpName = cpDisplayName(client.client_partner);
  const stage = overview?.stage_number ?? null;
  const approved = overview?.assets_done ?? 0;
  const assetsTotal = overview?.assets_total ?? 0;
  const notApproved = overview?.assets_not_approved ?? 0;
  const testsTotal = overview?.ad_tests_total ?? 0;
  const liveTests = overview?.ad_tests_live ?? 0;

  async function removeClient() {
    if (!window.confirm("Delete this client with its assets, ad tests and reports?")) return;
    const ok = await runWrite(supabase.from("clients").delete().eq("id", clientId), {
      error: "Couldn't delete this client",
      success: "Client deleted",
    });
    if (!ok) return;
    await invalidateAfterWrite(queryClient, "clients");
    navigate({ to: "/clients" });
  }

  return (
    <div className="space-y-5">
      <Link
        to="/clients"
        className="-ml-1 inline-flex items-center gap-0.5 rounded-md px-1 text-[13px] font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={2.25} /> Clients
      </Link>

      <PageBand
        eyebrow={`Client Partner · ${cpName}`}
        title={client.business || client.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {client.business && <span>{client.name}</span>}
            <Chip tone={clientStatusTone(clientStatus?.color)}>
              {clientStatus?.name ?? overview?.status_name}
            </Chip>
            <Chip tone={toneClass[phaseTone[client.phase]]}>{client.phase}</Chip>
            {client.offer && <Chip tone={toneClass.blue}>{client.offer}</Chip>}
          </span>
        }
        actions={
          canWrite &&
          profile?.is_manager && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="secondary" size="icon" aria-label="Client actions">
                  <Ellipsis />
                </Button>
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
            value: `${approved}/${assetsTotal}`,
            hint: notApproved > 0 ? `${notApproved} not approved` : "of 9 assets",
          },
          { label: "Ad tests", value: String(testsTotal), hint: `${liveTests} live` },
          { label: "Last update", value: formatDate(client.last_update), hint: cpName },
        ]}
      >
        <div>
          <p className="mb-2 text-xs font-semibold">
            {stage ? `Stage ${stage} of ${DELIVERY_STAGE_COUNT} · ${client.phase}` : "Paused"}
          </p>
          <StageBar phase={client.phase} stage={stage} showLabel={false} />
          {client.next_step?.trim() && (
            <div className="mt-3.5 rounded-lg bg-background px-3.5 py-3">
              <p className="text-xs font-semibold text-muted-foreground">Next step</p>
              <p className="mt-0.5 text-[13px]">{client.next_step}</p>
            </div>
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
          <ClientPerformance clientId={clientId} openOnLoad={Boolean(search.addReport)} />
        </TabsContent>
        <TabsContent value="activity" className="mt-0">
          <ClientAssignmentHistory clientId={clientId} accountManagers={accountManagers ?? []} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
