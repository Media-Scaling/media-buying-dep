import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import {
  invalidatePortfolioOverview,
  useClientImportIdentities,
} from "@/features/portfolio/queries";
import { operationsKeys } from "@/features/operations";
import { amDisplayName } from "@/lib/am";
import { clientIdentityError, normalizeSlackChannelId } from "@/lib/client-identity";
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
  beforeLoad: requireCapabilityAccess("portfolio.import"),
  component: ClientImportPage,
});

const MAX_FILE_BYTES = 5 * 1024 * 1024;

type ImportResult = {
  sourceRow: number;
  clientId: string | null;
  clientName: string;
  slackChannelId: string;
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
  const [defaultAssignedAmId, setDefaultAssignedAmId] = useState("");
  const [fileName, setFileName] = useState("");
  const [csv, setCsv] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [results, setResults] = useState<ImportResult[] | null>(null);

  useEffect(() => {
    if (profile?.is_manager && !defaultAssignedAmId) setDefaultAssignedAmId(profile.id);
  }, [defaultAssignedAmId, profile]);

  const existingSlackChannelIds = useMemo(
    () =>
      (identities ?? []).flatMap((identity) => [
        identity.slack_channel_id ?? "",
        identity.slack_channel ?? "",
      ]),
    [identities],
  );

  const preview = useMemo<ClientImportPreview | null>(() => {
    if (!csv || !profile || !accountManagers) return null;
    return validateClientImportCsv(csv, {
      actor: profile,
      accountManagers,
      defaultAssignedAmId: profile.is_manager ? defaultAssignedAmId : profile.id,
      existingSlackChannelIds,
    });
  }, [accountManagers, csv, defaultAssignedAmId, existingSlackChannelIds, profile]);

  const loadingContext = profileLoading || managersLoading || identitiesLoading;
  const contextUnavailable = Boolean(
    profileError ||
    managersError ||
    identitiesError ||
    (!loadingContext && (!profile || !accountManagers || !identities)),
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
      slackChannelId: result.slack_channel_id,
      outcome: result.outcome as ImportResult["outcome"],
    }));

    setResults(imported);
    await Promise.allSettled([
      queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() }),
      queryClient.invalidateQueries({ queryKey: portfolioKeys.importIdentities() }),
      queryClient.invalidateQueries({ queryKey: operationsKeys.setupSummary() }),
      queryClient.invalidateQueries({ queryKey: operationsKeys.testSlotSummary() }),
      invalidatePortfolioOverview(queryClient),
    ]);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/clients" className="text-xs text-muted-foreground hover:underline">
            ← Back to clients
          </Link>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">Import clients</h1>
          <p className="text-sm text-muted-foreground">
            Download the template, upload a completed CSV, and review every row before importing.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={downloadTemplate}>
          Download CSV template
        </Button>
      </div>

      <section className="space-y-4 rounded-lg border border-border bg-card p-5">
        <div>
          <h2 className="text-sm font-semibold">1. Import settings</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            CSV values in assigned_am_email override the default for managers.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {profile?.is_manager ? (
            <div className="space-y-1.5">
              <Label htmlFor="default-am">Default Account Manager</Label>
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
                <option value="">Select an active AM</option>
                {(accountManagers ?? []).map((am) => (
                  <option key={am.id} value={am.id}>
                    {amDisplayName(am)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                Used only when assigned_am_email is blank.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label>Assigned Account Manager</Label>
              <Input value={amDisplayName(profile)} disabled />
              <p className="text-xs text-muted-foreground">
                Imported clients are assigned to your portfolio.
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
            We could not load your permissions, Account Managers, or existing client IDs. Refresh
            the page before selecting a CSV.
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
    <section className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">3. Review preview</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {fileName} · Nothing has been saved yet.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Rows" value={String(preview.rows.length)} />
        <SummaryCard label="New" value={String(preview.newCount)} />
        <SummaryCard label="Already exists" value={String(preview.existingCount)} />
        <SummaryCard label="With errors" value={String(preview.invalidCount)} />
      </div>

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

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[850px] text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Row</th>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Slack ID</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Assigned AM</th>
              <th className="px-3 py-2 font-medium">Validation</th>
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((row) => {
              const payload = row.payload;
              const normalizedSlackId = normalizeSlackChannelId(row.raw.slack_channel_id);
              return (
                <tr key={row.rowNumber} className="border-b border-border align-top last:border-0">
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                    {row.rowNumber}
                  </td>
                  <td className="px-3 py-2 font-medium">{row.raw.name || "—"}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {normalizedSlackId || row.raw.slack_channel_id || "—"}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {payload?.status || row.raw.status || "Start"}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {payload?.assigned_am_id
                      ? (amNames.get(payload.assigned_am_id) ?? "Unknown")
                      : row.raw.assigned_am_email || "—"}
                  </td>
                  <td className="max-w-[420px] px-3 py-2">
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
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

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[650px] text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Row</th>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Slack ID</th>
              <th className="px-3 py-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {results.map((result) => (
              <tr
                key={`${result.sourceRow}-${result.slackChannelId}`}
                className="border-b border-border last:border-0"
              >
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {result.sourceRow}
                </td>
                <td className="px-3 py-2 font-medium">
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
                <td className="px-3 py-2 font-mono text-xs">{result.slackChannelId}</td>
                <td className="px-3 py-2 text-xs font-medium">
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
