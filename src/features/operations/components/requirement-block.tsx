import { ChevronRight } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { requirementsLabel } from "../model/close-model-scope";
import { NO_CLOSE_MODEL, type RequirementBlock } from "../model/requirement-blocks";
import type { ActiveClientRequirement } from "../model/requirements";
import { type SetupStatus, setupStatusTone } from "../model/setup";
import { AssetsGrid, type AssetsGridRow } from "./assets-grid";

/** The chips count requirements; the Show filter counts clients. */
function itemsLabel(count: number) {
  return `${count} item${count === 1 ? "" : "s"}`;
}

/** One close model of Clients > Requirements: a collapsible card with its own grid. */
export function RequirementBlockCard({
  block,
  stage,
  open,
  onOpenChange,
  onChange,
  readOnly,
}: {
  block: RequirementBlock<AssetsGridRow>;
  /** Stage filter, "" = every stage. */
  stage: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (row: ActiveClientRequirement, status: SetupStatus) => Promise<unknown>;
  readOnly: boolean;
}) {
  const clients = block.rows.length;
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="overflow-hidden rounded-xl bg-card shadow-card"
    >
      <CollapsibleTrigger className="group flex min-h-12 w-full flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90"
        />
        <span className="text-[15px] font-semibold">{block.name}</span>
        <span className="text-[13px] text-muted-foreground tabular-nums">
          {clients} client{clients === 1 ? "" : "s"} · {requirementsLabel(block.requirementCount)}
        </span>
        {block.notApproved > 0 && (
          <Chip tone={setupStatusTone["Not approved"]}>
            {itemsLabel(block.notApproved)} not approved
          </Chip>
        )}
        {block.waiting > 0 && (
          <Chip tone={setupStatusTone.Sent}>{itemsLabel(block.waiting)} waiting approval</Chip>
        )}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {block.key === NO_CLOSE_MODEL && (
          <p className="px-4 pb-3 text-[13px] text-warning">
            Set a close model on these clients to show their full checklist.
          </p>
        )}
        {block.requirementCount === 0 ? (
          <p className="border-t border-separator px-4 py-4 text-[13px] text-muted-foreground">
            No {stage ? `${stage} ` : ""}requirements apply to these clients.
          </p>
        ) : (
          <AssetsGrid
            label={`${block.name} requirements`}
            rows={block.rows}
            groups={block.groups}
            stage={stage}
            readOnly={readOnly}
            onChange={onChange}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
