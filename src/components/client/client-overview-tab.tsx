import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { Chip } from "@/components/app/chip";
import { ClientDetails, ClientLinks } from "@/components/client/client-details";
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

function BlockTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <h2 className="text-[13px] font-semibold text-muted-foreground">{children}</h2>
      {aside}
    </div>
  );
}

const listClass =
  "overflow-hidden rounded-xl bg-card shadow-card [&>li+li]:border-t [&>li+li]:border-separator";

function ListMessage({ children, alert = false }: { children: ReactNode; alert?: boolean }) {
  return (
    <p
      role={alert ? "alert" : undefined}
      className="rounded-xl bg-card px-4 py-3 text-sm text-muted-foreground shadow-card"
    >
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
  const items = (query.data ?? []).filter((item) => item.stage_requirements.stage === stage);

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
      <ListMessage alert>
        Couldn't load the requirements.{" "}
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="font-semibold text-primary underline"
        >
          Try again
        </button>
      </ListMessage>
    );
  } else if (items.length === 0) {
    body = <ListMessage>{NO_REQUIREMENTS_TEXT}</ListMessage>;
  } else {
    body = (
      <ul className={listClass}>
        {items.map((item) => {
          const name = item.stage_requirements.name;
          const href = item.link ? linkHref(item.link) : null;
          return (
            <li key={item.id} className="flex min-h-[48px] items-center gap-3 px-4 py-2">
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
      </ul>
    );
  }

  return (
    <section aria-labelledby="client-open-title">
      <BlockTitle
        aside={
          <LinkButton onClick={() => onOpenSection("requirements")}>All requirements</LinkButton>
        }
      >
        <span id="client-open-title">{stage ? `Open in ${stage}` : "Requirements"}</span>
      </BlockTitle>
      {body}
    </section>
  );
}

/** Month to date from client_overview (the reports' consolidated window). */
function ThisMonth({ client }: { client: ClientOverviewRow }) {
  const figures = monthFigures(client);
  const reported = client.mtd_report_count > 0;
  return (
    <section aria-labelledby="client-month-title">
      <BlockTitle>
        <span id="client-month-title">This month</span>
      </BlockTitle>
      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {figures.map((figure) => (
          <div
            key={figure.label}
            className="flex flex-col-reverse rounded-xl bg-card px-3.5 py-3 shadow-card"
          >
            <dt className="mt-0.5 text-xs text-muted-foreground">{figure.label}</dt>
            <dd className="text-[22px] leading-tight font-semibold tracking-[-0.01em] tabular-nums">
              {figure.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        {reported
          ? `Month to date, from ${client.mtd_report_count} ${client.mtd_report_count === 1 ? "report" : "reports"}.`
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
      <ListMessage alert>
        Couldn't load the ad tests.{" "}
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="font-semibold text-primary underline"
        >
          Try again
        </button>
      </ListMessage>
    );
  } else if (open.length === 0) {
    body = <ListMessage>No open ad tests.</ListMessage>;
  } else {
    body = (
      <ul className={listClass}>
        {open.map((run) => (
          <li key={run.id} className="flex min-h-[48px] items-center gap-3 px-4 py-2">
            <span className="min-w-0 flex-1 truncate text-sm">
              {adTestTitle(run.test)}
              {run.test.format ? ` · ${run.test.format}` : ""}
            </span>
            <Chip tone={adTestStatusTone[run.status]}>{run.status}</Chip>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="client-tests-title">
      <BlockTitle
        aside={<LinkButton onClick={() => onOpenSection("ad-tests")}>All ad tests</LinkButton>}
      >
        <span id="client-tests-title">Ad tests</span>
      </BlockTitle>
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
        <ClientLinks client={client} />
      </div>
    </div>
  );
}
