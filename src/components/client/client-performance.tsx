import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { mediaBuyingKeys } from "@/features/media-buying/query-keys";
import { getReportCampaigns, useClientReports } from "@/features/media-buying/queries";
import {
  findOverlappingReports,
  findReportForPeriod,
  formatReportPeriod,
  parseReportMetricInputs,
  previewReportMetrics,
  REPORT_METRIC_FIELDS,
  reportCoverage,
  reportPeriodMode,
  todayDateInput,
  validateReportPeriod,
  type ReportMetricInputs,
  type ReportMetricKey,
  type ReportMetricValues,
  type ReportPeriodMode,
} from "@/features/media-buying/report-form";
import { invalidateAfterWrite } from "@/features/data-sync";
import { useCanWrite } from "@/features/management/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MetricInput } from "@/components/app/metrics";
import {
  OVERLAP_RULE_TEXT,
  PerformanceMonthCard,
  ReportHistoryTable,
} from "@/components/client/performance-overview";
import type { PerformanceReport, ReportCampaign } from "@/lib/am";
import { formatCurrency, formatPercentage, formatRoasValue } from "@/lib/format";

type CampaignDraft = {
  id: string | null;
  campaign_name: string;
  metrics: ReportMetricInputs;
};

function emptyCampaignDraft(): CampaignDraft {
  return { id: null, campaign_name: "", metrics: {} };
}

const METRIC_PLACEHOLDERS: Record<ReportMetricKey, string> = {
  spend: "e.g. 1,250.00",
  impressions: "e.g. 85,000",
  clicks: "e.g. 1,200",
  page_views: "e.g. 850",
  leads: "e.g. 60",
  booked_calls: "e.g. 12",
  sales: "e.g. 3",
  revenue: "e.g. 9,000.00",
};

function fieldLabel(field: (typeof REPORT_METRIC_FIELDS)[number]) {
  return field.money ? `${field.label} (USD)` : field.label;
}

/** The form strings as the preview helper expects them (missing = empty). */
function previewInputs(metrics: ReportMetricInputs) {
  return {
    spend: metrics.spend ?? "",
    impressions: metrics.impressions ?? "",
    clicks: metrics.clicks ?? "",
    leads: metrics.leads ?? "",
    booked_calls: metrics.booked_calls ?? "",
    page_views: metrics.page_views ?? "",
    sales: metrics.sales ?? "",
    revenue: metrics.revenue ?? "",
  };
}

export function ClientPerformance({
  clientId,
  openOnLoad = false,
}: {
  clientId: string;
  /** Open the new-report form once the reports load (inspector "Add report"). */
  openOnLoad?: boolean;
}) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useClientReports(clientId);
  const reports = data ?? [];
  const canWrite = useCanWrite();
  const [showForm, setShowForm] = useState(false);
  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>("daily");
  const [reportDate, setReportDate] = useState(todayDateInput);
  const [periodStart, setPeriodStart] = useState(todayDateInput);
  const [periodEnd, setPeriodEnd] = useState(todayDateInput);
  const [metrics, setMetrics] = useState<ReportMetricInputs>({});
  const [notes, setNotes] = useState("");
  const [campaigns, setCampaigns] = useState<CampaignDraft[]>([]);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [originalCampaignIds, setOriginalCampaignIds] = useState<string[]>([]);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const loadRequest = useRef(0);
  const coverage = useMemo(() => reportCoverage(data ?? []), [data]);
  const calculated = previewReportMetrics(previewInputs(metrics));
  const openedOnLoad = useRef(false);
  const selectedStart = periodMode === "daily" ? reportDate : periodStart;
  const selectedEnd = periodMode === "daily" ? reportDate : periodEnd;
  const overlapping = showForm
    ? findOverlappingReports(reports, selectedStart, selectedEnd).filter(
        (report) => report.id !== editingReportId,
      )
    : [];

  function setMetric(key: ReportMetricKey, value: string) {
    setMetrics((current) => ({ ...current, [key]: value }));
  }

  function updateCampaignName(i: number, value: string) {
    setCampaigns((c) => c.map((row, idx) => (idx === i ? { ...row, campaign_name: value } : row)));
  }

  function updateCampaignMetric(i: number, key: ReportMetricKey, value: string) {
    setCampaigns((c) =>
      c.map((row, idx) =>
        idx === i ? { ...row, metrics: { ...row.metrics, [key]: value } } : row,
      ),
    );
  }

  function clearReportValues() {
    loadRequest.current += 1;
    setLoadingExisting(false);
    setMetrics({});
    setNotes("");
    setCampaigns([]);
    setEditingReportId(null);
    setOriginalCampaignIds([]);
  }

  function resetForm() {
    const today = todayDateInput();
    setPeriodMode("daily");
    setReportDate(today);
    setPeriodStart(today);
    setPeriodEnd(today);
    clearReportValues();
    setError(null);
  }

  async function loadExistingReport(report: PerformanceReport) {
    const requestId = loadRequest.current + 1;
    loadRequest.current = requestId;
    setShowForm(true);
    setLoadingExisting(true);
    setError(null);
    setEditingReportId(report.id);
    setPeriodMode(reportPeriodMode(report));
    setReportDate(report.period);
    setPeriodStart(report.period);
    setPeriodEnd(report.period_end);
    setMetrics(metricsToInputs(report));
    setNotes(report.notes ?? "");

    try {
      const existingCampaigns = await getReportCampaigns(report.id);
      if (requestId !== loadRequest.current) return;
      setCampaigns(existingCampaigns.map(campaignToDraft));
      setOriginalCampaignIds(existingCampaigns.map((campaign) => campaign.id));
    } catch (loadError) {
      if (requestId !== loadRequest.current) return;
      setCampaigns([]);
      setOriginalCampaignIds([]);
      setError(`Couldn't load this report's campaigns: ${(loadError as Error).message}`);
    } finally {
      if (requestId === loadRequest.current) setLoadingExisting(false);
    }
  }

  function openReportForm() {
    const today = todayDateInput();
    const existing = findReportForPeriod(reports, today, today);
    if (existing) {
      void loadExistingReport(existing);
      return;
    }
    resetForm();
    setShowForm(true);
  }

  // "Add report" from the Clients inspector lands here with the form open.
  useEffect(() => {
    if (!openOnLoad || openedOnLoad.current || isLoading || !canWrite) return;
    openedOnLoad.current = true;
    openReportForm();
    // openReportForm reads the loaded reports; run once when they arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openOnLoad, isLoading, canWrite]);

  function selectPeriod(mode: ReportPeriodMode, start: string, end: string) {
    setPeriodMode(mode);
    setReportDate(start);
    setPeriodStart(start);
    setPeriodEnd(end);

    const existing = end >= start ? findReportForPeriod(reports, start, end) : null;
    if (existing) {
      void loadExistingReport(existing);
      return;
    }
    clearReportValues();
    setError(null);
  }

  function changePeriodMode(mode: ReportPeriodMode) {
    const today = todayDateInput();
    if (mode === "daily") {
      selectPeriod("daily", today, today);
      return;
    }
    selectPeriod("range", `${today.slice(0, 7)}-01`, today);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    let selectedPeriod: { periodStart: string; periodEnd: string };
    try {
      selectedPeriod = validateReportPeriod(
        periodMode === "daily" ? reportDate : periodStart,
        periodMode === "daily" ? reportDate : periodEnd,
      );
    } catch (periodError) {
      setError((periodError as Error).message);
      return;
    }
    let reportValues: ReportMetricValues;
    let campaignValues: Array<CampaignDraft & Record<"parsed", ReportMetricValues>>;
    try {
      reportValues = parseReportMetricInputs(metrics);
      campaignValues = campaigns
        .filter((campaign) => campaign.campaign_name.trim())
        .map((campaign, index) => ({
          ...campaign,
          parsed: parseReportMetricInputs(campaign.metrics, `Campaign ${index + 1}`),
        }));
    } catch (validationError) {
      setError((validationError as Error).message);
      return;
    }

    setSaving(true);
    setError(null);
    const { data: saved, error: err } = await supabase
      .from("performance_reports")
      .upsert(
        {
          client_id: clientId,
          period: selectedPeriod.periodStart,
          period_end: selectedPeriod.periodEnd,
          ...reportValues,
          notes: notes.trim() || null,
        },
        { onConflict: "client_id,period,period_end" },
      )
      .select("id")
      .single();
    if (err) {
      setSaving(false);
      setError(err.message);
      return;
    }
    const reportId = (saved as { id: string }).id;
    let campaignIdsToReconcile = originalCampaignIds;
    if (!editingReportId) {
      try {
        const existingCampaigns = await getReportCampaigns(reportId);
        campaignIdsToReconcile = existingCampaigns.map((campaign) => campaign.id);
      } catch (campaignLoadError) {
        setSaving(false);
        setEditingReportId(reportId);
        setError(
          `Report metrics were saved, but the existing campaign breakdown couldn't be loaded: ${(campaignLoadError as Error).message}`,
        );
        return;
      }
    }
    const persistedCampaigns = campaignValues.map((campaign) => ({
      ...(campaign.id ? { id: campaign.id } : {}),
      report_id: reportId,
      campaign_name: campaign.campaign_name.trim(),
      ...campaign.parsed,
    }));
    const existingCampaignRows = persistedCampaigns.filter((campaign) => "id" in campaign);
    const newCampaignRows = persistedCampaigns.filter((campaign) => !("id" in campaign));

    const campaignError = await saveCampaignChanges({
      existingCampaignRows,
      newCampaignRows,
      originalCampaignIds: campaignIdsToReconcile,
    });
    if (campaignError) {
      setSaving(false);
      setEditingReportId(reportId);
      try {
        const refreshedCampaigns = await getReportCampaigns(reportId);
        setCampaigns(refreshedCampaigns.map(campaignToDraft));
        setOriginalCampaignIds(refreshedCampaigns.map((campaign) => campaign.id));
      } catch {
        // Keep the user's draft visible if the recovery read also fails.
      }
      setError(`Report metrics were saved, but campaign changes weren't: ${campaignError}`);
      return;
    }

    setSaving(false);
    await invalidateAfterWrite(queryClient, "performance_reports");
    toast.success(editingReportId ? "Report updated" : "Report saved");
    setExpanded(reportId);
    setShowForm(false);
    resetForm();
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[19px] font-bold tracking-[-0.015em]">Performance</h2>
        {canWrite && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (showForm) {
                setShowForm(false);
                resetForm();
              } else {
                openReportForm();
              }
            }}
          >
            {showForm ? "Cancel" : "Log report"}
          </Button>
        )}
      </div>

      {canWrite && showForm && (
        <form onSubmit={submit} className="space-y-4 rounded-xl bg-card shadow-card p-4">
          <div className="space-y-3 rounded-md border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">Reporting period</span>
              <Button
                type="button"
                size="sm"
                variant={periodMode === "daily" ? "default" : "outline"}
                onClick={() => changePeriodMode("daily")}
              >
                Single day
              </Button>
              <Button
                type="button"
                size="sm"
                variant={periodMode === "range" ? "default" : "outline"}
                onClick={() => changePeriodMode("range")}
              >
                Date range
              </Button>
            </div>

            {periodMode === "daily" ? (
              <div className="max-w-xs space-y-1.5">
                <Label htmlFor="report-date">Date</Label>
                <Input
                  id="report-date"
                  type="date"
                  value={reportDate}
                  onChange={(e) => selectPeriod("daily", e.target.value, e.target.value)}
                />
              </div>
            ) : (
              <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="report-period-start">Start date</Label>
                  <Input
                    id="report-period-start"
                    type="date"
                    value={periodStart}
                    onChange={(e) => selectPeriod("range", e.target.value, periodEnd)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="report-period-end">End date</Label>
                  <Input
                    id="report-period-end"
                    type="date"
                    min={periodStart}
                    value={periodEnd}
                    onChange={(e) => selectPeriod("range", periodStart, e.target.value)}
                  />
                </div>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              Saving the same client and exact day or date range updates the existing report.
            </p>
            {overlapping.length > 0 && (
              <div className="rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning">
                <p className="font-medium">
                  Overlaps {overlapping.length} saved report{overlapping.length === 1 ? "" : "s"}:{" "}
                  {overlapping
                    .map((report) => formatReportPeriod(report.period, report.period_end))
                    .join(", ")}
                  .
                </p>
                <p className="mt-0.5">{OVERLAP_RULE_TEXT}</p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {REPORT_METRIC_FIELDS.map((field) => (
              <MetricInput
                key={field.key}
                label={fieldLabel(field)}
                value={metrics[field.key] ?? ""}
                placeholder={METRIC_PLACEHOLDERS[field.key]}
                onChange={(value) => setMetric(field.key, value)}
              />
            ))}
          </div>
          <div
            aria-live="polite"
            className="rounded-lg bg-sunk px-3 py-2.5 text-xs text-muted-foreground dark:bg-fill"
          >
            <p className="font-semibold text-foreground">Calculated</p>
            <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {[
                ["CTR", formatPercentage(calculated.ctr)],
                ["CPC", formatCurrency(calculated.cpc)],
                ["Connect rate", formatPercentage(calculated.connect_rate)],
                ["CPL", formatCurrency(calculated.cpl)],
                ["Cost per booking", formatCurrency(calculated.cost_per_booked_call)],
                ["Cost per sale", formatCurrency(calculated.cost_per_sale)],
                ["ROAS", formatRoasValue(calculated.roas)],
              ].map(([label, value]) => (
                <div key={label} className="flex gap-1">
                  <dt>{label}</dt>
                  <dd className="font-semibold text-foreground tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-1.5">
              All fields are optional: leave a field empty when it was not tracked (it is not the
              same as 0). Number formats accepted: 1,234.56 or 1.234,56.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="report-notes">Notes</Label>
            <Textarea
              id="report-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize performance, decisions, and next steps"
            />
          </div>

          {editingReportId && (
            <p className="text-xs text-muted-foreground">
              Updating the existing report for {formatReportPeriod(periodStart, periodEnd)}.
            </p>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Campaign breakdown (optional)</Label>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setCampaigns((c) => [...c, emptyCampaignDraft()])}
              >
                + Add campaign
              </Button>
            </div>
            {campaigns.map((c, i) => {
              const preview = previewReportMetrics(previewInputs(c.metrics));
              return (
                <fieldset key={i} className="space-y-2 rounded-lg border border-border p-2.5">
                  <legend className="sr-only">Campaign {i + 1}</legend>
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={`Campaign ${i + 1} name`}
                      placeholder="Campaign name"
                      value={c.campaign_name}
                      onChange={(e) => updateCampaignName(i, e.target.value)}
                      className="min-w-0 flex-1"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove campaign ${i + 1}`}
                      onClick={() => setCampaigns((rows) => rows.filter((_, idx) => idx !== i))}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      Remove
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
                    {REPORT_METRIC_FIELDS.map((field) => (
                      <Input
                        key={field.key}
                        inputMode="decimal"
                        aria-label={`Campaign ${i + 1} ${field.label.toLowerCase()}`}
                        placeholder={field.label}
                        value={c.metrics[field.key] ?? ""}
                        onChange={(e) => updateCampaignMetric(i, field.key, e.target.value)}
                      />
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    CPL {formatCurrency(preview.cpl)} · Connect rate{" "}
                    {formatPercentage(preview.connect_rate)} · Cost per sale{" "}
                    {formatCurrency(preview.cost_per_sale)} · ROAS {formatRoasValue(preview.roas)}
                  </p>
                </fieldset>
              );
            })}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" size="sm" disabled={saving || loadingExisting}>
            {loadingExisting
              ? "Loading..."
              : saving
                ? "Saving..."
                : editingReportId
                  ? "Update report"
                  : "Save report"}
          </Button>
        </form>
      )}

      <PerformanceMonthCard clientId={clientId} reports={reports} />

      {isLoading && (
        <p className="rounded-xl bg-card shadow-card px-4 py-3 text-sm text-muted-foreground">
          Loading...
        </p>
      )}
      {!isLoading && reports.length === 0 && (
        <p className="rounded-xl bg-card shadow-card px-4 py-3 text-sm text-muted-foreground">
          No performance reports logged yet.
        </p>
      )}
      {reports.length > 0 && (
        <ReportHistoryTable
          reports={reports}
          coverage={coverage}
          expanded={expanded}
          onToggle={(reportId) =>
            setExpanded((current) => (current === reportId ? null : reportId))
          }
          onEdit={canWrite ? (report) => void loadExistingReport(report) : undefined}
        />
      )}
    </div>
  );
}

function numberToInput(value: number | null | undefined) {
  return value === null || value === undefined ? "" : String(value);
}

/** Saved values back into form strings (empty = not reported). */
function metricsToInputs(row: Partial<Record<ReportMetricKey, number | null>>): ReportMetricInputs {
  const inputs: ReportMetricInputs = {};
  for (const field of REPORT_METRIC_FIELDS) inputs[field.key] = numberToInput(row[field.key]);
  return inputs;
}

function campaignToDraft(campaign: ReportCampaign): CampaignDraft {
  return {
    id: campaign.id,
    campaign_name: campaign.campaign_name,
    metrics: metricsToInputs(campaign),
  };
}

async function saveCampaignChanges({
  existingCampaignRows,
  newCampaignRows,
  originalCampaignIds,
}: {
  existingCampaignRows: Array<Record<string, unknown>>;
  newCampaignRows: Array<Record<string, unknown>>;
  originalCampaignIds: string[];
}) {
  if (existingCampaignRows.length) {
    const { error } = await supabase
      .from("performance_report_campaigns")
      .upsert(existingCampaignRows as never[], { onConflict: "id" });
    if (error) return error.message;
  }

  if (newCampaignRows.length) {
    const { error } = await supabase
      .from("performance_report_campaigns")
      .insert(newCampaignRows as never[]);
    if (error) return error.message;
  }

  const retainedIds = new Set(
    existingCampaignRows
      .map((campaign) => campaign["id"])
      .filter((id): id is string => typeof id === "string"),
  );
  const removedIds = originalCampaignIds.filter((id) => !retainedIds.has(id));
  if (removedIds.length) {
    const { error } = await supabase
      .from("performance_report_campaigns")
      .delete()
      .in("id", removedIds);
    if (error) return error.message;
  }

  return null;
}
