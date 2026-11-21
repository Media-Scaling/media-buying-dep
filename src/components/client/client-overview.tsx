import {
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  FlaskConical,
  Gauge,
  ListChecks,
} from "lucide-react";
import { useClientMonthToDatePerformance } from "@/features/media-buying/queries";
import { useClientSetupChecks, useClientTestSlots } from "@/features/operations";
import { DELIVERY_STAGE_COUNT, type Client, formatDate, pct, stageNumber } from "@/lib/am";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

type ClientWorkspaceView = "setup" | "test-slots";

function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  attention = false,
  onClick,
}: {
  icon: typeof ListChecks;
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

/** Client overview: stage n of 7, assets approved of 9, ad tests and month to date. */
export function ClientOverview({
  client,
  assignedAm,
  onOpenWorkspace,
  onOpenPerformance,
  onOpenSettings,
}: {
  client: Client;
  assignedAm: string;
  onOpenWorkspace: (view: ClientWorkspaceView) => void;
  onOpenPerformance: () => void;
  onOpenSettings: () => void;
}) {
  const assetsQuery = useClientSetupChecks(client.id);
  const testsQuery = useClientTestSlots(client.id);
  const performanceQuery = useClientMonthToDatePerformance(client.id);

  const stage = stageNumber(client.phase);
  const stageProgress = stage ? pct(stage, DELIVERY_STAGE_COUNT) : 0;

  const assets = assetsQuery.data ?? [];
  const assetsApproved = assets.filter((asset) => asset.status === "Approved").length;
  const assetsNotApproved = assets.filter((asset) => asset.status === "Not approved").length;
  const assetsSent = assets.filter((asset) => asset.status === "Sent").length;

  const tests = testsQuery.data ?? [];
  const liveTests = tests.filter((test) => test.status === "Live").length;
  const winners = tests.filter((test) => test.status === "Winner").length;

  const monthToDate = performanceQuery.data;
  const hasMonthData = Boolean(monthToDate && monthToDate.report_count > 0);
  const missingFromClient = Boolean(client.missing_from_client?.trim());
  const attentionCount = assetsNotApproved + (missingFromClient ? 1 : 0);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 xl:grid-cols-[1.45fr_1fr]">
        <section className="rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Delivery stage
              </p>
              <p className="mt-2 text-lg font-semibold">
                {stage ? `Stage ${stage} of ${DELIVERY_STAGE_COUNT} · ${client.phase}` : "Paused"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {client.next_step ? `Next: ${client.next_step}` : "No next step set."}
              </p>
            </div>
            <span className="text-3xl font-semibold tracking-tight text-primary">
              {stage ? `${stage}/${DELIVERY_STAGE_COUNT}` : "—"}
            </span>
          </div>
          <div className="mt-5 h-2 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${stageProgress}%` }}
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Last update {formatDateTime(client.last_update)}
          </p>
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
            <p>{assetsNotApproved} assets not approved</p>
            <p>{assetsSent} assets waiting for approval</p>
            <p>Missing from client: {client.missing_from_client?.trim() || "nothing"}</p>
          </div>
        </section>
      </div>

      <section className="grid gap-3 sm:grid-cols-3">
        <MetricCard
          icon={ListChecks}
          label="Assets approved"
          value={`${assetsApproved}/${assets.length || 9}`}
          detail={`${assetsSent} sent · ${assetsNotApproved} not approved`}
          attention={assetsNotApproved > 0}
          onClick={() => onOpenWorkspace("setup")}
        />
        <MetricCard
          icon={FlaskConical}
          label="Ad tests"
          value={String(tests.length)}
          detail={`${liveTests} live · ${winners} winners`}
          onClick={() => onOpenWorkspace("test-slots")}
        />
        <MetricCard
          icon={Gauge}
          label="CPL this month"
          value={formatCurrency(monthToDate?.cpl)}
          detail={
            hasMonthData && monthToDate?.covered_to
              ? `${formatCurrency(monthToDate.spend)} spend · through ${formatDate(monthToDate.covered_to)}`
              : "No report this month"
          }
          onClick={onOpenPerformance}
        />
      </section>

      <section className="rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-sm font-semibold">Client profile</h2>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs font-medium text-primary hover:underline"
          >
            Edit client
          </button>
        </div>
        <dl className="grid gap-x-8 gap-y-5 p-5 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Client Partner", assignedAm],
            ["Business", client.business || "—"],
            ["Offer", client.offer || "—"],
            ["Niche", client.niche || "—"],
            ["Ticket", formatCurrency(client.ticket)],
            ["Close model", client.close_model || "—"],
            ["Monthly ad budget", formatCurrency(client.monthly_ad_budget)],
            ["Onboarding form", client.onboarding_form || "—"],
            ["CRM", client.crm || "—"],
            ["Website platform", client.website_platform || "—"],
            ["Ad account ID", client.ad_account_id || "—"],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                {label}
              </dt>
              <dd className="mt-1 truncate text-sm font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {(client.links || client.notes) && (
          <div className="space-y-2 border-t border-border px-5 py-4 text-sm">
            {client.links && <p className="whitespace-pre-wrap break-words">{client.links}</p>}
            {client.notes && (
              <p className="whitespace-pre-wrap text-muted-foreground">{client.notes}</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
