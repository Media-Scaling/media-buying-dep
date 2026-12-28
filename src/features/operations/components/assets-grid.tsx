import { Fragment } from "react";
import { Link } from "@tanstack/react-router";
import { Chip } from "@/components/app/chip";
import { Legend } from "@/components/app/empty-state";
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
import { SETUP_STATUS, type SetupStatus, setupStatusFill } from "../model/setup";

export type AssetsGridRow = {
  client: Pick<
    ClientOverviewRow,
    | "client_id"
    | "name"
    | "business"
    | "client_partner"
    | "phase"
    | "is_paused"
    | "assets_done"
    | "assets_total"
  >;
  /** requirement_id -> the client's row (missing while the row is being created). */
  requirements: ReadonlyMap<string, ActiveClientRequirement> | null;
};

/**
 * Clients x the active requirements of every stage, grouped under one header
 * per stage in stage order. Every cell is colored by status and editable in
 * place, like the Client Management sheet. The first column stays pinned while
 * the grid scrolls sideways inside its own container. The columns of the
 * client's current stage are highlighted. A requirement that doesn't apply to
 * the client's close model (applies = false, 0027) shows a muted "N/A" that
 * can't be edited; the Approved count (client_overview) leaves it out.
 */
export function AssetsGrid({
  rows,
  groups,
  onChange,
  readOnly = false,
}: {
  rows: AssetsGridRow[];
  groups: StageGroup<StageRequirement>[];
  onChange: (row: ActiveClientRequirement, status: SetupStatus) => Promise<unknown>;
  readOnly?: boolean;
}) {
  const columnCount = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <div className="space-y-3">
      <Legend
        items={SETUP_STATUS.map((status) => ({ label: status, fill: setupStatusFill[status] }))}
      />
      <div className="overflow-x-auto rounded-xl bg-card shadow-card" tabIndex={0}>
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
              const done = client.assets_done;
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
                        client.assets_total > 0 && done === client.assets_total
                          ? "text-success"
                          : "text-muted-foreground",
                      )}
                    >
                      {done}/{client.assets_total}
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
                            {row && !row.applies ? (
                              <span
                                className="flex h-9 w-full items-center justify-center rounded-lg border border-dashed border-separator text-[11.5px] font-medium text-muted-foreground"
                                title={`${requirement.name} doesn't apply to ${clientName}'s close model`}
                              >
                                <span aria-hidden="true">N/A</span>
                                <span className="sr-only">
                                  {requirement.name} doesn't apply to {clientName}
                                </span>
                              </span>
                            ) : (
                              <AssetStatusMenu
                                variant="cell"
                                status={row?.status ?? null}
                                label={`${requirement.name} for ${clientName}`}
                                readOnly={readOnly}
                                disabled={!row}
                                onChange={(status) => (row ? onChange(row, status) : undefined)}
                              />
                            )}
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
    </div>
  );
}
