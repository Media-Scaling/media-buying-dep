import { ExternalLink, LayoutGrid } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/app/chip";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { useClientOverviewRow } from "@/features/portfolio/queries";
import { useCanWrite } from "@/features/management/queries";
import { useUpdateAsset } from "../api/asset-mutations";
import { useClientSetupChecks } from "../api/setup-queries";
import {
  SETUP_STATUS,
  SETUP_STEPS,
  type SetupCheck,
  type SetupStatus,
  setupStatusFill,
  setupStatusTone,
  setupStepLabel,
} from "../model/setup";
import { AssetStatusMenu } from "./asset-status-menu";
import { cn } from "@/lib/utils";

/** Accepts "drive.google.com/..." as well as full URLs; anything else stays as typed. */
function linkHref(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(trimmed)) return `https://${trimmed}`;
  return null;
}

/** The client's 9 assets: status, link and a short note, each saved in place. */
export function ClientSetup({ clientId }: { clientId: string }) {
  const setupQuery = useClientSetupChecks(clientId);
  const updateAsset = useUpdateAsset();
  const canWrite = useCanWrite();
  const checks = setupQuery.data ?? [];
  const byStep = new Map(checks.map((check) => [check.asset, check]));
  // Counts come from client_overview, the same numbers as every other screen.
  const { data: overview } = useClientOverviewRow(clientId);
  const okCount = overview?.assets_done ?? 0;
  const issueCount = overview?.assets_not_approved ?? 0;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="space-y-3 p-[18px] sm:p-5">
        <SectionTitle
          eyebrow="Checklist"
          title="Assets"
          aside={
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {okCount}/{SETUP_STEPS.length} approved
              {issueCount > 0 && <span className="text-warning"> · {issueCount} not approved</span>}
            </span>
          }
        />
        <Legend
          items={SETUP_STATUS.map((status) => ({ label: status, fill: setupStatusFill[status] }))}
        />
      </div>

      {(setupQuery.isPending || setupQuery.isError) && (
        <div className="border-t border-border p-5">
          <QueryFeedback
            error={setupQuery.isError}
            loadingLabel="Loading assets..."
            errorLabel="Couldn't load this client's assets."
            onRetry={() => void setupQuery.refetch()}
            retrying={setupQuery.isFetching}
          />
        </div>
      )}
      {!setupQuery.isPending && !setupQuery.isError && checks.length === 0 && (
        <EmptyState
          compact
          className="border-t border-border"
          icon={LayoutGrid}
          title="No assets yet"
          description="The 9 assets are created automatically with each client. Reload if this client was just added."
        />
      )}
      {!setupQuery.isError && checks.length > 0 && (
        <>
          <div className="hidden grid-cols-[180px_150px_minmax(0,1fr)_minmax(0,0.8fr)] gap-4 border-y border-border bg-sunk px-5 py-2 text-xs font-semibold text-muted-foreground lg:grid">
            <span>Asset</span>
            <span>Status</span>
            <span>Link</span>
            <span>Note</span>
          </div>
          <ul className="divide-y divide-border border-t border-border lg:border-t-0">
            {SETUP_STEPS.map((step) => {
              const check = byStep.get(step);
              if (!check) return null;
              return (
                <AssetRow
                  key={step}
                  check={check}
                  readOnly={!canWrite}
                  onStatus={(status) => updateAsset(clientId, step, { status })}
                  onText={(patch) => updateAsset(clientId, step, patch)}
                />
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function AssetRow({
  check,
  readOnly,
  onStatus,
  onText,
}: {
  check: SetupCheck;
  readOnly: boolean;
  onStatus: (status: SetupStatus) => Promise<unknown>;
  onText: (patch: { link?: string | null; notes?: string | null }) => Promise<boolean>;
}) {
  const label = setupStepLabel[check.asset];
  const href = check.link ? linkHref(check.link) : null;
  return (
    <li className="grid grid-cols-1 gap-2.5 px-[18px] py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5 lg:grid-cols-[180px_150px_minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-4">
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
          status={check.status}
          label={label}
          readOnly={readOnly}
          onChange={onStatus}
        />
      </div>
      <InlineText
        label={`${label} link`}
        value={check.link}
        placeholder="Paste a link (Drive, Doc, artifact)"
        readOnly={readOnly}
        onSave={(value) => onText({ link: value })}
        className="sm:col-span-2 lg:col-span-1"
      />
      <InlineText
        label={`${label} note`}
        value={check.notes}
        placeholder="Feedback or what is missing"
        readOnly={readOnly}
        onSave={(value) => onText({ notes: value })}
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
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono text-[10px] text-muted-foreground"
          >
            {state === "saving" ? "Saving" : "Saved"}
          </span>
        )}
      </div>
    </div>
  );
}

export function SetupChip({ status }: { status: SetupStatus | null }) {
  if (!status) return <span className="text-xs text-muted-foreground">—</span>;
  return <Chip tone={setupStatusTone[status]}>{status}</Chip>;
}
