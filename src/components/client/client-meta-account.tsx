import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/app/chip";
import { GroupedList } from "@/components/app/grouped-list";
import { SectionTitle } from "@/components/app/page-band";
import { UpdatedAgo } from "@/components/app/source-label";
import { toneClass } from "@/components/app/status-tone";
import { invalidateAfterWrite } from "@/features/data-sync";
import { canAccess } from "@/features/management/access-control";
import { useCanWrite, useCurrentProfile } from "@/features/management/queries";
import { useSaveClientField } from "@/components/client/use-save-client-field";
import {
  META_STATE_DISPLAY,
  metaAccountLabel,
  metaEventOptions,
  metaProblemText,
  type ClientMetaStatus,
} from "@/features/media-buying/meta-model";
import {
  clientMetaStatusQuery,
  setMetaEvents,
  syncClientMeta,
  useClientMetaStatus,
  useMetaAccounts,
} from "@/features/media-buying/meta-queries";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { useClientOverview } from "@/features/portfolio/queries";
import { runWrite } from "@/lib/db";
import { cn } from "@/lib/utils";

const rowClass = "flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 text-sm";
const labelClass = "shrink-0 text-muted-foreground";
const selectClass =
  "w-full min-w-0 cursor-pointer rounded-lg bg-card px-2 text-[13px] font-medium shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 dark:bg-fill";
const valueClass = "min-w-0 text-right font-medium break-words";

type MetaEvents = Pick<ClientMetaStatus, "lead_action_type" | "purchase_action_type">;

/**
 * The client's Meta ad account: connection state, last sync and the events that
 * count as leads and purchases. Hidden while the database does not have
 * client_meta_status.
 */
export function ClientMetaAccount({ client }: { client: ClientOverviewRow }) {
  const clientId = client.client_id;
  const hasAccount = Boolean(client.ad_account_id?.trim());
  const { data: profile } = useCurrentProfile();
  const canSync = canAccess(profile?.role, "clients.sync_meta");
  const query = useClientMetaStatus(clientId);
  const status = query.data;

  if (!status && !query.isError) return null;
  // An ID just removed reads as not connected before the status is read again.
  const display = META_STATE_DISPLAY[hasAccount && status ? status.state : "not_connected"];

  return (
    <section aria-labelledby="client-meta-title" className="space-y-3">
      <SectionTitle
        id="client-meta-title"
        title="Meta ad account"
        aside={
          status && (
            <Chip tone={toneClass[display.tone]}>
              <span className="sr-only">Connection: </span>
              {display.label}
            </Chip>
          )
        }
      />
      {!status ? (
        <p className="rounded-xl bg-card px-4 py-3 text-sm text-muted-foreground shadow-card">
          The Meta connection couldn't be loaded.{" "}
          <button
            type="button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            className="rounded-sm font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
          >
            Try again
          </button>
        </p>
      ) : !hasAccount ? (
        <p className="rounded-xl bg-card px-4 py-3 text-sm text-muted-foreground shadow-card">
          Add the Ad account ID to connect Meta.
        </p>
      ) : (
        <Connection clientId={clientId} status={status} canSync={canSync} />
      )}
      {status && canSync && <AccountPicker client={client} />}
    </section>
  );
}

/**
 * Picks one of the accounts the Meta token can read and saves it in Ad account
 * ID, the same field the Details group edits. If the list fails, that typed
 * field is the way in.
 */
function AccountPicker({ client }: { client: ClientOverviewRow }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const accounts = useMetaAccounts(open);
  const { data: clients } = useClientOverview();
  const save = useSaveClientField(client);
  const nameOf = (clientId: string) => {
    const row = clients?.find((entry) => entry.client_id === clientId);
    return row ? row.business || row.name : "another client";
  };

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        Choose account
      </Button>
    );
  }
  if (accounts.isError && !accounts.isFetching) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Couldn't load the accounts: {accounts.error.message} Type the Ad account ID in Details
        instead.
      </p>
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!choice) return;
    setSaving(true);
    const ok = await save("ad_account_id", choice, "Ad account ID");
    setSaving(false);
    if (ok) {
      setChoice("");
      setOpen(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="space-y-2 rounded-xl bg-card p-4 shadow-card"
    >
      <label htmlFor={id} className="block text-sm text-muted-foreground">
        Accounts shared with Media Scaling
      </label>
      <select
        id={id}
        value={choice}
        disabled={saving || !accounts.data}
        aria-busy={accounts.isFetching || undefined}
        onChange={(event) => setChoice(event.target.value)}
        className={cn(selectClass, "h-9")}
      >
        <option value="">
          {!accounts.data
            ? "Loading accounts..."
            : accounts.data.length === 0
              ? "No accounts shared yet"
              : "Choose an account"}
        </option>
        {(accounts.data ?? []).map((account) => (
          <option key={account.ad_account_id} value={account.ad_account_id}>
            {metaAccountLabel(account, client.client_id, nameOf)}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">Only accounts in USD count in the results.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => {
            setChoice("");
            setOpen(false);
          }}
        >
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving || !choice}>
          {saving ? "Saving..." : "Use this account"}
        </Button>
      </div>
    </form>
  );
}

function Connection({
  clientId,
  status,
  canSync,
}: {
  clientId: string;
  status: ClientMetaStatus;
  canSync: boolean;
}) {
  const queryClient = useQueryClient();
  const canChooseEvents = useCanWrite();
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const problem = metaProblemText(status);
  // The events come from the account, so there is nothing to choose before the first sync.
  const eventsDisabled = saving || status.state === "never_synced";

  async function syncNow() {
    setSyncing(true);
    const result = await syncClientMeta(clientId).catch((error: Error) => ({
      ok: false as const,
      error: error.message,
    }));
    setSyncing(false);
    if (result.ok) toast.success("Meta numbers updated");
    else toast.error("Couldn't sync this ad account", { description: result.error });
    // A failed sync also saves its error on the connection.
    void invalidateAfterWrite(queryClient, "meta");
  }

  async function saveEvents(change: Partial<MetaEvents>) {
    const events: MetaEvents = {
      lead_action_type: status.lead_action_type,
      purchase_action_type: status.purchase_action_type,
      ...change,
    };
    setSaving(true);
    const ok = await runWrite(setMetaEvents(clientId, events), {
      error: "Couldn't save the Meta event",
      success: "Meta event saved",
    });
    setSaving(false);
    if (!ok) return;
    queryClient.setQueryData(clientMetaStatusQuery(clientId).queryKey, (current) =>
      current ? { ...current, ...events } : current,
    );
    void invalidateAfterWrite(queryClient, "meta");
  }

  return (
    <>
      <GroupedList>
        <li className={rowClass}>
          <span className={labelClass}>Account</span>
          <span className={valueClass}>
            {status.account_name ?? status.ad_account_id ?? (
              <span className="font-normal text-muted-foreground">—</span>
            )}
          </span>
        </li>
        <li className={rowClass}>
          <span className={labelClass}>Last sync</span>
          <span className={valueClass}>
            {status.last_success_at ? (
              <UpdatedAgo at={status.last_success_at} />
            ) : (
              <span className="font-normal text-muted-foreground">Never</span>
            )}
          </span>
        </li>
        {problem && (
          <li className="px-4 py-2.5 text-[13px] break-words text-destructive">{problem}</li>
        )}
        <EventRow
          label="Lead event"
          value={status.lead_action_type}
          available={status.available_action_types}
          emptyLabel="Default (lead)"
          readOnly={!canChooseEvents}
          disabled={eventsDisabled}
          onChange={(value) => void saveEvents({ lead_action_type: value })}
        />
        <EventRow
          label="Purchase event"
          value={status.purchase_action_type}
          available={status.available_action_types}
          emptyLabel="None (typed in reports)"
          readOnly={!canChooseEvents}
          disabled={eventsDisabled}
          onChange={(value) => void saveEvents({ purchase_action_type: value })}
        />
      </GroupedList>
      {canSync && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={syncing}
          aria-busy={syncing || undefined}
          onClick={() => void syncNow()}
        >
          {syncing ? "Syncing..." : "Sync now"}
        </Button>
      )}
    </>
  );
}

function EventRow({
  label,
  value,
  available,
  emptyLabel,
  readOnly,
  disabled,
  onChange,
}: {
  label: string;
  value: string | null;
  available: readonly string[];
  /** Text of the default (null) choice. */
  emptyLabel: string;
  readOnly: boolean;
  disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  if (readOnly) {
    return (
      <li className={rowClass}>
        <span className={labelClass}>{label}</span>
        <span className={valueClass}>{value ?? emptyLabel}</span>
      </li>
    );
  }
  return (
    <li className={rowClass}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value || null)}
        className={cn(selectClass, "h-8 max-w-[220px]")}
      >
        <option value="">{emptyLabel}</option>
        {metaEventOptions(available, value).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </li>
  );
}
