import {
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  ClipboardCheck,
  FlaskConical,
  Gauge,
  PackageCheck,
} from "lucide-react";
import { useClientProducts } from "@/features/catalog/queries";
import { useClientMonthToDatePerformance } from "@/features/media-buying/queries";
import { useClientCommitments } from "@/features/process/queries";
import {
  nextLaunchDeadline,
  slotIsOverdue,
  slotIsStuckInQa,
  useClientSetupChecks,
  useClientTestSlots,
} from "@/features/operations";
import type { Client, ChecklistItem, TemplateItem } from "@/lib/am";
import {
  countedChecklistItems,
  formatDate,
  isCommitmentOpen,
  isCommitmentOverdue,
  nextChecklistItem,
  pct,
} from "@/lib/am";
import { cn } from "@/lib/utils";

type ClientWorkspaceView = "checklist" | "products" | "setup" | "test-slots" | "commitments";

function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  attention = false,
  onClick,
}: {
  icon: typeof ClipboardCheck;
  label: string;
  value: string;
  detail: string;
  attention?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-h-32 flex-col rounded-xl border border-border bg-card p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-sm"
    >
      <div className="flex w-full items-start justify-between">
        <span
          className={cn(
            "grid size-9 place-items-center rounded-lg",
            attention ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary",
          )}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <ArrowUpRight className="h-4 w-4 text-muted-foreground/45 transition-colors group-hover:text-primary" />
      </div>
      <p className="mt-4 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-0.5 text-xs font-medium">{label}</p>
      <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>
    </button>
  );
}

export function ClientOverview({
  client,
  template,
  checklistItems,
  assignedAm,
  onOpenWorkspace,
  onOpenPerformance,
  onOpenSettings,
}: {
  client: Client;
  template: TemplateItem[];
  checklistItems: ChecklistItem[];
  assignedAm: string;
  onOpenWorkspace: (view: ClientWorkspaceView) => void;
  onOpenPerformance: () => void;
  onOpenSettings: () => void;
}) {
  const commitmentsQuery = useClientCommitments(client.id);
  const setupQuery = useClientSetupChecks(client.id);
  const slotsQuery = useClientTestSlots(client.id);
  const performanceQuery = useClientMonthToDatePerformance(client.id);
  const productsQuery = useClientProducts(client.id);

  // Tasks removed for this client only do not count toward progress.
  const removedTemplateIds = new Set(
    checklistItems.filter((item) => item.excluded_at).map((item) => item.template_item_id),
  );
  const countedTotal = template.filter((item) => !removedTemplateIds.has(item.id)).length;
  const done = countedChecklistItems(checklistItems).filter(
    (item) => item.status === "Feito",
  ).length;
  const progress = pct(done, countedTotal);
  const nextItem = nextChecklistItem(template, checklistItems);
  const currentPhase = nextItem?.phase_name ?? (template.length ? "Complete" : "Not configured");

  const commitments = commitmentsQuery.data ?? [];
  const openCommitments = commitments.filter((commitment) => isCommitmentOpen(commitment.status));
  const overdueCommitments = commitments.filter((commitment) =>
    isCommitmentOverdue(commitment.due_date, commitment.status),
  );

  const slots = slotsQuery.data ?? [];
  const activeSlots = slots.filter((slot) => Boolean(slot.product?.trim()));
  const slotIssues = slots.filter((slot) => slotIsStuckInQa(slot) || slotIsOverdue(slot)).length;
  const completedTests = slots.filter((slot) => slot.result !== null).length;
  const nextLaunch = nextLaunchDeadline(slots);

  const setupChecks = setupQuery.data ?? [];
  const setupIssues = setupChecks.filter((check) => check.status === "Issue").length;
  const setupDone = setupChecks.filter((check) => check.status === "OK").length;

  const productData = productsQuery.data;
  const activeProducts = (productData?.assignments ?? []).filter(
    (assignment) => assignment.status === "active" && !assignment.removed_at,
  );
  const activeProductIds = new Set(activeProducts.map((assignment) => assignment.id));
  const pendingDeliverables = (productData?.deliverables ?? []).filter(
    (deliverable) =>
      activeProductIds.has(deliverable.client_product_id) &&
      !deliverable.retired_at &&
      deliverable.status !== "done",
  ).length;

  const monthToDate = performanceQuery.data;
  const hasMonthData = Boolean(monthToDate && monthToDate.report_count > 0);
  const attentionCount = overdueCommitments.length + slotIssues + setupIssues;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 xl:grid-cols-[1.45fr_1fr]">
        <section className="rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Delivery progress
              </p>
              <p className="mt-2 text-lg font-semibold">{currentPhase}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {nextItem
                  ? `Next: ${nextItem.item_text}`
                  : template.length
                    ? "All checklist items are complete."
                    : "No active checklist items are configured."}
              </p>
            </div>
            <span className="text-3xl font-semibold tracking-tight text-primary">{progress}%</span>
          </div>
          <div className="mt-5 h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {done} of {countedTotal} checklist items complete
            </span>
            <button
              type="button"
              onClick={() => onOpenWorkspace("checklist")}
              className="font-medium text-primary hover:underline"
            >
              Open checklist
            </button>
          </div>
        </section>

        <section
          className={cn(
            "rounded-xl border bg-card p-5",
            attentionCount > 0 ? "border-destructive/25" : "border-border",
          )}
        >
          <div className="flex items-center gap-2">
            {attentionCount > 0 ? (
              <CircleAlert className="h-4 w-4 text-destructive" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-success" />
            )}
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Needs attention
            </p>
          </div>
          <p className="mt-3 text-3xl font-semibold tracking-tight">{attentionCount}</p>
          <div className="mt-3 space-y-1.5 text-xs text-muted-foreground">
            <p>{overdueCommitments.length} overdue commitments</p>
            <p>{slotIssues} test slot issues</p>
            <p>{setupIssues} setup issues</p>
          </div>
        </section>
      </div>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Delivery modules</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">Open the area that needs action.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            icon={ClipboardCheck}
            label="Commitments"
            value={String(openCommitments.length)}
            detail={`${overdueCommitments.length} overdue`}
            attention={overdueCommitments.length > 0}
            onClick={() => onOpenWorkspace("commitments")}
          />
          <MetricCard
            icon={PackageCheck}
            label="Products"
            value={String(activeProducts.length)}
            detail={`${pendingDeliverables} deliverables pending`}
            attention={pendingDeliverables > 0}
            onClick={() => onOpenWorkspace("products")}
          />
          <MetricCard
            icon={FlaskConical}
            label="Test slots"
            value={String(activeSlots.length)}
            detail={
              nextLaunch
                ? `${completedTests} results logged · next launch ${formatDate(nextLaunch)}`
                : `${completedTests} results logged`
            }
            attention={slotIssues > 0}
            onClick={() => onOpenWorkspace("test-slots")}
          />
          <MetricCard
            icon={Gauge}
            label="ROAS this month"
            value={monthToDate?.roas == null ? "—" : `${Number(monthToDate.roas).toFixed(2)}×`}
            detail={
              hasMonthData && monthToDate?.covered_to
                ? `${monthToDate.covered_days} day${monthToDate.covered_days === 1 ? "" : "s"} reported, through ${formatDate(monthToDate.covered_to)}`
                : "No report this month"
            }
            onClick={onOpenPerformance}
          />
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold">Account profile</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Key ownership and connected account context.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs font-medium text-primary hover:underline"
          >
            Manage account
          </button>
        </div>
        <dl className="grid gap-x-8 gap-y-5 p-5 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Account manager", assignedAm],
            ["Product", client.primary_product_name || "Unassigned"],
            ["Product code", client.primary_product_code || "—"],
            ["Date joined", formatDate(client.date_joined)],
            ["Store", client.store_name || "—"],
            ["Slack channel", client.slack_channel || "—"],
            ["Setup checks", `${setupDone}/${setupChecks.length || 0} ready`],
            ["Priority", client.priority],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                {label}
              </dt>
              <dd className="mt-1 truncate text-sm font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
