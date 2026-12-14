import { Link } from "@tanstack/react-router";
import { CalendarCheck } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Chip } from "@/components/app/chip";
import { LaunchFilterControl, LaunchListChip } from "@/components/app/launch-chip";
import { businessDate } from "@/lib/business-calendar";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-band";
import { AssetBar } from "@/components/app/progress-bars";
import { QueryFeedback } from "@/components/app/query-feedback";
import { PillSelect } from "@/components/app/segmented";
import { phaseTone, toneClass, toneFill } from "@/components/app/status-tone";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useCanCreateClient, useCanWrite } from "@/features/management/queries";
import { useRequirementGrid } from "@/features/operations/api/requirement-queries";
import { setupStatusFill, setupStatusTone } from "@/features/operations/model/setup";
import { useClientPartnersWithUserNames } from "@/features/portfolio/client-partners";
import { useClientOverview } from "@/features/portfolio/queries";
import {
  buildTodayRows,
  filterTodayRows,
  formatDaysInStage,
  formatLastUpdate,
  isFiltered,
  isLongInStage,
  isStaleUpdate,
  NO_TODAY_FILTERS,
  stageCounts,
  toggleStage,
  type TodayFilters,
  type TodayRow,
} from "@/features/portfolio/today-model";
import { clientPartnerFilterOptions, type ClientPhase } from "@/lib/am";
import { cn } from "@/lib/utils";

const OPEN_STATUSES = ["Not started", "In progress", "Sent", "Not approved"] as const;

/**
 * Today (C21): daily management of every client in the pipeline. Stage cards
 * filter the table; each row shows what is still open in the client's current
 * stage. Account managers see only their clients (RLS on both sources).
 */
export function TodayScreen() {
  const overviewQuery = useClientOverview();
  const requirementsQuery = useRequirementGrid();
  const { data: clientPartners } = useClientPartnersWithUserNames();
  const canWrite = useCanWrite();
  const canCreateClient = useCanCreateClient();
  const [filters, setFilters] = useState<TodayFilters>(NO_TODAY_FILTERS);

  const rows = useMemo(
    () => buildTodayRows(overviewQuery.data ?? [], requirementsQuery.data ?? []),
    [overviewQuery.data, requirementsQuery.data],
  );
  // Business today for the launch countdown and the This week / This month windows.
  const today = businessDate();
  const visibleRows = useMemo(() => filterTodayRows(rows, filters, today), [rows, filters, today]);
  const counts = useMemo(() => stageCounts(rows, filters, today), [rows, filters, today]);
  const cpOptions = useMemo(
    () =>
      clientPartnerFilterOptions(
        clientPartners,
        rows.map((row) => row.clientPartnerId),
      ),
    [clientPartners, rows],
  );

  const isPending = overviewQuery.isPending || requirementsQuery.isPending;
  const isError = overviewQuery.isError || requirementsQuery.isError;
  const update = (patch: Partial<TodayFilters>) =>
    setFilters((current) => ({ ...current, ...patch }));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Daily management"
        title="Today"
        description="Every client, its stage and what is still open to move it on."
      />

      {isPending || isError ? (
        <QueryFeedback
          error={isError}
          loadingLabel="Loading today's clients..."
          errorLabel="Couldn't load the clients and their requirements."
          onRetry={() => {
            void overviewQuery.refetch();
            void requirementsQuery.refetch();
          }}
          retrying={overviewQuery.isFetching || requirementsQuery.isFetching}
        />
      ) : rows.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={CalendarCheck}
            title="No clients yet"
            description="Clients you can see show up here with their stage and what is open now."
            action={
              canCreateClient ? (
                <Button asChild variant="cta">
                  <Link to="/clients/new">Add client</Link>
                </Button>
              ) : undefined
            }
          />
        </section>
      ) : (
        <>
          <StageCards
            counts={counts}
            selected={filters.stage}
            onSelect={(stage) => update({ stage: toggleStage(filters.stage, stage) })}
          />
          <Filters
            filters={filters}
            cpOptions={cpOptions}
            onChange={update}
            onClear={() => setFilters(NO_TODAY_FILTERS)}
          />
          <TodayTable
            rows={visibleRows}
            today={today}
            onClear={() => setFilters(NO_TODAY_FILTERS)}
          />
          <Legend
            items={OPEN_STATUSES.map((status) => ({
              label: status,
              fill: setupStatusFill[status],
            }))}
          />
          <p className="text-xs text-muted-foreground">
            Amber numbers: more than 14 days in the stage, or 7 days or more without an update.
          </p>
        </>
      )}
    </div>
  );
}

function StageCards({
  counts,
  selected,
  onSelect,
}: {
  counts: Array<{ stage: ClientPhase; count: number }>;
  selected: TodayFilters["stage"];
  onSelect: (stage: ClientPhase) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Filter by stage"
      className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 py-1 sm:mx-0 sm:grid sm:grid-cols-4 sm:overflow-visible sm:p-0 md:grid-cols-8"
    >
      {counts.map(({ stage, count }) => {
        const pressed = selected === stage;
        return (
          <button
            key={stage}
            type="button"
            aria-pressed={pressed}
            onClick={() => onSelect(stage)}
            className={cn(
              "flex w-[124px] min-w-0 shrink-0 snap-start flex-col items-start rounded-xl bg-card px-3 py-2.5 text-left shadow-card sm:w-auto transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none",
              pressed ? "bg-primary-soft shadow-[0_0_0_1.5px_var(--primary)]" : "hover:bg-fill",
            )}
          >
            <span className="text-[22px] leading-tight font-bold tabular-nums">{count}</span>
            <span className="flex w-full min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-full", toneFill[phaseTone[stage]])}
              />
              <span className="truncate">{stage}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Filters({
  filters,
  cpOptions,
  onChange,
  onClear,
}: {
  filters: TodayFilters;
  cpOptions: ReadonlyArray<{ value: string; label: string }>;
  onChange: (patch: Partial<TodayFilters>) => void;
  onClear: () => void;
}) {
  const openOnlyId = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <LaunchFilterControl value={filters.launch} onChange={(launch) => onChange({ launch })} />
      <PillSelect
        label="Client Partner"
        value={filters.clientPartner}
        onChange={(clientPartner) => onChange({ clientPartner })}
        allLabel="All Client Partners"
        options={cpOptions}
      />
      <div className="flex items-center gap-2">
        <Checkbox
          id={openOnlyId}
          checked={filters.openOnly}
          onCheckedChange={(checked) => onChange({ openOnly: checked === true })}
        />
        <label htmlFor={openOnlyId} className="cursor-pointer text-[13px] text-foreground">
          Only clients with open items
        </label>
      </div>
      {filters.stage && (
        <Button variant="ghost" size="sm" onClick={() => onChange({ stage: "" })}>
          Clear stage
        </Button>
      )}
      {isFiltered(filters) && !filters.stage && (
        <Button variant="ghost" size="sm" onClick={onClear}>
          Clear
        </Button>
      )}
    </div>
  );
}

function TodayTable({
  rows,
  today,
  onClear,
}: {
  rows: TodayRow[];
  today: string;
  onClear: () => void;
}) {
  return (
    <div className="min-w-0 overflow-x-auto rounded-xl bg-card shadow-card">
      <table className="w-full min-w-[960px] text-sm">
        <caption className="sr-only">Clients with their stage and open requirements</caption>
        <thead className="border-b border-separator bg-sunk text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="h-9 px-3 font-semibold">
              Client
            </th>
            <th scope="col" className="h-9 px-3 font-semibold">
              Stage
            </th>
            <th scope="col" className="h-9 px-3 font-semibold">
              Ads launch
            </th>
            <th scope="col" className="h-9 px-3 font-semibold">
              To do now
            </th>
            <th scope="col" className="h-9 px-3 font-semibold whitespace-nowrap">
              In stage
            </th>
            <th scope="col" className="h-9 px-3 font-semibold whitespace-nowrap">
              Last update
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-8 text-center text-sm text-muted-foreground">
                No clients match these filters.{" "}
                <button
                  type="button"
                  onClick={onClear}
                  className="font-semibold text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
                >
                  Clear filters
                </button>
              </td>
            </tr>
          ) : (
            rows.map((row) => <TodayTableRow key={row.clientId} row={row} today={today} />)
          )}
        </tbody>
      </table>
    </div>
  );
}

function TodayTableRow({ row, today }: { row: TodayRow; today: string }) {
  const daysInStage = formatDaysInStage(row.daysInStage);
  return (
    <tr className="border-b border-separator align-top transition-colors last:border-b-0 hover:bg-muted/40">
      <td className="px-3 py-2.5">
        <Link
          to="/clients/$clientId"
          params={{ clientId: row.clientId }}
          className="font-semibold text-foreground underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {row.name}
        </Link>
        {row.business && <p className="mt-0.5 text-xs text-muted-foreground">{row.business}</p>}
      </td>
      <td className="px-3 py-2.5">
        <Chip tone={toneClass[phaseTone[row.stage]]}>{row.stage}</Chip>
        {row.total > 0 && (
          <AssetBar
            done={row.done}
            total={row.total}
            noun="stage requirements"
            className="mt-2 w-[120px]"
          />
        )}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        <LaunchListChip launch={row.launch} today={today} />
      </td>
      <td className="px-3 py-2.5">
        <TodoCell row={row} />
      </td>
      <td
        className={cn(
          "px-3 py-2.5 whitespace-nowrap tabular-nums",
          isLongInStage(row.daysInStage) && "font-semibold text-warning",
        )}
      >
        {daysInStage ?? (
          <>
            <span aria-hidden="true" className="text-muted-foreground">
              —
            </span>
            <span className="sr-only">Unknown</span>
          </>
        )}
      </td>
      <td
        className={cn(
          "px-3 py-2.5 whitespace-nowrap tabular-nums",
          isStaleUpdate(row.daysSinceUpdate) && "font-semibold text-warning",
        )}
      >
        {formatLastUpdate(row.daysSinceUpdate)}
      </td>
    </tr>
  );
}

function TodoCell({ row }: { row: TodayRow }) {
  const { todo } = row;
  switch (todo.kind) {
    case "open":
      return (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Open requirements of ${row.name}`}>
          {todo.items.map((item) => (
            <li key={item.id} className="min-w-0">
              <Chip tone={setupStatusTone[item.status]}>
                {item.name} · {item.status}
              </Chip>
            </li>
          ))}
        </ul>
      );
    case "all-approved":
      return <span className="text-xs font-semibold text-success">All approved</span>;
    case "no-requirements":
      return <span className="text-xs text-muted-foreground">No requirements · move manually</span>;
    case "paused":
      return <span className="text-xs text-muted-foreground">Paused</span>;
  }
}
