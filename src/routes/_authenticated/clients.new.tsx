import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { canAccess, canWrite, newClientMediaBuyerId } from "@/features/management/access-control";
import { invalidateAfterWrite } from "@/features/data-sync";
import { activeClientStatuses, useClientStatuses } from "@/features/portfolio/client-statuses";
import { clientPayloadFromForm } from "@/features/portfolio/client-fields";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { NumberMaskInput } from "@/components/app/metrics";
import { PageHeader } from "@/components/app/page-band";
import {
  useClientLookupOptions,
  type LookupFieldState,
} from "@/components/client/use-client-lookup-options";
import { EXPECTED_LAUNCH_MAX, EXPECTED_LAUNCH_MIN } from "@/features/portfolio/launch-model";
import { CLIENT_OFFERS } from "@/lib/am";
import { parseUsNumber } from "@/lib/us-format";
import {
  DUPLICATE_CLIENT_MESSAGE,
  clientIdentityError,
  findClientByIdentity,
} from "@/lib/client-identity";
import {
  CLOSE_MODEL_REQUIRED_MESSAGE,
  missingFieldsMessage,
} from "@/features/operations/model/close-model-scope";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/clients/new")({
  head: () => ({
    meta: [
      { title: "New client | Media Buying Hub" },
      {
        name: "description",
        content: "Register a new client. Its stage requirements are created automatically.",
      },
      { property: "og:title", content: "New client | Media Buying Hub" },
      { property: "og:description", content: "Client registration." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("clients.create"),
  component: NewClientPage,
});

/**
 * The fields a new client needs; everything else can wait for the client page.
 * Close model is required since 0027: it decides the client's checklist.
 */
const REQUIRED_FIELDS = [
  ["name", "Name"],
  ["business", "Company"],
  ["client_partner_id", "Client Partner"],
  ["offer", "Offer"],
  ["close_model_id", "Close model"],
] as const;

type RequiredKey = (typeof REQUIRED_FIELDS)[number][0];

const groupClass =
  "overflow-hidden rounded-xl bg-card shadow-card [&>li+li]:border-t [&>li+li]:border-separator";
const controlClass =
  "h-9 w-[60%] min-w-0 border-0 bg-transparent px-0 text-right text-[15px] shadow-none placeholder:text-muted-foreground/70 focus-visible:ring-0 focus-visible:outline-none disabled:opacity-60";

/** One row of a grouped form: label left, borderless control right (iOS settings style). */
function FieldRow({
  id,
  label,
  invalid = false,
  children,
}: {
  id: string;
  label: string;
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex min-h-11 items-center justify-between gap-3 px-4 py-1 transition-colors focus-within:bg-primary-soft/60",
        invalid && "bg-destructive-soft/60",
      )}
    >
      <label
        htmlFor={id}
        className={cn(
          "shrink-0 text-[15px]",
          invalid ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {label}
      </label>
      {children}
    </li>
  );
}

function NewClientPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formId = useId();
  const { data: profile } = useCurrentProfile();
  const { data: clientStatuses } = useClientStatuses();
  const lookups = useClientLookupOptions();
  // Same rule as the Clients list: writers with import access get the CSV import.
  const canImport = canWrite(profile?.role) && canAccess(profile?.role, "portfolio.import");
  // A Client Partner creates clients for themselves: the database sets them as the
  // Client Partner, with no Media Buyer, in Onboarding with the default status.
  const isClientPartner = profile?.role === "client_partner";
  const requiredFields = isClientPartner
    ? REQUIRED_FIELDS.filter(([key]) => key !== "client_partner_id")
    : REQUIRED_FIELDS;
  const [values, setValues] = useState<Record<string, string>>({ phase: "Onboarding" });
  const [missing, setMissing] = useState<RequiredKey[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [launchDateInvalid, setLaunchDateInvalid] = useState(false);

  // Default status: the default Onboarding status of the catalog (as before C14).
  useEffect(() => {
    if (values["status_id"]) return;
    const activeStatuses = activeClientStatuses(clientStatuses);
    const defaultStatus =
      activeStatuses.find((status) => status.is_default && status.behavior === "Onboarding") ??
      activeStatuses[0];
    if (defaultStatus) setValues((v) => ({ ...v, status_id: defaultStatus.id }));
  }, [clientStatuses, values]);

  const id = (key: string) => `${formId}-${key}`;
  const set = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    if (missing.includes(key as RequiredKey) && value.trim()) {
      setMissing((current) => current.filter((item) => item !== key));
    }
  };
  const isMissing = (key: RequiredKey) => missing.includes(key);

  const textInput = (key: string, placeholder: string, required = false) => (
    <input
      id={id(key)}
      value={values[key] ?? ""}
      placeholder={placeholder}
      autoComplete="off"
      aria-required={required || undefined}
      aria-invalid={(required && isMissing(key as RequiredKey)) || undefined}
      onChange={(event) => set(key, event.target.value)}
      className={controlClass}
    />
  );

  const listSelect = (
    key: string,
    options: ReadonlyArray<{ value: string; label: string }>,
    placeholder: string,
    { required = false, loading = false }: { required?: boolean; loading?: boolean } = {},
  ) => (
    <select
      id={id(key)}
      value={values[key] ?? ""}
      aria-required={required || undefined}
      aria-invalid={(required && isMissing(key as RequiredKey)) || undefined}
      aria-busy={loading || undefined}
      onChange={(event) => set(key, event.target.value)}
      className={cn(controlClass, "cursor-pointer [text-align-last:right]")}
    >
      <option value="">{loading ? "Loading..." : placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );

  const lookupOptions = (field: LookupFieldState) =>
    field.options.map((option) => ({ value: option.id, label: option.label }));

  const moneyInput = (key: string, placeholder: string) => (
    <NumberMaskInput
      id={id(key)}
      format="money"
      value={values[key] ?? ""}
      placeholder={placeholder}
      onChange={(value) => set(key, value)}
      className={controlClass}
    />
  );

  const listProblems = [lookups.clientPartner, lookups.niche, lookups.closeModel, lookups.crm]
    .map((field) => field.problem)
    .filter((problem): problem is string => Boolean(problem));

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!profile) {
      setError("Your profile is still loading. Please try again.");
      return;
    }
    const empty = requiredFields.filter(([key]) => !values[key]?.trim()).map(([key]) => key);
    if (empty.length > 0) {
      setMissing(empty);
      const labels = requiredFields
        .filter(([key]) => empty.includes(key) && key !== "close_model_id")
        .map(([, l]) => l);
      setError(missingFieldsMessage(labels, empty.includes("close_model_id")));
      document.getElementById(id(empty[0]!))?.focus();
      return;
    }
    const statusId = values["status_id"] ?? "";
    if (!statusId) {
      setError("Client statuses are still loading. Please try again.");
      return;
    }
    // Expected launch date (optional): a half-typed date reads as "" with badInput.
    const launchInput = document.getElementById(id("expected_launch_date")) as HTMLInputElement;
    const launchDate = values["expected_launch_date"]?.trim() ?? "";
    if (
      launchInput?.validity.badInput ||
      (launchDate && (launchDate < EXPECTED_LAUNCH_MIN || launchDate > EXPECTED_LAUNCH_MAX))
    ) {
      setLaunchDateInvalid(true);
      setError("The expected ads launch must be between 2020-01-01 and 2099-12-31.");
      launchInput?.focus();
      return;
    }
    for (const key of ["ticket", "monthly_ad_budget"]) {
      const raw = values[key]?.trim() ?? "";
      if (raw && parseUsNumber(raw) === null) {
        setError("Enter amounts like $5,000.00.");
        return;
      }
    }

    setSaving(true);
    const name = values["name"]!.trim();
    const business = values["business"]!.trim();
    try {
      const existing = await findClientByIdentity(name, business);
      if (existing) {
        setError(DUPLICATE_CLIENT_MESSAGE);
        setSaving(false);
        return;
      }
    } catch (validationError) {
      setError(`Couldn't check for duplicates: ${(validationError as Error).message}`);
      setSaving(false);
      return;
    }

    // Media Buyer: a Media Buyer who creates a client runs it; admins and managers
    // set it later on the client page; Client Partners never set it.
    // Every role that creates clients may set the expected launch date here (0024).
    const form = {
      ...clientPayloadFromForm(values),
      expected_launch_date: launchDate || null,
    };
    let payload;
    if (isClientPartner) {
      // Onboarding with the default status; the database sets the Client Partner.
      const { client_partner_id: _partner, ...details } = form;
      payload = {
        ...details,
        name,
        phase: "Onboarding" as const,
        status_id: statusId,
        assigned_am_id: null,
      };
    } else {
      payload = {
        ...form,
        name,
        status_id: statusId,
        assigned_am_id: newClientMediaBuyerId(profile),
      };
    }
    const { data, error: insertError } = await supabase
      .from("clients")
      .insert(payload)
      .select("id")
      .single();
    setSaving(false);
    if (insertError) {
      setError(clientIdentityError(insertError, insertError.message));
      return;
    }
    // The new client's page loads its own row; lists refresh in the background (C22).
    void invalidateAfterWrite(queryClient, "clients");
    navigate({ to: "/clients/$clientId", params: { clientId: data.id } });
  }

  return (
    <div className="mx-auto w-full max-w-[560px] space-y-6">
      <div>
        <Link
          to="/clients"
          className="-ml-1 inline-flex items-center gap-0.5 rounded-md px-1 text-[13px] font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" /> Clients
        </Link>

        <div className="mt-2">
          <PageHeader
            title="New client"
            description={
              <>
                Only the first block is needed. The rest can be filled in later on the client page.
                {canImport && (
                  <>
                    {" "}
                    <Link
                      to="/clients/import"
                      className="rounded-sm font-semibold text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                    >
                      Import CSV
                    </Link>
                  </>
                )}
              </>
            }
          />
        </div>
      </div>

      <form onSubmit={onSubmit} noValidate className="space-y-6">
        <ul className={groupClass} aria-label="Required">
          <FieldRow id={id("name")} label="Name" invalid={isMissing("name")}>
            {textInput("name", "Jane Doe", true)}
          </FieldRow>
          <FieldRow id={id("business")} label="Company" invalid={isMissing("business")}>
            {textInput("business", "Bluefin Health", true)}
          </FieldRow>
          {isClientPartner ? (
            <li className="flex min-h-11 items-center justify-between gap-3 px-4 py-1">
              <span className="shrink-0 text-[15px] text-muted-foreground">Client Partner</span>
              <span className="min-w-0 truncate text-right text-[15px]">You</span>
            </li>
          ) : (
            <FieldRow
              id={id("client_partner_id")}
              label="Client Partner"
              invalid={isMissing("client_partner_id")}
            >
              {listSelect("client_partner_id", lookupOptions(lookups.clientPartner), "Choose", {
                required: true,
                loading: lookups.clientPartner.loading,
              })}
            </FieldRow>
          )}
          <FieldRow id={id("offer")} label="Offer" invalid={isMissing("offer")}>
            {listSelect(
              "offer",
              CLIENT_OFFERS.map((offer) => ({ value: offer, label: offer })),
              "Choose",
              { required: true },
            )}
          </FieldRow>
          <FieldRow
            id={id("close_model_id")}
            label="Close model"
            invalid={isMissing("close_model_id")}
          >
            {listSelect(
              "close_model_id",
              lookupOptions(lookups.closeModel),
              "Choose a close model",
              { required: true, loading: lookups.closeModel.loading },
            )}
          </FieldRow>
        </ul>
        {isMissing("close_model_id") && (
          <p className="-mt-4 px-4 text-xs font-medium text-destructive">
            {CLOSE_MODEL_REQUIRED_MESSAGE}
          </p>
        )}

        <div className="space-y-1.5">
          <ul className={groupClass} aria-label="Ads launch">
            <FieldRow
              id={id("expected_launch_date")}
              label="Expected ads launch"
              invalid={launchDateInvalid}
            >
              <input
                id={id("expected_launch_date")}
                type="date"
                value={values["expected_launch_date"] ?? ""}
                min={EXPECTED_LAUNCH_MIN}
                max={EXPECTED_LAUNCH_MAX}
                aria-describedby={id("expected_launch_date-help")}
                aria-invalid={launchDateInvalid || undefined}
                onChange={(event) => {
                  set("expected_launch_date", event.target.value);
                  setLaunchDateInvalid(false);
                }}
                className={cn(controlClass, "w-auto cursor-pointer tabular-nums")}
              />
            </FieldRow>
          </ul>
          <p id={id("expected_launch_date-help")} className="px-4 text-xs text-muted-foreground">
            The day the ads should go live. After the client is created, only the Media Buyer,
            managers and admins can change it.
          </p>
        </div>

        <Collapsible>
          <CollapsibleTrigger className="group inline-flex items-center gap-1 rounded-md py-1 text-sm font-semibold text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
            <ChevronRight
              className="size-4 transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
            More details (optional)
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <ul className={groupClass} aria-label="More details">
              <FieldRow id={id("niche_id")} label="Niche">
                {listSelect("niche_id", lookupOptions(lookups.niche), "None", {
                  loading: lookups.niche.loading,
                })}
              </FieldRow>
              <FieldRow id={id("ticket")} label="Ticket">
                {moneyInput("ticket", "$5,000.00")}
              </FieldRow>
              <FieldRow id={id("crm_id")} label="CRM">
                {listSelect("crm_id", lookupOptions(lookups.crm), "None", {
                  loading: lookups.crm.loading,
                })}
              </FieldRow>
              <FieldRow id={id("monthly_ad_budget")} label="Monthly ad budget">
                {moneyInput("monthly_ad_budget", "$10,000.00")}
              </FieldRow>
              <FieldRow id={id("ad_account_id")} label="Ad account ID">
                {textInput("ad_account_id", "act_123456789")}
              </FieldRow>
            </ul>
          </CollapsibleContent>
        </Collapsible>

        {listProblems.length > 0 && (
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {listProblems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {error && (
            <p role="alert" className="mr-auto text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          <Button type="button" variant="ghost" asChild>
            <Link to="/clients">Cancel</Link>
          </Button>
          <Button type="submit" variant="cta" disabled={saving}>
            {saving ? "Creating..." : "Create client"}
          </Button>
        </div>
      </form>
    </div>
  );
}
