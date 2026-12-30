import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { Chip } from "@/components/app/chip";
import { GroupedList } from "@/components/app/grouped-list";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { ClientSourceLabel } from "@/components/app/source-label";
import { StatCard, StatGrid } from "@/components/app/stat-card";
import { ClientDetails, ClientLinks } from "@/components/client/client-details";
import { ClientMetaAccount } from "@/components/client/client-meta-account";
import { useCanWrite } from "@/features/management/queries";
import {
  AssetStatusMenu,
  useAutoAdvanceNotice,
  useClientAdTestRuns,
  useClientRequirements,
  useUpdateRequirement,
  type ActiveClientRequirement,
} from "@/features/operations";
import {
  NO_REQUIREMENTS_TEXT,
  isRequirementStage,
  linkHref,
} from "@/features/operations/model/requirements";
import {
  adTestStatusTone,
  adTestTitle,
  isOpenRunStatus,
  sortRuns,
} from "@/features/operations/model/test-slot";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { monthFigures, type ClientPageSection } from "@/features/portfolio/client-page-model";
import { businessDate, businessMonthStart } from "@/lib/business-calendar";

function ListMessage({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl bg-card px-4 py-3 text-sm text-muted-foreground shadow-card">
      {children}
    </p>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md text-[13px] font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
    </button>
  );
}

/** The current stage's requirements with their status (writers change it in place). */
function OpenRequirements({
  client,
  onOpenSection,
}: {
  client: ClientOverviewRow;
  onOpenSection: (section: ClientPageSection) => void;
}) {
  const query = useClientRequirements(client.client_id);
  const update = useUpdateRequirement();
  const canWrite = useCanWrite();
  const expectAdvance = useAutoAdvanceNotice(client.phase);
  const stage = isRequirementStage(client.phase) ? client.phase : null;
  // Only the requirements that apply to the client's close model (0027).
  const items = (query.data ?? []).filter(
    (item) => item.applies && item.stage_requirements.stage === stage,
  );

  async function setStatus(
    item: ActiveClientRequirement,
    status: ActiveClientRequirement["status"],
  ) {
    expectAdvance(status);
    await update(item.id, { status });
  }

  let body: ReactNode;
  if (!stage) {
    body = (
      <ListMessage>
        Paused clients don't move automatically. Requirements of every stage are in the Requirements
        tab.
      </ListMessage>
    );
  } else if (query.isPending) {
    body = (
      <div
        className="h-[132px] animate-pulse rounded-xl bg-card shadow-card"
        aria-busy="true"
        aria-label="Loading requirements"
      />
    );
  } else if (query.isError) {
    body = (
      <QueryFeedback
        error
        loadingLabel=""
        errorLabel="Couldn't load the requirements."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  } else if (items.length === 0) {
    body = <ListMessage>{NO_REQUIREMENTS_TEXT}</ListMessage>;
  } else {
    body = (
      <GroupedList>
        {items.map((item) => {
          const name = item.stage_requirements.name;
          const href = item.link ? linkHref(item.link) : null;
          return (
            <li key={item.id} className="flex min-h-11 items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
              {href && (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={`Open ${name} link`}
                  title="Open link"
                  className="shrink-0 rounded-md p-1 text-primary hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
              <AssetStatusMenu
                status={item.status}
                label={name}
                readOnly={!canWrite}
                onChange={(status) => setStatus(item, status)}
              />
            </li>
          );
        })}
      </GroupedList>
    );
  }

  return (
    <section aria-labelledby="client-open-title" className="space-y-3">
      <SectionTitle
        id="client-open-title"
        title={stage ? `Open in ${stage}` : "Requirements"}
        aside={
          <LinkButton onClick={() => onOpenSection("requirements")}>All requirements</LinkButton>
        }
      />
      {body}
    </section>
  );
}

/** Month to date from client_overview (the reports' consolidated window). */
function ThisMonth({ client }: { client: ClientOverviewRow }) {
  const figures = monthFigures(client);
  const reported = client.mtd_report_count > 0;
  const hasData = reported || client.mtd_covered_days > 0;
  return (
    <section aria-labelledby="client-month-title" className="space-y-3">
      <SectionTitle
        id="client-month-title"
        title="This month"
        aside={
          hasData && (
            <ClientSourceLabel
              clientId={client.client_id}
              range={{ from: businessMonthStart(), to: businessDate() }}
              coveredDays={client.mtd_covered_days}
              reportCount={client.mtd_report_count}
            />
          )
        }
      />
      {/* Two per row until the wide layout: the left column is too narrow for four. */}
      <StatGrid count={figures.length} className="lg:grid-cols-2 2xl:grid-cols-4">
        {figures.map((figure) => (
          <StatCard key={figure.label} label={figure.label} value={figure.value} />
        ))}
      </StatGrid>
      <p className="-mt-1 text-xs text-muted-foreground">
        {reported
          ? `Month to date, from ${client.mtd_report_count} ${client.mtd_report_count === 1 ? "report" : "reports"}.`
          : hasData
            ? "Month to date, from Meta."
            : "No reports this month yet."}
      </p>
    </section>
  );
}

/** The client's open ad test runs (angle · format + status). */
function OpenAdTests({
  clientId,
  onOpenSection,
}: {
  clientId: string;
  onOpenSection: (section: ClientPageSection) => void;
}) {
  const query = useClientAdTestRuns(clientId);
  const open = sortRuns(query.data ?? []).filter((run) => isOpenRunStatus(run.status));

  let body: ReactNode;
  if (query.isPending) {
    body = (
      <div
        className="h-[52px] animate-pulse rounded-xl bg-card shadow-card"
        aria-busy="true"
        aria-label="Loading ad tests"
      />
    );
  } else if (query.isError) {
    body = (
      <QueryFeedback
        error
        loadingLabel=""
        errorLabel="Couldn't load the ad tests."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  } else if (open.length === 0) {
    body = <ListMessage>No open ad tests.</ListMessage>;
  } else {
    body = (
      <GroupedList>
        {open.map((run) => (
          <li key={run.id} className="flex min-h-11 items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 truncate text-sm">
              {adTestTitle(run.test)}
              {run.test.format ? ` · ${run.test.format}` : ""}
            </span>
            <Chip tone={adTestStatusTone[run.status]}>{run.status}</Chip>
          </li>
        ))}
      </GroupedList>
    );
  }

  return (
    <section aria-labelledby="client-tests-title" className="space-y-3">
      <SectionTitle
        id="client-tests-title"
        title="Ad tests"
        aside={<LinkButton onClick={() => onOpenSection("ad-tests")}>All ad tests</LinkButton>}
      />
      {body}
    </section>
  );
}

/**
 * Overview tab of the client page: what is open now (current stage,
 * this month, ad tests) on the left; the client's details and links, edited
 * in place, on the right. One column under ~820px, details after the main.
 */
export function ClientOverviewTab({
  client,
  onOpenSection,
}: {
  client: ClientOverviewRow;
  onOpenSection: (section: ClientPageSection) => void;
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 min-[820px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-6">
        <OpenRequirements client={client} onOpenSection={onOpenSection} />
        <ThisMonth client={client} />
        <OpenAdTests clientId={client.client_id} onOpenSection={onOpenSection} />
      </div>
      <div className="min-w-0 space-y-6">
        <ClientDetails client={client} />
        <ClientMetaAccount client={client} />
        <ClientLinks client={client} />
      </div>
    </div>
  );
}
