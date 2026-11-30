import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ClientStatusDefinition } from "@/features/portfolio/client-statuses";
import type { LookupFieldState } from "@/components/client/use-client-lookup-options";
import {
  CLIENT_OFFERS,
  CLIENT_PHASES,
  ONBOARDING_FORM_STATUS,
  type AccountManager,
  amDisplayName,
} from "@/lib/am";
import { cn } from "@/lib/utils";

export type ClientFieldValues = Record<string, string>;

const controlClass =
  "h-9 w-full rounded-lg border border-input bg-card px-3 text-sm shadow-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";

function Field({
  id,
  label,
  hint,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id} className="text-[13px] font-semibold">
        {label}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Section({
  title,
  children,
  columns = "sm:grid-cols-2 xl:grid-cols-3",
}: {
  /** Section number; no longer shown (the title alone labels the section). */
  eyebrow?: string;
  title: string;
  children: ReactNode;
  columns?: string;
}) {
  return (
    <section className="grid gap-4 border-t border-border px-[18px] py-5 first:border-t-0 sm:px-5 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-8">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      <div className={cn("grid grid-cols-1 gap-4", columns)}>{children}</div>
    </section>
  );
}

/**
 * Every editable client field in four sections. Shared by the client Summary
 * tab and the new-client page, so both forms read and lay out the same way.
 */
export function ClientFieldsSections({
  values,
  onChange,
  statusOptions,
  accountManagers,
  clientPartnerField,
  nicheField,
  closeModelField,
  crmField,
  canAssignOwner,
  ownerLockedName,
  ownerLockedHint,
}: {
  values: ClientFieldValues;
  onChange: (key: string, value: string) => void;
  statusOptions: ClientStatusDefinition[];
  accountManagers: AccountManager[];
  /** Client Partner picker: active CPs from the list (plus the client's own, if archived). */
  clientPartnerField: LookupFieldState;
  /** Niche picker: active niches from the list (plus the client's own, if archived). */
  nicheField: LookupFieldState;
  /** Close model picker: active entries from the list (plus the client's own, if archived). */
  closeModelField: LookupFieldState;
  /** CRM picker: active entries from the list (plus the client's own, if archived). */
  crmField: LookupFieldState;
  /** Managers pick the internal owner (an app user); everyone else sees it read-only. */
  canAssignOwner: boolean;
  ownerLockedName: string;
  ownerLockedHint: string;
}) {
  const text = (
    key: string,
    label: string,
    options: { required?: boolean; hint?: string } = {},
  ) => (
    <Field id={`client-${key}`} label={options.required ? `${label} *` : label} hint={options.hint}>
      <Input
        id={`client-${key}`}
        value={values[key] ?? ""}
        required={options.required}
        onChange={(event) => onChange(key, event.target.value)}
        className="rounded-lg bg-card"
      />
    </Field>
  );

  const amount = (key: string, label: string) => (
    <Field id={`client-${key}`} label={label}>
      <div className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
          $
        </span>
        <Input
          id={`client-${key}`}
          inputMode="decimal"
          value={values[key] ?? ""}
          onChange={(event) => onChange(key, event.target.value)}
          className="rounded-lg bg-card pl-6 tabular-nums"
        />
      </div>
    </Field>
  );

  const select = (
    key: string,
    label: string,
    options: readonly string[],
    emptyLabel: string | null = "Not set",
  ) => (
    <Field id={`client-${key}`} label={label}>
      <select
        id={`client-${key}`}
        value={values[key] ?? ""}
        onChange={(event) => onChange(key, event.target.value)}
        className={controlClass}
      >
        {emptyLabel !== null && <option value="">{emptyLabel}</option>}
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </Field>
  );

  /** A list field (Client Partner, Niche, Close model, CRM): stores the entry id, empty = none. */
  const lookup = (key: string, label: string, field: LookupFieldState, hint?: string) => (
    <Field id={`client-${key}`} label={label} hint={field.problem ?? hint}>
      <select
        id={`client-${key}`}
        value={values[key] ?? ""}
        onChange={(event) => onChange(key, event.target.value)}
        aria-busy={field.loading || undefined}
        className={controlClass}
      >
        <option value="">{field.loading ? "Loading..." : "None"}</option>
        {field.options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );

  const long = (key: string, label: string, placeholder: string, className?: string) => (
    <Field id={`client-${key}`} label={label} className={className}>
      <Textarea
        id={`client-${key}`}
        rows={3}
        value={values[key] ?? ""}
        placeholder={placeholder}
        onChange={(event) => onChange(key, event.target.value)}
        className="rounded-lg bg-card"
      />
    </Field>
  );

  return (
    <div>
      <Section eyebrow="01" title="Client">
        {text("name", "Client name", { required: true })}
        {text("business", "Business")}
        {lookup(
          "client_partner_id",
          "Client Partner",
          clientPartnerField,
          "The CP who talks to the client.",
        )}
        {canAssignOwner ? (
          <Field
            id="client-assigned_am_id"
            label="Owner"
            hint="Internal user who can see and edit this client."
          >
            <select
              id="client-assigned_am_id"
              value={values["assigned_am_id"] ?? ""}
              onChange={(event) => onChange("assigned_am_id", event.target.value)}
              className={controlClass}
            >
              <option value="">No owner</option>
              {accountManagers.map((am) => (
                <option key={am.id} value={am.id}>
                  {amDisplayName(am)}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field id="client-assigned_am_id" label="Owner" hint={ownerLockedHint}>
            <Input
              id="client-assigned_am_id"
              value={ownerLockedName}
              disabled
              className="rounded-lg"
            />
          </Field>
        )}
        <Field id="client-status_id" label="Status *">
          <select
            id="client-status_id"
            value={values["status_id"] ?? ""}
            onChange={(event) => onChange("status_id", event.target.value)}
            required
            className={controlClass}
          >
            <option value="" disabled>
              Select status
            </option>
            {statusOptions.map((status) => (
              <option key={status.id} value={status.id}>
                {status.name}
                {status.is_active ? "" : " (archived)"}
              </option>
            ))}
          </select>
        </Field>
        {lookup("niche_id", "Niche", nicheField)}
        {select("onboarding_form", "Onboarding form", ONBOARDING_FORM_STATUS)}
      </Section>

      <Section eyebrow="02" title="Delivery">
        {select("phase", "Stage", CLIENT_PHASES, null)}
        {long(
          "next_step",
          "Next step",
          "What happens next, and who owns it",
          "sm:col-span-2 xl:col-span-1",
        )}
        {long(
          "missing_from_client",
          "Missing from client",
          "Logo, photos, ad account access...",
          "sm:col-span-2 xl:col-span-1",
        )}
      </Section>

      <Section eyebrow="03" title="Offer and media">
        {select("offer", "Offer", CLIENT_OFFERS)}
        {amount("ticket", "Ticket (USD)")}
        {lookup("close_model_id", "Close model", closeModelField)}
        {amount("monthly_ad_budget", "Monthly ad budget (USD)")}
        {text("ad_account_id", "Ad account ID")}
        {lookup("crm_id", "CRM", crmField)}
        {text("website_platform", "Website platform")}
      </Section>

      <Section eyebrow="04" title="Links and notes" columns="sm:grid-cols-2">
        {long("links", "Links", "Drive folder, docs, funnel previews (one per line)")}
        {long("notes", "Notes", "Anything the team should know")}
      </Section>
    </div>
  );
}
