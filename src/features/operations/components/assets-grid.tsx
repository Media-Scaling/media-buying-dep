import { Fragment } from "react";
import { Link } from "@tanstack/react-router";
import { Chip } from "@/components/app/chip";
import { phaseTone, toneClass, toneFill } from "@/components/app/status-tone";
import { cpDisplayName } from "@/lib/am";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { cn } from "@/lib/utils";
import { AssetStatusMenu } from "./asset-status-menu";
import {
  stageIndex,
  type ActiveClientRequirement,
  type StageGroup,
  type StageRequirement,
} from "../model/requirements";
import { rowProgress } from "../model/requirement-blocks";
import type { SetupStatus } from "../model/setup";

export type AssetsGridRow = {
  client: Pick<
    ClientOverviewRow,
    | "client_id"
    | "name"
    | "business"
    | "client_partner"
    | "close_model_id"
    | "close_model_name"
    | "phase"
    | "is_paused"
  >;
  /** requirement_id -> the client's row (missing while the row is being created). */
  requirements: ReadonlyMap<string, ActiveClientRequirement> | null;
};

/**
 * The clients of one close model x the requirements that apply to it
 * (../model/requirement-blocks.ts), grouped under one header per stage in stage
 * order. Every cell is colored by status and editable in place, like the Client
 * Management sheet. The first column stays pinned while the grid scrolls
 * sideways inside its own container. The columns of the client's current stage
 * are highlighted. The Approved count covers the columns on screen.
 */
export function AssetsGrid({
  label,
  rows,
  groups,
  stage,
  onChange,
  readOnly = false,
}: {
  /** Accessible name of the scroll area. */
  label: string;
  rows: AssetsGridRow[];
  groups: StageGroup<StageRequirement>[];
  /** Stage filter, "" = every stage. */
  stage: string;
  onChange: (row: ActiveClientRequirement, status: SetupStatus) => Promise<unknown>;
  readOnly?: boolean;
}) {
  const columnCount = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <div
      role="region"
      aria-label={label}
      className="overflow-x-auto border-t border-separator focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      tabIndex={0}
    >
      <table
        className="w-full border-separate border-spacing-0 text-sm"
        style={{ minWidth: `${330 + columnCount * 112}px` }}
      >
        <thead>
          <tr>
            <th
              scope="col"
              rowSpan={2}
              className="sticky left-0 z-20 w-[150px] max-w-[150px] border-b border-separator bg-sunk px-3 py-2.5 text-left align-bottom sm:w-[240px] sm:max-w-[240px] sm:px-4"
            >
              Client
            </th>
            <th
              scope="col"
              rowSpan={2}
              className="border-b border-separator bg-sunk px-2 py-2.5 text-center align-bottom"
            >
              Approved
            </th>
            {groups.map((group) => (
              <th
                key={group.stage}
                scope="colgroup"
                colSpan={group.items.length}
                className="border-b border-l border-separator bg-sunk px-2 pt-2.5 pb-1.5 text-left text-xs font-semibold"
              >
                <span className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn("size-2.5 rounded-[3px]", toneFill[phaseTone[group.stage]])}
                  />
                  {stageIndex(group.stage) + 1} · {group.stage}
                </span>
              </th>
            ))}
          </tr>
          <tr>
            {groups.map((group) =>
              group.items.map((requirement, index) => (
                <th
                  key={requirement.id}
                  scope="col"
                  className={cn(
                    "border-b border-separator bg-sunk px-1.5 py-2 text-center text-xs leading-tight font-semibold whitespace-normal",
                    index === 0 && "border-l",
                  )}
                >
                  {requirement.name}
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ client, requirements }) => {
            const progress = rowProgress({ requirements }, stage);
            const paused = client.is_paused;
            const clientName = client.business || client.name;
            return (
              <tr key={client.client_id} className={cn("group", paused && "opacity-70")}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 w-[150px] max-w-[150px] border-b border-separator bg-card px-3 py-2 text-left font-normal shadow-[1px_0_0_var(--color-border)] group-last:border-b-0 group-hover:bg-sunk sm:w-[240px] sm:max-w-[240px] sm:px-4"
                >
                  <Link
                    to="/clients/$clientId"
                    params={{ clientId: client.client_id }}
                    search={{ section: "requirements" }}
                    className="block truncate text-sm font-bold text-foreground hover:underline"
                  >
                    {clientName}
                  </Link>
                  <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                    <span className="truncate">
                      {client.business ? client.name : ""}
                      {client.business ? " · " : ""}
                      {cpDisplayName(client.client_partner)}
                    </span>
                    {paused ? (
                      <Chip tone={toneClass[phaseTone.Paused]}>Paused</Chip>
                    ) : (
                      <span className="hidden shrink-0 sm:inline">· {client.phase}</span>
                    )}
                  </span>
                </th>
                <td className="border-b border-separator px-2 py-2 text-center group-last:border-b-0">
                  <span
                    className={cn(
                      "text-[13px] font-medium tabular-nums",
                      progress.total > 0 && progress.approved === progress.total
                        ? "text-success"
                        : "text-muted-foreground",
                    )}
                  >
                    {progress.approved}/{progress.total}
                  </span>
                </td>
                {groups.map((group) => (
                  <Fragment key={group.stage}>
                    {group.items.map((requirement, index) => {
                      const row = requirements?.get(requirement.id) ?? null;
                      const isCurrent = !paused && client.phase === group.stage;
                      return (
                        <td
                          key={requirement.id}
                          className={cn(
                            "border-b border-separator px-1 py-1.5 group-last:border-b-0",
                            index === 0 && "border-l",
                            isCurrent && "bg-primary-soft/40",
                          )}
                        >
                          <AssetStatusMenu
                            variant="cell"
                            status={row?.status ?? null}
                            label={`${requirement.name} for ${clientName}`}
                            readOnly={readOnly}
                            disabled={!row}
                            onChange={(status) => (row ? onChange(row, status) : undefined)}
                          />
                        </td>
                      );
                    })}
                  </Fragment>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
