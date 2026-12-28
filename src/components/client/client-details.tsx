import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { GroupedList } from "@/components/app/grouped-list";
import { NumberMaskInput } from "@/components/app/metrics";
import { SectionTitle } from "@/components/app/page-band";
import { useClientLookupOptions } from "@/components/client/use-client-lookup-options";
import { useSaveClientField } from "@/components/client/use-save-client-field";
import { canAccess } from "@/features/management/access-control";
import { useAccountManagers, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import {
  activeClientStatuses,
  clientStatusDot,
  clientStatusFor,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import {
  clientRequirementsQuery,
  getClientRequirements,
} from "@/features/operations/api/requirement-queries";
import {
  requirementsLost,
  requirementsLostText,
} from "@/features/operations/model/requirement-safeguards";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { parseClientLinks, type ClientFieldKey } from "@/features/portfolio/client-page-model";
import {
  EXPECTED_LAUNCH_MAX,
  EXPECTED_LAUNCH_MIN,
  LAUNCHED_ON_MAX,
  LAUNCHED_ON_MIN,
  formatLaunchDate,
} from "@/features/portfolio/launch-model";
import { CLIENT_OFFERS, CLIENT_PHASES, ONBOARDING_FORM_STATUS, amDisplayName } from "@/lib/am";
import { formatUsMoney, parseUsNumber } from "@/lib/us-format";
import { cn } from "@/lib/utils";

type Option = { value: string; label: string };

type Editor =
  | { kind: "text"; placeholder?: string }
  | { kind: "money" }
  /** Native date picker (value YYYY-MM-DD); empty clears the field. */
  | { kind: "date"; min: string; max: string; clearLabel: string }
  | {
      kind: "select";
      options: Option[];
      /** Label of the "not set" option; null when the field can't be empty. */
      emptyLabel: string | null;
      loading?: boolean;
      problem?: string | null;
    };

const rowBase = "flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2.5 text-sm";
const valueClass = "min-w-0 text-right font-medium break-words";

function Empty() {
  return <span className="font-normal text-muted-foreground">—</span>;
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="font-normal text-muted-foreground">{children}</span>;
}

/** Same value for the purpose of "did the user change it" (money compares numbers). */
function sameValue(kind: Editor["kind"], a: string, b: string) {
  if (kind === "money") {
    const left = a.trim() === "" ? null : parseUsNumber(a);
    const right = b.trim() === "" ? null : parseUsNumber(b);
    if (left !== null || right !== null) return left === right;
  }
  return a.trim() === b.trim();
}

/**
 * One iOS-style detail row: label left, value right. Writers click it (or
 * press Enter / Space) to edit in place; Enter or a pick saves, Esc cancels,
 * leaving a text field saves it.
 */
function DetailRow({
  label,
  display,
  editValue,
  editor,
  readOnly,
  onSave,
}: {
  label: string;
  display: ReactNode;
  /** The value the editor starts with (US money text for money fields). */
  editValue: string;
  editor: Editor;
  readOnly: boolean;
  onSave: (value: string) => Promise<boolean>;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(editValue);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const skipBlur = useRef(false);
  const focusRowNext = useRef(false);
  const rowRef = useRef<HTMLButtonElement>(null);
  const controlRef = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (editing || !focusRowNext.current) return;
    focusRowNext.current = false;
    rowRef.current?.focus();
  }, [editing]);

  function start() {
    skipBlur.current = false;
    setDraft(editValue);
    setEditing(true);
  }

  function stop(focusRow: boolean) {
    focusRowNext.current = focusRow;
    setEditing(false);
  }

  async function commit(value: string, focusRow: boolean, clearing = false) {
    if (savingRef.current) return;
    // A half-typed date reads as "" in a date input: cancel instead of clearing it.
    if (
      editor.kind === "date" &&
      value === "" &&
      !clearing &&
      controlRef.current?.validity.badInput
    ) {
      setDraft(editValue);
      stop(focusRow);
      return;
    }
    if (sameValue(editor.kind, value, editValue)) {
      stop(focusRow);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    const ok = await onSave(value);
    savingRef.current = false;
    setSaving(false);
    if (ok) {
      stop(focusRow);
    } else {
      skipBlur.current = false;
      controlRef.current?.focus();
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      skipBlur.current = true;
      setDraft(editValue);
      stop(true);
    } else if (event.key === "Enter" && editor.kind !== "select") {
      event.preventDefault();
      skipBlur.current = true;
      void commit(draft, true);
    }
  }

  function onBlur(event?: React.FocusEvent) {
    // Tabbing from a date to its Clear button keeps the row open.
    if (event?.relatedTarget && event.relatedTarget === clearRef.current) return;
    if (skipBlur.current) {
      skipBlur.current = false;
      return;
    }
    if (editor.kind === "select") {
      if (!savingRef.current) stop(false);
      return;
    }
    void commit(draft, false);
  }

  if (readOnly) {
    return (
      <li className={rowBase}>
        <span className="shrink-0 text-muted-foreground">{label}</span>
        <span className={valueClass}>{display}</span>
      </li>
    );
  }

  if (!editing) {
    return (
      <li>
        <button
          ref={rowRef}
          type="button"
          onClick={start}
          className={cn(
            rowBase,
            "cursor-pointer text-left transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
          )}
        >
          <span className="shrink-0 text-muted-foreground">
            <span className="sr-only">Edit </span>
            {label}
          </span>
          <span className={valueClass}>{display}</span>
        </button>
      </li>
    );
  }

  const controlClass =
    "h-8 w-full max-w-[260px] rounded-md border-primary bg-card px-2 text-right text-sm shadow-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <li className={cn(rowBase, "bg-primary-soft/60")} aria-busy={saving || undefined}>
      <label htmlFor={id} className="shrink-0 text-muted-foreground">
        {label}
      </label>
      <div className="flex min-w-0 flex-1 flex-col items-end gap-1">
        {editor.kind === "select" ? (
          <select
            ref={controlRef}
            id={id}
            autoFocus
            value={draft}
            disabled={saving}
            aria-busy={editor.loading || undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              void commit(event.target.value, true);
            }}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            className={cn(controlClass, "border [text-align-last:right]")}
          >
            {editor.emptyLabel !== null && (
              <option value="">{editor.loading ? "Loading..." : editor.emptyLabel}</option>
            )}
            {editor.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : editor.kind === "money" ? (
          <NumberMaskInput
            ref={controlRef}
            id={id}
            autoFocus
            format="money"
            value={draft}
            disabled={saving}
            onChange={setDraft}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            placeholder="$0.00"
            className={controlClass}
          />
        ) : editor.kind === "date" ? (
          <div className="flex w-full max-w-[260px] items-center justify-end gap-2">
            <Input
              ref={controlRef}
              id={id}
              type="date"
              autoFocus
              value={draft}
              min={editor.min}
              max={editor.max}
              disabled={saving}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              onBlur={onBlur}
              className={cn(controlClass, "min-w-0 flex-1 tabular-nums")}
            />
            {editValue !== "" && (
              <button
                ref={clearRef}
                type="button"
                disabled={saving}
                // Mouse: keep the input focused so its blur does not save first.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  skipBlur.current = true;
                  setDraft("");
                  void commit("", true, true);
                }}
                onBlur={(event) => {
                  if (event.relatedTarget !== controlRef.current && !savingRef.current) {
                    stop(false);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setDraft(editValue);
                    stop(true);
                  }
                }}
                aria-label={editor.clearLabel}
                className="shrink-0 rounded-md px-1.5 text-xs font-semibold text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                Clear
              </button>
            )}
          </div>
        ) : (
          <Input
            ref={controlRef}
            id={id}
            autoFocus
            value={draft}
            disabled={saving}
            placeholder={editor.placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            className={controlClass}
          />
        )}
        {editor.kind === "select" && editor.problem && (
          <span className="text-right text-xs text-muted-foreground">{editor.problem}</span>
        )}
        {saving && (
          <span role="status" className="text-xs text-muted-foreground">
            Saving...
          </span>
        )}
      </div>
    </li>
  );
}

function moneyText(value: number | null) {
  return value == null ? "" : formatUsMoney(value);
}

/** Whether the signed-in user may edit a client's detail fields (Client Partners included). */
function useCanEditDetails() {
  const { data: profile } = useCurrentProfile();
  return canAccess(profile?.role, "clients.edit_details");
}

/**
 * Saves a close model change, then names the requirements with work that no
 * longer apply to the client. A failed check never stops the save.
 */
function useLostRequirementsNotice(clientId: string) {
  const queryClient = useQueryClient();
  return async (save: () => Promise<boolean>) => {
    const query = clientRequirementsQuery(clientId);
    const before = await queryClient.fetchQuery(query).catch(() => undefined);
    const ok = await save();
    if (ok && before) {
      void getClientRequirements(clientId)
        .then((after) => {
          const lost = requirementsLost(before, after);
          if (lost.length === 0) return;
          toast.warning("Requirements with work no longer apply to this client", {
            description: requirementsLostText(lost),
            duration: 12_000,
          });
        })
        .catch(() => undefined);
    }
    return ok;
  };
}

/**
 * The Details group of the Overview tab: every client field as a grouped row,
 * edited in place one at a time. Viewers see the same rows read-only. Client
 * Partners edit the detail fields and Status but not Client Partner or Stage; the
 * Media Buyer row is editable by admins and managers only.
 */
export function ClientDetails({ client }: { client: ClientOverviewRow }) {
  const canWrite = useCanWrite();
  const canEditDetails = useCanEditDetails();
  const { data: profile } = useCurrentProfile();
  const canAssignMediaBuyer = canAccess(profile?.role, "clients.assign_media_buyer");
  const canEditStatus = canAccess(profile?.role, "clients.edit_status");
  // Launch dates: Media Buyer and above (0024); Client Partners and viewers read them.
  const canEditLaunchDates = canAccess(profile?.role, "clients.edit_launch_dates");
  const { data: accountManagers } = useAccountManagers();
  const { data: clientStatuses } = useClientStatuses();
  const save = useSaveClientField(client);
  const warnLostRequirements = useLostRequirementsNotice(client.client_id);
  const lookups = useClientLookupOptions({
    clientPartnerId: client.client_partner_id,
    clientPartnerName: client.client_partner,
    nicheId: client.niche_id,
    closeModelId: client.close_model_id,
    closeModelName: client.close_model_name,
    crmId: client.crm_id,
    crmName: client.crm_name,
  });

  const status = clientStatusFor(clientStatuses, client.status_id, client.status_behavior);
  const statusOptions = useMemo(() => {
    const active = activeClientStatuses(clientStatuses);
    const list = status && !status.is_active ? [status, ...active] : active;
    return list.map((entry) => ({
      value: entry.id,
      label: entry.is_active ? entry.name : `${entry.name} (archived)`,
    }));
  }, [clientStatuses, status]);
  const ownerOptions = useMemo(
    () => (accountManagers ?? []).map((am) => ({ value: am.id, label: amDisplayName(am) })),
    [accountManagers],
  );
  const owner = (accountManagers ?? []).find((am) => am.id === client.assigned_am_id) ?? null;

  const lookupEditor = (
    field: (typeof lookups)["niche"],
    emptyLabel: string | null = "None",
  ): Editor => ({
    kind: "select",
    options: field.options.map((option) => ({ value: option.id, label: option.label })),
    emptyLabel,
    loading: field.loading,
    problem: field.problem,
  });
  const listEditor = (options: readonly string[], emptyLabel: string | null): Editor => ({
    kind: "select",
    options: options.map((option) => ({ value: option, label: option })),
    emptyLabel,
  });

  const rows: Array<{
    key: ClientFieldKey;
    label: string;
    display: ReactNode;
    editValue: string;
    editor: Editor;
    readOnly?: boolean;
  }> = [
    {
      key: "client_partner_id",
      label: "Client Partner",
      display: client.client_partner?.trim() || <Empty />,
      editValue: client.client_partner_id ?? "",
      editor: lookupEditor(lookups.clientPartner),
      readOnly: !canWrite,
    },
    {
      key: "assigned_am_id",
      label: "Media Buyer",
      display: owner ? amDisplayName(owner) : <Empty />,
      editValue: client.assigned_am_id ?? "",
      editor: { kind: "select", options: ownerOptions, emptyLabel: "No Media Buyer" },
      readOnly: !canAssignMediaBuyer,
    },
    {
      key: "status_id",
      label: "Status",
      display: (
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              "size-2 shrink-0 rounded-full",
              clientStatusDot(status?.color ?? client.status_color),
            )}
          />
          {status?.name ?? client.status_name}
        </span>
      ),
      editValue: status?.id ?? client.status_id,
      editor: { kind: "select", options: statusOptions, emptyLabel: null },
      readOnly: !canEditStatus,
    },
    {
      key: "expected_launch_date",
      label: "Expected ads launch",
      display: formatLaunchDate(client.expected_launch_date) ?? <Muted>Not set</Muted>,
      editValue: client.expected_launch_date ?? "",
      editor: {
        kind: "date",
        min: EXPECTED_LAUNCH_MIN,
        max: EXPECTED_LAUNCH_MAX,
        clearLabel: "Clear the expected ads launch",
      },
      readOnly: !canEditLaunchDates,
    },
    {
      key: "launched_on",
      label: "Ads live since",
      display: formatLaunchDate(client.launched_on) ?? <Muted>Ads not live yet</Muted>,
      editValue: client.launched_on ?? "",
      editor: {
        kind: "date",
        min: LAUNCHED_ON_MIN,
        max: LAUNCHED_ON_MAX,
        clearLabel: "Clear the ads live date",
      },
      readOnly: !canEditLaunchDates,
    },
    {
      key: "phase",
      label: "Stage",
      display: client.phase,
      editValue: client.phase,
      editor: listEditor(CLIENT_PHASES, null),
      readOnly: !canWrite,
    },
    {
      key: "offer",
      label: "Offer",
      display: client.offer ?? <Empty />,
      editValue: client.offer ?? "",
      editor: listEditor(CLIENT_OFFERS, "Not set"),
    },
    {
      key: "niche_id",
      label: "Niche",
      display: client.niche_name ?? <Empty />,
      editValue: client.niche_id ?? "",
      editor: lookupEditor(lookups.niche),
    },
    {
      key: "ticket",
      label: "Ticket",
      display: client.ticket == null ? <Empty /> : formatUsMoney(client.ticket),
      editValue: moneyText(client.ticket),
      editor: { kind: "money" },
    },
    {
      key: "close_model_id",
      label: "Close model",
      display: client.close_model_name ?? <Empty />,
      editValue: client.close_model_id ?? "",
      // Once set, a close model can be changed but not cleared (0027): it decides
      // the client's checklist.
      editor: lookupEditor(
        lookups.closeModel,
        client.close_model_id ? null : "Choose a close model",
      ),
    },
    {
      key: "crm_id",
      label: "CRM",
      display: client.crm_name ?? <Empty />,
      editValue: client.crm_id ?? "",
      editor: lookupEditor(lookups.crm),
    },
    {
      key: "monthly_ad_budget",
      label: "Monthly ad budget",
      display:
        client.monthly_ad_budget == null ? <Empty /> : formatUsMoney(client.monthly_ad_budget),
      editValue: moneyText(client.monthly_ad_budget),
      editor: { kind: "money" },
    },
    {
      key: "ad_account_id",
      label: "Ad account ID",
      display: client.ad_account_id ?? <Empty />,
      editValue: client.ad_account_id ?? "",
      editor: { kind: "text", placeholder: "act_123456789" },
    },
    {
      key: "onboarding_form",
      label: "Onboarding form",
      display: client.onboarding_form ?? <Empty />,
      editValue: client.onboarding_form ?? "",
      editor: listEditor(ONBOARDING_FORM_STATUS, "Not set"),
    },
    {
      key: "name",
      label: "Name",
      display: client.name,
      editValue: client.name,
      editor: { kind: "text" },
    },
    {
      key: "business",
      label: "Company",
      display: client.business ?? <Empty />,
      editValue: client.business ?? "",
      editor: { kind: "text" },
    },
  ];

  return (
    <section aria-labelledby="client-details-title" className="space-y-3">
      <SectionTitle id="client-details-title" title="Details" />
      <GroupedList>
        {rows.map((row) => (
          <DetailRow
            key={row.key}
            label={row.label}
            display={row.display}
            editValue={row.editValue}
            editor={row.editor}
            readOnly={!canEditDetails || Boolean(row.readOnly)}
            onSave={
              row.key === "close_model_id"
                ? (value) => warnLostRequirements(() => save(row.key, value, row.label))
                : (value) => save(row.key, value, row.label)
            }
          />
        ))}
      </GroupedList>
      {canEditDetails && (
        <p className="-mt-1 text-xs text-muted-foreground">
          Click a row to edit it. Enter saves, Esc cancels.
        </p>
      )}
    </section>
  );
}

/**
 * The Links group: each line of the client's `links` field as a row that
 * opens the link. Writers edit the whole list in place (one link per line).
 */
export function ClientLinks({ client }: { client: ClientOverviewRow }) {
  const canWrite = useCanEditDetails();
  const save = useSaveClientField(client);
  const id = useId();
  const links = parseClientLinks(client.links);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(client.links ?? "");
  const [saving, setSaving] = useState(false);
  const skipBlur = useRef(false);
  const editRowRef = useRef<HTMLButtonElement>(null);
  const focusEditRow = useRef(false);

  useEffect(() => {
    if (editing || !focusEditRow.current) return;
    focusEditRow.current = false;
    editRowRef.current?.focus();
  }, [editing]);

  function stop(focusRow: boolean) {
    focusEditRow.current = focusRow;
    setEditing(false);
  }

  async function commit(focusRow: boolean) {
    if (saving) return;
    if (draft.trim() === (client.links ?? "").trim()) {
      stop(focusRow);
      return;
    }
    setSaving(true);
    const ok = await save("links", draft, "Links");
    setSaving(false);
    if (ok) stop(focusRow);
    else skipBlur.current = false;
  }

  return (
    <section aria-labelledby="client-links-title" className="space-y-3">
      <SectionTitle id="client-links-title" title="Links" />
      <GroupedList>
        {editing ? (
          <li className="space-y-2 bg-primary-soft/60 px-4 py-3" aria-busy={saving || undefined}>
            <label htmlFor={id} className="block text-sm text-muted-foreground">
              One link per line, for example "Drive folder: https://..."
            </label>
            <Textarea
              id={id}
              autoFocus
              rows={4}
              value={draft}
              disabled={saving}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  skipBlur.current = true;
                  setDraft(client.links ?? "");
                  stop(true);
                } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  skipBlur.current = true;
                  void commit(true);
                }
              }}
              onBlur={() => {
                if (skipBlur.current) {
                  skipBlur.current = false;
                  return;
                }
                void commit(false);
              }}
              className="rounded-md border-primary bg-card text-sm"
            />
            <p className="text-xs text-muted-foreground" role={saving ? "status" : undefined}>
              {saving ? "Saving..." : "Ctrl+Enter or leaving the field saves. Esc cancels."}
            </p>
          </li>
        ) : (
          <>
            {links.length === 0 && !canWrite && (
              <li className={cn(rowBase, "text-muted-foreground")}>No links yet.</li>
            )}
            {links.map((link, index) => (
              <li key={`${index}-${link.label}`}>
                {link.href ? (
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    title={link.href}
                    className={cn(
                      rowBase,
                      "transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                    )}
                  >
                    <span className="min-w-0 truncate">{link.label}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium text-primary">
                      Open <ExternalLink className="size-3.5" aria-hidden="true" />
                      <span className="sr-only">(opens in a new tab)</span>
                    </span>
                  </a>
                ) : (
                  <span className={cn(rowBase, "justify-start")}>
                    <span className="min-w-0 break-words">{link.label}</span>
                  </span>
                )}
              </li>
            ))}
            {canWrite && (
              <li>
                <button
                  ref={editRowRef}
                  type="button"
                  onClick={() => {
                    skipBlur.current = false;
                    setDraft(client.links ?? "");
                    setEditing(true);
                  }}
                  className={cn(
                    rowBase,
                    "cursor-pointer font-medium text-primary transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                  )}
                >
                  {links.length === 0 ? "Add links" : "Edit links"}
                </button>
              </li>
            )}
          </>
        )}
      </GroupedList>
    </section>
  );
}
