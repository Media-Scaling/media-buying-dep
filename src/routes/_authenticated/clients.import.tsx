import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { canAccess } from "@/features/management/access-control";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { useClientImportIdentities } from "@/features/portfolio/queries";
import { useClientPartners } from "@/features/portfolio/client-partners";
import { useCloseModels } from "@/features/portfolio/close-models";
import { useCrms } from "@/features/portfolio/crms";
import { useNiches } from "@/features/portfolio/niches";
import { invalidateAfterWrite } from "@/features/data-sync";
import { operationsKeys } from "@/features/operations";
import { amDisplayName } from "@/lib/am";
import { clientIdentityError, clientIdentityKey } from "@/lib/client-identity";
import {
  CLIENT_IMPORT_TEMPLATE_FILENAME,
  createClientImportTemplate,
  validateClientImportCsv,
  type ClientImportPreview,
} from "@/lib/client-import";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/app/page-band";
import { StatGrid } from "@/components/app/stat-card";
import { SummaryCard } from "@/components/app/summary-card";

export const Route = createFileRoute("/_authenticated/clients/import")({
  head: () => ({
    meta: [
      { title: "Import clients | Media Buying Hub" },
      {
        name: "description",
        content: "Validate and preview a client CSV before importing it.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.import", { write: true }),
  component: ClientImportPage,
});

const MAX_FILE_BYTES = 5 * 1024 * 1024;

type ImportResult = {
  sourceRow: number;
  clientId: string | null;
  clientName: string;
  business: string | null;
  outcome: "created" | "skipped_duplicate";
};

function ClientImportPage() {
  const queryClient = useQueryClient();
  const { data: profile, isLoading: profileLoading, error: profileError } = useCurrentProfile();
  const {
    data: accountManagers,
    isLoading: managersLoading,
    error: managersError,
  } = useAccountManagers();
  const {
    data: identities,
    isLoading: identitiesLoading,
    error: identitiesError,
  } = useClientImportIdentities();
  const {
    data: clientPartners,
    isLoading: clientPartnersLoading,
    error: clientPartnersError,
  } = useClientPartners();
  const { data: niches, isLoading: nichesLoading, error: nichesError } = useNiches();
  const {
    data: closeModels,
    isLoading: closeModelsLoading,
    error: closeModelsError,
  } = useCloseModels();
  const { data: crms, isLoading: crmsLoading, error: crmsError } = useCrms();
  const [defaultAssignedAmId, setDefaultAssignedAmId] = useState("");
  // Admins and managers choose the Media Buyer; a Media Buyer imports into their own portfolio.
  const canAssignMediaBuyer = canAccess(profile?.role, "clients.assign_media_buyer");
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<ImportResult[] | null>(null);

  const existingIdentityKeys = useMemo(
    () => (identities ?? []).map((identity) => clientIdentityKey(identity.name, identity.business)),
    [identities],
  );

  const preview = useMemo<ClientImportPreview | null>(() => {
    if (!csv || !profile || !accountManagers || !clientPartners || !niches) return null;
    if (!closeModels || !crms) return null;
    return validateClientImportCsv(csv, {
      actor: profile,
      accountManagers,
      clientPartners,
      niches,
      closeModels,
      crms,
      defaultAssignedAmId: canAssignMediaBuyer ? defaultAssignedAmId : profile.id,
      existingIdentityKeys,
    });
  }, [
    accountManagers,
    clientPartners,
    closeModels,
    crms,
    csv,
    defaultAssignedAmId,
    existingIdentityKeys,
    niches,
    profile,
    canAssignMediaBuyer,
  ]);

  const loadingContext =
    profileLoading ||
    managersLoading ||
    identitiesLoading ||
    clientPartnersLoading ||
    nichesLoading ||
    closeModelsLoading ||
    crmsLoading;
  const contextUnavailable = Boolean(
    profileError ||
    managersError ||
    identitiesError ||
    clientPartnersError ||
    nichesError ||
    closeModelsError ||
    crmsError ||
    (!loadingContext &&
      (!profile ||
        !accountManagers ||
        !identities ||
        !clientPartners ||
        !niches ||
        !closeModels ||
        !crms)),
  );
  const amNames = useMemo(
    () => new Map((accountManagers ?? []).map((am) => [am.id, amDisplayName(am)])),
    [accountManagers],
  );

  async function selectFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setCsv("");
    setFileName("");
    setFileError(null);
    setImportError(null);
    setResults(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setFileError("Choose a .csv file.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setFileError("The CSV file must be 5 MB or smaller.");
      return;
    }
    try {
      setCsv(await file.text());
      setFileName(file.name);
    } catch {
      setFileError("The file could not be read. Save it as a UTF-8 CSV and try again.");
    }
  }

  function downloadTemplate() {
    const blob = new Blob([createClientImportTemplate()], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = CLIENT_IMPORT_TEMPLATE_FILENAME;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function importClients() {
    if (!preview?.canImport || importing) return;

    const batch = preview.rows.map((row) => ({
      row_number: row.rowNumber,
      ...row.payload!,
    }));
    setImporting(true);
    setImportError(null);
    setResults(null);

    const { data, error } = await supabase.rpc("import_clients", { batch: batch as Json });
    setImporting(false);

    if (error) {
      setImportError(clientIdentityError(error, error.message));
      return;
    }

    const rawResults = data ?? [];
    if (
      rawResults.length !== preview.rows.length ||
      rawResults.some(
        (result) => result.outcome !== "created" && result.outcome !== "skipped_duplicate",
      )
    ) {
      setImportError("The database returned an incomplete import report. Refresh before retrying.");
      return;
    }
    const imported: ImportResult[] = rawResults.map((result) => ({
      sourceRow: result.source_row,
      clientId: result.client_id,
      clientName: result.client_name,
      business: result.business,
      outcome: result.outcome as ImportResult["outcome"],
    }));

    setResults(imported);
    // The report is already on screen; lists refresh in the background (C22).
    void invalidateAfterWrite(queryClient, "clients");
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Clients"
        title="Import clients"
        description="Download the template, upload a completed CSV, and review every row before importing."
        actions={
          <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
            Download CSV template
          </Button>
        }
      />

      <section className="space-y-4 rounded-xl bg-card p-4 shadow-card sm:p-5">
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">1. Import settings</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            The client_partner, niche, close_model and crm columns must match names in Settings →
            Client lists. close_model is required on every new client: it decides the client's
            checklist. owner_email is optional and sets the Media Buyer, the app user who runs the
            client's ads.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {canAssignMediaBuyer ? (
            <div className="space-y-1.5">
              <Label htmlFor="default-am">Default Media Buyer (optional)</Label>
              <select
                id="default-am"
                value={defaultAssignedAmId}
                onChange={(event) => {
                  setDefaultAssignedAmId(event.target.value);
                  setImportError(null);
                  setResults(null);
                }}
                disabled={loadingContext || contextUnavailable}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="">No Media Buyer</option>
                {(accountManagers ?? []).map((am) => (
                  <option key={am.id} value={am.id}>
                    {amDisplayName(am)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">Used only when owner_email is blank.</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label>Media Buyer</Label>
              <Input value={amDisplayName(profile)} disabled />
              <p className="text-xs text-muted-foreground">
                You are the Media Buyer of imported clients.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="client-csv">2. Select CSV file</Label>
            <Input
              id="client-csv"
              type="file"
              accept=".csv,text/csv"
              onChange={selectFile}
              disabled={loadingContext || contextUnavailable}
            />
            <p className="text-xs text-muted-foreground">
              UTF-8, comma-delimited, up to 500 clients and 5 MB.
            </p>
          </div>
        </div>
      </section>

      {contextUnavailable && (
        <Alert variant="destructive">
          <AlertTitle>Import context unavailable</AlertTitle>
          <AlertDescription>
            We could not load your permissions, team members, or existing client IDs. Refresh the
            page before selecting a CSV.
          </AlertDescription>
        </Alert>
      )}

      {fileError && (
        <Alert variant="destructive">
          <AlertTitle>File not accepted</AlertTitle>
          <AlertDescription>{fileError}</AlertDescription>
        </Alert>
      )}

      {importError && (
        <Alert variant="destructive">
          <AlertTitle>Import failed</AlertTitle>
          <AlertDescription>{importError}</AlertDescription>
        </Alert>
      )}

      {fileName && preview && (
        <Preview
          fileName={fileName}
          preview={preview}
          amNames={amNames}
          importing={importing}
          results={results}
          onImport={importClients}
        />
      )}
    </div>
  );
}

function Preview({
  fileName,
  preview,
  amNames,
  importing,
  results,
  onImport,
}: {
  fileName: string;
  preview: ClientImportPreview;
  amNames: Map<string, string>;
  importing: boolean;
  results: ImportResult[] | null;
  onImport: () => Promise<void>;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">3. Review preview</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {fileName} · Nothing has been saved yet.
        </p>
      </div>

      <StatGrid count={4}>
        <SummaryCard label="Rows" value={String(preview.rows.length)} />
        <SummaryCard label="New" value={String(preview.newCount)} />
        <SummaryCard label="Already exists" value={String(preview.existingCount)} />
        <SummaryCard label="With errors" value={String(preview.invalidCount)} />
      </StatGrid>

      {preview.issues.length > 0 && (
        <Alert variant="destructive">
          <AlertTitle>Fix the CSV structure</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {preview.issues.map((issue, index) => (
                <li key={`${issue.message}-${index}`}>{issue.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="overflow-x-auto rounded-xl bg-card shadow-card">
        <table className="w-full min-w-[850px] text-sm">
          <thead className="border-b border-separator bg-sunk text-left">
            <tr>
              <th className="h-9 px-3 font-semibold">Row</th>
              <th className="h-9 px-3 font-semibold">Client</th>
              <th className="h-9 px-3 font-semibold">Business</th>
              <th className="h-9 px-3 font-semibold">Status</th>
              <th className="h-9 px-3 font-semibold">Client Partner</th>
              <th className="h-9 px-3 font-semibold">Owner</th>
              <th className="h-9 px-3 font-semibold">Validation</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => {
              const payload = row.payload;
              return (
                <tr
                  key={row.rowNumber}
                  className="border-b border-separator align-top transition-colors last:border-0 hover:bg-muted/40"
                >
                  <td className="px-3 py-2.5 font-mono text-[13px] text-muted-foreground">
                    {row.rowNumber}
                  </td>
                  <td className="px-3 py-2.5 font-medium">{row.raw.name || "—"}</td>
                  <td className="px-3 py-2.5 font-mono text-[13px]">{row.raw.business || "—"}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {payload?.status || row.raw.status || "Onboarding"}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {payload?.client_partner || row.raw.client_partner || "—"}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {payload?.assigned_am_id
                      ? (amNames.get(payload.assigned_am_id) ?? "Unknown")
                      : row.raw.owner_email || "—"}
                  </td>
                  <td className="max-w-[420px] px-3 py-2.5">
                    {row.issues.length ? (
                      <ul className="list-disc space-y-1 pl-4 text-xs text-destructive">
                        {row.issues.map((issue, index) => (
                          <li key={`${issue.message}-${index}`}>
                            {issue.field ? `${issue.field}: ` : ""}
                            {issue.message}
                          </li>
                        ))}
                      </ul>
                    ) : row.alreadyExists ? (
                      <span className="text-xs font-medium text-muted-foreground">
                        Already exists · will be skipped
                      </span>
                    ) : (
                      <span className="text-xs font-medium text-success">Ready</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {results && <ImportReport results={results} />}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-card p-4 shadow-card sm:p-5">
        <p className="text-sm text-muted-foreground">
          {results
            ? "This file has been processed. Select it again to start a new import."
            : preview.canImport
              ? `${preview.newCount} new client${preview.newCount === 1 ? "" : "s"} will be created and ${preview.existingCount} duplicate${preview.existingCount === 1 ? "" : "s"} will be skipped.`
              : "Correct every error and upload the CSV again before importing."}
        </p>
        <Button
          type="button"
          disabled={!preview.canImport || importing || Boolean(results)}
          onClick={onImport}
        >
          {importing ? "Importing..." : results ? "Import completed" : "Import clients"}
        </Button>
      </div>
    </section>
  );
}

function ImportReport({ results }: { results: ImportResult[] }) {
  const created = results.filter((result) => result.outcome === "created").length;
  const skipped = results.length - created;

  return (
    <div className="space-y-3">
      <Alert>
        <AlertTitle>Import completed</AlertTitle>
        <AlertDescription>
          {created} client{created === 1 ? "" : "s"} created and {skipped} duplicate
          {skipped === 1 ? "" : "s"} skipped. New clients received their checklist, setup checks,
          and test slots automatically.
        </AlertDescription>
      </Alert>

      <div className="overflow-x-auto rounded-xl bg-card shadow-card">
        <table className="w-full min-w-[650px] text-sm">
          <thead className="border-b border-separator bg-sunk text-left">
            <tr>
              <th className="h-9 px-3 font-semibold">Row</th>
              <th className="h-9 px-3 font-semibold">Client</th>
              <th className="h-9 px-3 font-semibold">Business</th>
              <th className="h-9 px-3 font-semibold">Result</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result) => (
              <tr
                key={result.sourceRow}
                className="border-b border-separator transition-colors last:border-0 hover:bg-muted/40"
              >
                <td className="px-3 py-2.5 font-mono text-[13px] text-muted-foreground">
                  {result.sourceRow}
                </td>
                <td className="px-3 py-2.5 font-medium">
                  {result.clientId ? (
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: result.clientId }}
                      className="hover:underline"
                    >
                      {result.clientName}
                    </Link>
                  ) : (
                    result.clientName
                  )}
                </td>
                <td className="px-3 py-2.5">{result.business ?? "—"}</td>
                <td className="px-3 py-2.5 font-medium">
                  {result.outcome === "created" ? (
                    <span className="text-success">Created</span>
                  ) : (
                    <span className="text-muted-foreground">Already existed · skipped</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
