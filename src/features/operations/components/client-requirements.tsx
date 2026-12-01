import { Check, ChevronRight, ExternalLink, ListChecks } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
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
import {
  NO_REQUIREMENTS_TEXT,
  REQUIREMENT_STAGES,
  approvedCount,
  groupClientRequirements,
  isRequirementStage,
  linkHref,
  stageIndex,
  type ActiveClientRequirement,
  type RequirementStage,
  type StageGroup,
} from "../model/requirements";
import { SETUP_STATUS, setupStatusFill } from "../model/setup";
import { AssetStatusMenu } from "./asset-status-menu";

/**
 * Shows a toast when the client's stage changes right after this viewer
 * approved a requirement (the database moved it). Returns a function to call
 * before saving an approval.
 */
function useAutoAdvanceNotice(phase: string | undefined) {
  const expecting = useRef<{ phase: string; until: number } | null>(null);
  useEffect(() => {
    const pending = expecting.current;
    if (!pending || !phase || phase === pending.phase) return;
    expecting.current = null;
    if (Date.now() <= pending.until) {
      toast.success(`Stage moved to ${phase}`, {
        description: "Every requirement of the previous stage is approved.",
      });
    }
  }, [phase]);
  return (status: string) => {
    if (status === "Approved" && phase) {
      expecting.current = { phase, until: Date.now() + 15_000 };
    }
  };
}

/**
 * The client's requirements: a track of the 7 stages, the checklist of the
 * current stage (status, link and note, saved in place) and the other stages
 * in a collapsed section. When the last requirement of the current stage is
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

  const groups = groupClientRequirements(query.data);
  const phase = overview?.phase;
  const current: RequirementStage | null = isRequirementStage(phase) ? phase : null;
  const currentGroup = current ? groups.find((group) => group.stage === current) : undefined;
  const otherGroups = groups.filter((group) => group.stage !== current && group.items.length > 0);
  const otherCount = otherGroups.reduce((sum, group) => sum + group.items.length, 0);
  const done = overview?.stage_requirements_done ?? 0;
  const total = overview?.stage_requirements_total ?? 0;

  async function save(row: ActiveClientRequirement, patch: RequirementPatch) {
    if (patch.status) expectAdvance(patch.status);
    return update(row.id, patch);
  }

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-xl bg-card shadow-card">
        <div className="space-y-4 p-[18px] sm:p-5">
          <SectionTitle
            title={current ? `${current} requirements` : "Requirements"}
            aside={
              current && total > 0 ? (
                <span
                  className={cn(
                    "text-xs tabular-nums",
                    done >= total ? "font-semibold text-success" : "text-muted-foreground",
                  )}
                >
                  {done} of {total} approved
                </span>
              ) : undefined
            }
          />
          <StageTrack groups={groups} current={current} paused={phase === "Paused"} />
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
          <div className="border-t border-border p-5">
            <QueryFeedback
              error={query.isError}
              loadingLabel="Loading requirements..."
              errorLabel="Couldn't load this client's requirements."
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          </div>
        ) : current ? (
          currentGroup && currentGroup.items.length > 0 ? (
            <RequirementRows
              rows={currentGroup.items}
              readOnly={!canWrite}
              onSave={(row, patch) => save(row, patch)}
            />
          ) : (
            <EmptyState
              compact
              className="border-t border-border"
              icon={ListChecks}
              title={`No requirements in ${current}`}
              description={NO_REQUIREMENTS_TEXT}
            />
          )
        ) : null}
      </section>

      {!query.isPending && !query.isError && otherCount > 0 && (
        <Collapsible
          defaultOpen={current === null}
          className="overflow-hidden rounded-xl bg-card shadow-card"
        >
          <CollapsibleTrigger className="group flex w-full items-center gap-2 px-[18px] py-3.5 text-left text-[13px] font-semibold transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none sm:px-5">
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
              <div key={group.stage} className="border-t border-border">
                <div className="flex items-center gap-2 bg-sunk px-[18px] py-2 sm:px-5 dark:bg-fill">
                  <span
                    aria-hidden="true"
                    className={cn("size-2.5 rounded-[3px]", toneFill[phaseTone[group.stage]])}
                  />
                  <h3 className="flex-1 text-xs font-semibold">
                    {stageIndex(group.stage) + 1} · {group.stage}
                  </h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {approvedCount(group.items)}/{group.items.length} approved
                  </span>
                </div>
                <RequirementRows
                  rows={group.items}
                  readOnly={!canWrite}
                  onSave={(row, patch) => save(row, patch)}
                  bordered={false}
                />
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

/** The 7 stages as steps: past stages checked, the current one highlighted. */
export function StageTrack({
  groups,
  current,
  paused = false,
}: {
  groups: StageGroup<ActiveClientRequirement>[];
  current: RequirementStage | null;
  paused?: boolean;
}) {
  const currentIndex = current ? stageIndex(current) : -1;
  return (
    <ol
      aria-label={paused ? "Delivery stages (paused)" : "Delivery stages"}
      className="grid grid-cols-7 gap-1"
    >
      {REQUIREMENT_STAGES.map((stage, index) => {
        const group = groups.find((item) => item.stage === stage);
        const total = group?.items.length ?? 0;
        const approved = group ? approvedCount(group.items) : 0;
        const state = index < currentIndex ? "past" : index === currentIndex ? "current" : "next";
        return (
          <li
            key={stage}
            aria-current={state === "current" ? "step" : undefined}
            className="min-w-0"
            title={`${stage}${total ? `: ${approved} of ${total} approved` : ": no requirements"}`}
          >
            <span
              aria-hidden="true"
              className={cn(
                "block h-[5px] rounded-[3px]",
                state === "next" ? "bg-muted" : toneFill[phaseTone[stage]],
                state === "past" && "opacity-60",
              )}
            />
            <span
              className={cn(
                "mt-1.5 items-center gap-0.5 text-[11px] leading-tight",
                // Phones show only the current stage's name; the bar segments carry the rest.
                state === "current"
                  ? "flex font-semibold whitespace-nowrap text-foreground sm:truncate"
                  : "sr-only text-muted-foreground sm:not-sr-only sm:flex sm:truncate",
              )}
            >
              {state === "past" && <Check className="size-3 shrink-0" aria-hidden="true" />}
              <span className="sm:truncate">{stage}</span>
              <span className="sr-only">
                {state === "past" ? " (done)" : state === "current" ? " (current)" : ""}
              </span>
            </span>
            <span className="hidden text-[11px] text-muted-foreground tabular-nums sm:block">
              {total ? `${approved}/${total}` : "—"}
            </span>
          </li>
        );
      })}
    </ol>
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
          "hidden grid-cols-[200px_150px_minmax(0,1fr)_minmax(0,0.8fr)] gap-4 border-b border-border px-5 py-2 text-xs font-semibold text-muted-foreground lg:grid",
          bordered && "border-t",
        )}
      >
        <span>Requirement</span>
        <span>Status</span>
        <span>Link</span>
        <span>Note</span>
      </div>
      <ul
        className={cn("divide-y divide-border", bordered && "border-t border-border lg:border-t-0")}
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
    <li className="grid grid-cols-1 gap-2.5 px-[18px] py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5 lg:grid-cols-[200px_150px_minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-4">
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
