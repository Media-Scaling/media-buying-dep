import { ChevronRight, ExternalLink, ListChecks } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { phaseTone, toneFill } from "@/components/app/status-tone";
import { useClientOverviewRow } from "@/features/portfolio/queries";
import { useCanWrite } from "@/features/management/queries";
import { cn } from "@/lib/utils";
import {
  useClientRequirements,
  useUpdateRequirement,
  type RequirementPatch,
} from "../api/requirement-queries";
import { groupScopedRequirements, hiddenRowsLabel } from "../model/close-model-scope";
import {
  NO_REQUIREMENTS_TEXT,
  approvedCount,
  isRequirementStage,
  linkHref,
  stageIndex,
  type ActiveClientRequirement,
  type RequirementStage,
} from "../model/requirements";
import { SETUP_STATUS, setupStatusFill } from "../model/setup";
import { AssetStatusMenu } from "./asset-status-menu";
import { useAutoAdvanceNotice } from "./use-auto-advance-notice";

/**
 * The client's requirements: the checklist of the current stage (status, link
 * and note, saved in place) and the other stages in a collapsed section. Only
 * the requirements that apply to the client's close model are listed and
 * counted (applies, from client_requirements_scoped); the others of each stage
 * sit in a collapsed, read-only "Doesn't apply to ..." row. The
 * stage track and the "n of m approved" count are in the client page header. When the last requirement of the current stage is
 * approved, the database moves the client to the next stage and the page
 * refreshes with it.
 */
export function ClientRequirements({ clientId }: { clientId: string }) {
  const query = useClientRequirements(clientId);
  const update = useUpdateRequirement();
  const canWrite = useCanWrite();
  // Counts of the current stage come from client_overview, like every other screen.
  const { data: overview } = useClientOverviewRow(clientId);
  const expectAdvance = useAutoAdvanceNotice(overview?.phase);

  const groups = groupScopedRequirements(query.data);
  const closeModelName = overview?.close_model_name ?? null;
  const phase = overview?.phase;
  const current: RequirementStage | null = isRequirementStage(phase) ? phase : null;
  const currentGroup = current ? groups.find((group) => group.stage === current) : undefined;
  const otherGroups = groups.filter(
    (group) => group.stage !== current && (group.items.length > 0 || group.hidden.length > 0),
  );
  const otherCount = otherGroups.reduce((sum, group) => sum + group.items.length, 0);

  async function save(row: ActiveClientRequirement, patch: RequirementPatch) {
    if (patch.status) expectAdvance(patch.status);
    return update(row.id, patch);
  }

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-xl bg-card shadow-card">
        <div className="space-y-3 p-4 sm:p-5">
          <SectionTitle title={current ? `${current} requirements` : "Requirements"} />
          <p className="text-xs text-muted-foreground">
            {phase === "Paused"
              ? "Paused clients don't move automatically. Requirements can still be updated."
              : current === "Scale"
                ? "Scale is the last stage."
                : "When every requirement of the current stage is approved, the client moves to the next stage automatically."}
          </p>
          <Legend
            items={SETUP_STATUS.map((status) => ({ label: status, fill: setupStatusFill[status] }))}
          />
        </div>

        {query.isPending || query.isError ? (
          <div className="border-t border-separator p-4 sm:p-5">
            <QueryFeedback
              error={query.isError}
              loadingLabel="Loading requirements..."
              errorLabel="Couldn't load this client's requirements."
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          </div>
        ) : current ? (
          <>
            {currentGroup && currentGroup.items.length > 0 ? (
              <RequirementRows
                rows={currentGroup.items}
                readOnly={!canWrite}
                onSave={(row, patch) => save(row, patch)}
              />
            ) : (
              <EmptyState
                compact
                className="border-t border-separator"
                icon={ListChecks}
                title={`No requirements in ${current}`}
                description={NO_REQUIREMENTS_TEXT}
              />
            )}
            {currentGroup && currentGroup.hidden.length > 0 && (
              <HiddenRequirements rows={currentGroup.hidden} closeModelName={closeModelName} />
            )}
          </>
        ) : null}
      </section>

      {!query.isPending && !query.isError && otherGroups.length > 0 && (
        <Collapsible
          defaultOpen={current === null}
          className="overflow-hidden rounded-xl bg-card shadow-card"
        >
          <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
            <ChevronRight
              className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
            <span className="flex-1">{current ? "Other stages" : "All stages"}</span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {otherCount} requirement{otherCount === 1 ? "" : "s"}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            {otherGroups.map((group) => (
              <div key={group.stage} className="border-t border-separator">
                <div className="flex items-center gap-2 bg-sunk px-4 py-2 dark:bg-fill">
                  <span
                    aria-hidden="true"
                    className={cn("size-2.5 rounded-[3px]", toneFill[phaseTone[group.stage]])}
                  />
                  <h3 className="flex-1 text-xs font-semibold">
                    {stageIndex(group.stage) + 1} · {group.stage}
                  </h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {group.items.length > 0
                      ? `${approvedCount(group.items)}/${group.items.length} approved`
                      : "None apply"}
                  </span>
                </div>
                {group.items.length > 0 && (
                  <RequirementRows
                    rows={group.items}
                    readOnly={!canWrite}
                    onSave={(row, patch) => save(row, patch)}
                    bordered={false}
                  />
                )}
                {group.hidden.length > 0 && (
                  <HiddenRequirements rows={group.hidden} closeModelName={closeModelName} />
                )}
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

/**
 * The requirements of one stage that don't apply to the client's close model:
 * collapsed, read only. They never block the stage and are not counted.
 */
function HiddenRequirements({
  rows,
  closeModelName,
}: {
  rows: ActiveClientRequirement[];
  closeModelName: string | null;
}) {
  return (
    <Collapsible className="border-t border-separator">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] font-semibold text-muted-foreground transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
        <ChevronRight
          className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">{hiddenRowsLabel(closeModelName, rows.length)}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-y divide-separator border-t border-separator">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex min-h-10 items-center gap-3 px-4 py-2 pl-10 text-sm text-muted-foreground"
            >
              <span className="min-w-0 flex-1 truncate">{row.stage_requirements.name}</span>
              <span className="shrink-0 text-xs">
                <span className="sr-only">Last status: </span>
                {row.status}
              </span>
            </li>
          ))}
        </ul>
        <p className="border-t border-separator px-4 py-2 pl-10 text-xs text-muted-foreground">
          These don't block the stage and aren't counted. Their statuses stay in history.
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
}

function RequirementRows({
  rows,
  readOnly,
  onSave,
  bordered = true,
}: {
  rows: ActiveClientRequirement[];
  readOnly: boolean;
  onSave: (row: ActiveClientRequirement, patch: RequirementPatch) => Promise<boolean>;
  bordered?: boolean;
}) {
  return (
    <>
      <div
        className={cn(
          "hidden h-9 grid-cols-[200px_150px_minmax(0,1fr)_minmax(0,0.8fr)] items-center gap-4 border-b border-separator bg-sunk px-4 text-xs font-semibold text-muted-foreground lg:grid",
          bordered && "border-t",
        )}
      >
        <span>Requirement</span>
        <span>Status</span>
        <span>Link</span>
        <span>Note</span>
      </div>
      <ul
        className={cn(
          "divide-y divide-separator",
          bordered && "border-t border-separator lg:border-t-0",
        )}
      >
        {rows.map((row) => (
          <RequirementRow
            key={row.id}
            row={row}
            readOnly={readOnly}
            onSave={(patch) => onSave(row, patch)}
          />
        ))}
      </ul>
    </>
  );
}

function RequirementRow({
  row,
  readOnly,
  onSave,
}: {
  row: ActiveClientRequirement;
  readOnly: boolean;
  onSave: (patch: RequirementPatch) => Promise<boolean>;
}) {
  const label = row.stage_requirements.name;
  const href = row.link ? linkHref(row.link) : null;
  return (
    <li className="grid min-h-11 grid-cols-1 gap-2.5 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center lg:grid-cols-[200px_150px_minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-4">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-sm font-bold">{label}</span>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`Open ${label} link`}
            title="Open link"
            className="rounded-md p-1 text-primary hover:bg-primary-soft"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
      <div>
        <AssetStatusMenu
          status={row.status}
          label={label}
          readOnly={readOnly}
          onChange={(status) => onSave({ status })}
        />
      </div>
      <InlineText
        label={`${label} link`}
        value={row.link}
        placeholder="Paste a link (Drive, Doc, artifact)"
        readOnly={readOnly}
        onSave={(value) => onSave({ link: value })}
        className="sm:col-span-2 lg:col-span-1"
      />
      <InlineText
        label={`${label} note`}
        value={row.notes}
        placeholder="Feedback or what is missing"
        readOnly={readOnly}
        onSave={(value) => onSave({ notes: value })}
        className="sm:col-span-2 lg:col-span-1"
      />
    </li>
  );
}

/** Text field that saves on blur or Enter and reverts on Escape. */
function InlineText({
  label,
  value,
  placeholder,
  readOnly = false,
  onSave,
  className,
}: {
  label: string;
  value: string | null;
  placeholder: string;
  readOnly?: boolean;
  onSave: (value: string | null) => Promise<boolean>;
  className?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value ?? "");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");

  useEffect(() => {
    setDraft(value ?? "");
  }, [value]);

  async function commit() {
    const next = draft.trim() || null;
    if (next === (value ?? null)) return;
    setState("saving");
    const ok = await onSave(next);
    setState(ok ? "saved" : "idle");
    if (!ok) setDraft(value ?? "");
  }

  if (readOnly) {
    return (
      <p className={cn("min-w-0 truncate text-[13px]", className)} title={value ?? undefined}>
        <span className="sr-only">{label}: </span>
        {value?.trim() ? value : <span className="text-muted-foreground">—</span>}
      </p>
    );
  }

  return (
    <div className={className}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => {
            setDraft(event.target.value);
            setState("idle");
          }}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              setDraft(value ?? "");
              event.currentTarget.blur();
            }
          }}
          className="h-9 rounded-lg bg-card pr-14 text-[13px]"
        />
        {state !== "idle" && (
          <span
            role="status"
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11px] text-muted-foreground"
          >
            {state === "saving" ? "Saving" : "Saved"}
          </span>
        )}
      </div>
    </div>
  );
}
