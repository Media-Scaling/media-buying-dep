import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Ellipsis, Trash2, TriangleAlert, UserX } from "lucide-react";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { canAccess } from "@/features/management/access-control";
import { useAccountManagers, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useClientOverviewRow } from "@/features/portfolio/queries";
import { invalidateAfterWrite } from "@/features/data-sync";
import { prefetchClientPage } from "@/features/route-prefetch";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import {
  clientStatusDot,
  clientStatusFor,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import {
  CLIENT_PAGE_SECTIONS,
  clientSectionFromSearch,
  stageMetaLine,
  stageTrackSteps,
  type ClientPageSection,
} from "@/features/portfolio/client-page-model";
import { headerLaunchChip } from "@/features/portfolio/launch-model";
import { ClientRequirements, ClientTestSlots } from "@/features/operations";
import {
  NO_CLOSE_MODEL_TEXT,
  NO_CLOSE_MODEL_TITLE,
} from "@/features/operations/model/close-model-scope";
import { Chip } from "@/components/app/chip";
import { toneClass } from "@/components/app/status-tone";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-band";
import { ClientAssignmentHistory } from "@/components/client/client-assignment-history";
import { ClientOverviewTab } from "@/components/client/client-overview-tab";
import { ClientPerformance } from "@/components/client/client-performance";
import type { ClientPhase } from "@/lib/am";
import { cn } from "@/lib/utils";

type ClientPageSearch = { section?: ClientPageSection; addReport?: 1 };

export const Route = createFileRoute("/_authenticated/clients/$clientId")({
  head: () => ({
    meta: [
      { title: "Client | Media Buying Hub" },
      {
        name: "description",
        content: "Client overview, delivery stage, requirements, ad tests, results and activity.",
      },
      { property: "og:title", content: "Client | Media Buying Hub" },
      { property: "og:description", content: "Client data and delivery stage." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  // Starts the row and the Overview tab's queries together, on hover or
  // navigation; never waits (C22).
  loader: ({ context, params }) => prefetchClientPage(context.queryClient, params.clientId),
  // ?section=results&addReport=1 opens a tab (and the new-report form) directly.
  // Pre-C14 names (summary, assets, performance) still open the matching tab.
  validateSearch: (search: Record<string, unknown>): ClientPageSearch => {
    const out: ClientPageSearch = {};
    const section = clientSectionFromSearch(search["section"]);
    if (section) out.section = section;
    if (search["addReport"] === 1 || search["addReport"] === "1" || search["addReport"] === true) {
      out.addReport = 1;
    }
    return out;
  },
  component: ClientDetailPage,
});

const linkClass =
  "-ml-1 inline-flex items-center gap-0.5 rounded-md px-1 text-[13px] font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none";

/** The 7 delivery stages as a thin segmented track: done, current, upcoming. */
function StageTrack({ phase }: { phase: ClientPhase }) {
  const steps = stageTrackSteps(phase);
  return (
    <ol
      aria-label={phase === "Paused" ? "Delivery stages (paused)" : "Delivery stages"}
      className="grid grid-cols-7 gap-1.5"
    >
      {steps.map(({ stage, state }) => (
        <li key={stage} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
          <span
            aria-hidden="true"
            className={cn(
              "block h-1.5 rounded-[3px]",
              state === "current" ? "bg-primary" : state === "done" ? "bg-primary/35" : "bg-fill",
            )}
          />
          <span
            className={cn(
              "mt-1.5 block text-xs leading-tight",
              // Phones show only the current stage's name; the segments carry the rest.
              state === "current"
                ? "font-semibold whitespace-nowrap text-primary sm:truncate"
                : "sr-only text-muted-foreground sm:not-sr-only sm:truncate",
            )}
          >
            {stage}
            <span className="sr-only">
              {state === "done" ? " (done)" : state === "current" ? " (current)" : ""}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** One ads launch chip from client_overview (0024): overdue, launch date, ads live or no date. */
function LaunchChip({ client }: { client: ClientOverviewRow }) {
  const chip = headerLaunchChip(client);
  return (
    <Chip tone={toneClass[chip.tone]}>
      <span className="sr-only">Ads launch: </span>
      {chip.label}
    </Chip>
  );
}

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
  // new navigation to this page (e.g. from the global search or "Log report")
  // applies its ?section= even when the page is already mounted.
  const requestedSection: ClientPageSection =
    search.section ?? (search.addReport ? "results" : "overview");
  const locationKey = useLocation({
    select: (location) => location.state.__TSR_key ?? location.href,
  });
  const [tab, setTab] = useState({ locationKey, section: requestedSection });
  let activeSection = tab.section;
  if (tab.locationKey !== locationKey) {
    setTab({ locationKey, section: requestedSection });
    activeSection = requestedSection;
  }
  function setActiveSection(section: ClientPageSection) {
    setTab({ locationKey, section });
  }

  // client_overview: the client's record and every indicator the page shows.
  // Starts from the cached client list when there is one (C22). While the row
  // loads, only the header and the Overview tab wait for it; the other tabs
  // only need the client id and load in parallel.
  const clientQuery = useClientOverviewRow(clientId);

  if (!clientQuery.isPending && (clientQuery.error || !clientQuery.data))
    return (
      <section className="rounded-xl bg-card shadow-card">
        <EmptyState
          icon={UserX}
          title="Client not found"
          description="It may have been deleted, or it is not one of your clients."
          action={
            <Button asChild variant="outline">
              <Link to="/clients">Back to clients</Link>
            </Button>
          }
        />
      </section>
    );

  const client = clientQuery.data;
  const status = client
    ? clientStatusFor(clientStatuses, client.status_id, client.status_behavior)
    : null;
  const subtitle = client
    ? [
        client.business,
        client.offer,
        client.niche_name,
        client.close_model_name ? `Close model: ${client.close_model_name}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const canDelete = canAccess(profile?.role, "clients.delete");

  async function removeClient() {
    if (!window.confirm("Delete this client with its requirements, ad tests and reports?")) return;
    const ok = await runWrite(supabase.from("clients").delete().eq("id", clientId), {
      error: "Couldn't delete this client",
      success: "Client deleted",
    });
    if (!ok) return;
    // The list drops the client at once; every screen refreshes in the background.
    queryClient.setQueryData<ClientOverviewRow[]>(portfolioKeys.overview(), (rows) =>
      rows?.filter((row) => row.client_id !== clientId),
    );
    void invalidateAfterWrite(queryClient, "clients");
    navigate({ to: "/clients" });
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to="/clients" className={linkClass}>
          <ChevronLeft className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" /> Clients
        </Link>

        {client ? (
          <>
            <div className="mt-2">
              <PageHeader
                title={client.name}
                description={
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {subtitle && <span className="min-w-0 break-words">{subtitle}</span>}
                    <span className="inline-flex items-center gap-1.5 text-foreground">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          clientStatusDot(status?.color ?? client.status_color),
                        )}
                      />
                      <span className="sr-only">Status: </span>
                      {status?.name ?? client.status_name}
                    </span>
                    <LaunchChip client={client} />
                  </span>
                }
                actions={
                  canWrite || canDelete ? (
                    <>
                      {canWrite && (
                        <Button asChild variant="outline">
                          <Link
                            to="/clients/$clientId"
                            params={{ clientId }}
                            search={{ section: "results", addReport: 1 }}
                          >
                            Log report
                          </Link>
                        </Button>
                      )}
                      {canDelete && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              aria-label="More client actions"
                            >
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
                      )}
                    </>
                  ) : undefined
                }
              />
            </div>

            <div className="mt-5 space-y-2">
              <StageTrack phase={client.phase} />
              <p className="text-[13px] text-muted-foreground">{stageMetaLine(client)}</p>
            </div>

            {!client.close_model_id && (
              <div
                role="status"
                className="mt-4 flex items-start gap-2.5 rounded-xl bg-warning-soft px-4 py-3 text-sm"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{NO_CLOSE_MODEL_TITLE}</p>
                  <p className="text-[13px] text-foreground/80">
                    {NO_CLOSE_MODEL_TEXT}
                    {activeSection !== "overview" && (
                      <>
                        {" "}
                        <button
                          type="button"
                          onClick={() => setActiveSection("overview")}
                          className="rounded-sm font-semibold text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                        >
                          Open details
                        </button>
                      </>
                    )}
                  </p>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="mt-2 space-y-5" aria-busy="true" aria-label="Loading client">
            <div className="space-y-2">
              <div className="h-9 w-64 max-w-full animate-pulse rounded-lg bg-fill" />
              <div className="h-4 w-80 max-w-full animate-pulse rounded bg-fill" />
            </div>
            <div className="h-1.5 animate-pulse rounded bg-fill" />
          </div>
        )}
      </div>

      <Tabs
        value={activeSection}
        onValueChange={(value) => setActiveSection(value as ClientPageSection)}
        className="space-y-6"
      >
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <TabsList
            aria-label="Client sections"
            className="flex w-full min-w-max gap-1 rounded-none border-b border-separator bg-transparent p-0"
          >
            {CLIENT_PAGE_SECTIONS.map(([value, label]) => (
              <TabsTrigger
                key={value}
                value={value}
                className="-mb-px h-9 rounded-none border-b-2 border-transparent px-3 text-sm font-normal text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-none"
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="overview" className="mt-0">
          {client ? (
            <ClientOverviewTab client={client} onOpenSection={setActiveSection} />
          ) : (
            <div
              className="grid grid-cols-1 gap-6 min-[820px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
              aria-busy="true"
              aria-label="Loading client overview"
            >
              <div className="h-72 animate-pulse rounded-xl bg-card shadow-card" />
              <div className="h-96 animate-pulse rounded-xl bg-card shadow-card" />
            </div>
          )}
        </TabsContent>
        <TabsContent value="requirements" className="mt-0">
          <ClientRequirements clientId={clientId} />
        </TabsContent>
        <TabsContent value="ad-tests" className="mt-0">
          <ClientTestSlots clientId={clientId} />
        </TabsContent>
        <TabsContent value="results" className="mt-0">
          {/* A new "Log report" remounts the tab so the form opens again. */}
          <ClientPerformance
            key={search.addReport ? locationKey : "results"}
            clientId={clientId}
            openOnLoad={Boolean(search.addReport)}
          />
        </TabsContent>
        <TabsContent value="activity" className="mt-0">
          <ClientAssignmentHistory clientId={clientId} accountManagers={accountManagers ?? []} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
