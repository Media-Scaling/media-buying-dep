import { Link } from "@tanstack/react-router";
import { Chip } from "@/components/app/chip";
import { Legend } from "@/components/app/empty-state";
import { phaseTone, toneClass } from "@/components/app/status-tone";
import type { Client } from "@/lib/am";
import { cn } from "@/lib/utils";
import { AssetStatusMenu } from "./asset-status-menu";
import {
  SETUP_STATUS,
  SETUP_STEPS,
  type SetupStatus,
  type SetupStep,
  type SetupSummaryRow,
  setupStatusFill,
  setupStepLabel,
} from "../model/setup";

export type AssetsGridRow = {
  client: Pick<Client, "id" | "name" | "business" | "assigned_am_id" | "phase" | "status">;
  setup: SetupSummaryRow | null;
};

/**
 * Client x 9 assets, every cell colored by status and editable in place, like
 * the Client Management sheet. The first column stays pinned while the grid
 * scrolls sideways inside its own container.
 */
export function AssetsGrid({
  rows,
  cpName,
  onChange,
  readOnly = false,
}: {
  rows: AssetsGridRow[];
  cpName: (id: string | null) => string;
  onChange: (clientId: string, asset: SetupStep, status: SetupStatus) => Promise<unknown>;
  readOnly?: boolean;
}) {
  return (
    <div className="space-y-3">
      <Legend
        items={SETUP_STATUS.map((status) => ({ label: status, fill: setupStatusFill[status] }))}
      />
      <div className="overflow-x-auto rounded-xl border border-border bg-card" tabIndex={0}>
        <table className="w-full min-w-[1120px] border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-20 w-[150px] max-w-[150px] border-b border-border bg-sunk px-3 py-2.5 text-left sm:w-[240px] sm:max-w-[240px] sm:px-4"
              >
                Client
              </th>
              <th scope="col" className="border-b border-border px-2 py-2.5 text-center">
                Approved
              </th>
              {SETUP_STEPS.map((step) => (
                <th
                  key={step}
                  scope="col"
                  className="border-b border-border px-1.5 py-2.5 text-center leading-tight whitespace-normal"
                >
                  {setupStepLabel[step]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ client, setup }) => {
              const done = setup?.steps_ok ?? 0;
              const paused = client.phase === "Paused" || client.status === "Paused";
              return (
                <tr key={client.id} className={cn("group", paused && "opacity-70")}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 w-[150px] max-w-[150px] border-b border-border bg-card px-3 py-2 text-left font-normal shadow-[1px_0_0_var(--color-border)] group-last:border-b-0 group-hover:bg-sunk sm:w-[240px] sm:max-w-[240px] sm:px-4"
                  >
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: client.id }}
                      className="block truncate text-[13.5px] font-bold text-foreground hover:underline"
                    >
                      {client.business || client.name}
                    </Link>
                    <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                      <span className="truncate">
                        {client.business ? client.name : ""}
                        {client.business ? " · " : ""}
                        {cpName(client.assigned_am_id)}
                      </span>
                      {paused && <Chip tone={toneClass[phaseTone.Paused]}>Paused</Chip>}
                    </span>
                  </th>
                  <td className="border-b border-border px-2 py-2 text-center group-last:border-b-0">
                    <span
                      className={cn(
                        "font-mono text-[13px] font-medium tabular-nums",
                        done === SETUP_STEPS.length ? "text-success" : "text-muted-foreground",
                      )}
                    >
                      {done}/{SETUP_STEPS.length}
                    </span>
                  </td>
                  {SETUP_STEPS.map((step) => (
                    <td
                      key={step}
                      className="border-b border-border px-1 py-1.5 group-last:border-b-0"
                    >
                      <AssetStatusMenu
                        variant="cell"
                        status={setup?.[step] ?? null}
                        label={`${setupStepLabel[step]} for ${client.business || client.name}`}
                        disabled={readOnly || !setup}
                        onChange={(status) => onChange(client.id, step, status)}
                      />
                    </td>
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
