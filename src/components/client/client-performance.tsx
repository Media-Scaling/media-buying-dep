import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileText } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  getReportCampaigns,
  useClientReports,
  usePerformanceByClient,
} from "@/features/media-buying/queries";
import { NOT_SENT_HINT, reportEntryPlan } from "@/features/media-buying/meta-model";
import { useClientDaySources } from "@/features/media-buying/meta-queries";
import {
  describeReportOverlap,
  findReportForPeriod,
  matchReportPeriodPreset,
  metricsToInputs,
  metricValueToInput,
  parseReportMetricInputs,
  previewReportMetrics,
  REPORT_METRIC_FIELDS,
  REPORT_PERIOD_PRESETS,
  reportCoverage,
  reportPeriodPresetRange,
  todayDateInput,
  validateReportPeriod,
  type ReportMetricField,
  type ReportMetricInputs,
  type ReportMetricKey,
  type ReportMetricValues,
  type ReportPeriodPreset,
} from "@/features/media-buying/report-form";
import { invalidateAfterWrite } from "@/features/data-sync";
import { useCanWrite } from "@/features/management/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/app/empty-state";
import { MaskedInput } from "@/components/app/masked-input";
import { SectionTitle } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { MetricInput, NumberMaskInput } from "@/components/app/metrics";
import { PerformanceMonthCard, ReportHistoryTable } from "@/components/client/performance-overview";
import type { PerformanceReport, ReportCampaign } from "@/lib/am";
import { formatCurrency, formatPercentage, formatRoasValue } from "@/lib/format";
import { formatDateTyping, formatUsDate, parseUsDate } from "@/lib/us-format";
import { cn } from "@/lib/utils";

type CampaignDraft = {
  id: string | null;
  campaign_name: string;
  metrics: ReportMetricInputs;
};

function emptyCampaignDraft(): CampaignDraft {
  return { id: null, campaign_name: "", metrics: {} };
}

const METRIC_PLACEHOLDERS: Record<ReportMetricKey, string> = {
  spend: "e.g. $1,250.00",
  impressions: "e.g. 85,000",
  clicks: "e.g. 1,200",
  page_views: "e.g. 850",
  leads: "e.g. 60",
  booked_calls: "e.g. 12",
  sales: "e.g. 3",
  revenue: "e.g. $9,000.00",
};

const ADS_FIELDS = REPORT_METRIC_FIELDS.filter((field) => field.group === "ads");
const SALES_FIELDS = REPORT_METRIC_FIELDS.filter((field) => field.group === "sales");

function fieldFormat(field: ReportMetricField) {
  return field.money ? ("money" as const) : ("integer" as const);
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

/** Error for one typed date: shown once the date is complete or the field was left. */
function dateInputError(text: string, left: boolean) {
  if (!text || parseUsDate(text)) return null;
  return text.length >= 10 || left ? "Enter a real date as MM/DD/YYYY." : null;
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
  const [startInput, setStartInput] = useState(() => formatUsDate(todayDateInput()));
  const [endInput, setEndInput] = useState(() => formatUsDate(todayDateInput()));
  const [leftDate, setLeftDate] = useState({ start: false, end: false });
  const [metrics, setMetrics] = useState<ReportMetricInputs>({});
  const [notes, setNotes] = useState("");
  const [campaigns, setCampaigns] = useState<CampaignDraft[]>([]);
  const [showCampaigns, setShowCampaigns] = useState(false);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [originalCampaignIds, setOriginalCampaignIds] = useState<string[]>([]);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const loadRequest = useRef(0);
  const startRef = useRef<HTMLInputElement>(null);
  const coverage = useMemo(() => reportCoverage(data ?? []), [data]);
  const openedOnLoad = useRef(false);

  const periodStart = parseUsDate(startInput);
  const periodEnd = parseUsDate(endInput);
  const activePreset = matchReportPeriodPreset(periodStart, periodEnd);
  const startError = dateInputError(startInput, leftDate.start);
  const endError = dateInputError(endInput, leftDate.end);
  const rangeError =
    periodStart && periodEnd && periodEnd < periodStart
      ? "The end date must be on or after the start date."
      : null;
  const dateError = startError ?? endError ?? rangeError;
  const notices = showForm ? describeReportOverlap(reports, periodStart, periodEnd) : [];

  // Days Meta imported (0031): a period it covers completely locks the fields it gives.
  const entryRange =
    showForm && periodStart && periodEnd && periodEnd >= periodStart
      ? { from: periodStart, to: periodEnd }
      : null;
  const daySources = useClientDaySources(clientId, entryRange);
  const plan = reportEntryPlan({
    periodStart: entryRange?.from ?? null,
    periodEnd: entryRange?.to ?? null,
    ...daySources,
  });
  const importedQuery = usePerformanceByClient(
    { range: entryRange ?? { from: "", to: "" }, clientIds: [clientId] },
    plan.locked.size > 0,
  );
  // Never show the previous period's numbers in a locked field.
  const imported = importedQuery.isPlaceholderData
    ? null
    : (importedQuery.data?.find((row) => row.client_id === clientId)?.current ?? null);
  const shownMetrics: ReportMetricInputs = { ...metrics };
  for (const field of REPORT_METRIC_FIELDS) {
    if (plan.locked.has(field.key)) {
      shownMetrics[field.key] = metricValueToInput(field, imported?.[field.key]);
    }
  }
  const calculated = previewReportMetrics(previewInputs(shownMetrics));
  const fieldNote = (key: ReportMetricKey) =>
    plan.locked.has(key) ? "Imported from Meta" : plan.notSent.has(key) ? NOT_SENT_HINT : undefined;
  const importedPlaceholder = importedQuery.isError
    ? "Couldn't load"
    : importedQuery.isPending || importedQuery.isPlaceholderData
      ? "Loading..."
      : "No data";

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
    setShowCampaigns(false);
    setEditingReportId(null);
    setOriginalCampaignIds([]);
  }

  function resetForm() {
    const today = formatUsDate(todayDateInput());
    setStartInput(today);
    setEndInput(today);
    setLeftDate({ start: false, end: false });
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
    setStartInput(formatUsDate(report.period));
    setEndInput(formatUsDate(report.period_end));
    setMetrics(metricsToInputs(report));
    setNotes(report.notes ?? "");

    try {
      const existingCampaigns = await getReportCampaigns(report.id);
      if (requestId !== loadRequest.current) return;
      setCampaigns(existingCampaigns.map(campaignToDraft));
      setOriginalCampaignIds(existingCampaigns.map((campaign) => campaign.id));
      setShowCampaigns(existingCampaigns.length > 0);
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

  function closeReportForm() {
    setShowForm(false);
    resetForm();
  }

  // "Add report" from the Clients inspector lands here with the form open.
  useEffect(() => {
    if (!openOnLoad || openedOnLoad.current || isLoading || !canWrite) return;
    openedOnLoad.current = true;
    openReportForm();
    // openReportForm reads the loaded reports; run once when they arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openOnLoad, isLoading, canWrite]);

  /**
   * A complete, valid period was entered. A saved report for exactly this
   * period opens for editing (saving overwrites it). Moving away from a
   * report being edited starts a new, empty one; a new draft keeps its values.
   */
  function periodSelected(start: string, end: string) {
    const existing = findReportForPeriod(reports, start, end);
    if (existing) {
      if (existing.id !== editingReportId) void loadExistingReport(existing);
      return;
    }
    if (editingReportId) clearReportValues();
    setError(null);
  }

  function changeStart(text: string) {
    setStartInput(text);
    const start = parseUsDate(text);
    if (start && periodEnd && periodEnd >= start) periodSelected(start, periodEnd);
  }

  function changeEnd(text: string) {
    setEndInput(text);
    const end = parseUsDate(text);
    if (end && periodStart && end >= periodStart) periodSelected(periodStart, end);
  }

  function selectPreset(preset: ReportPeriodPreset) {
    const range = reportPeriodPresetRange(preset);
    setStartInput(formatUsDate(range.periodStart));
    setEndInput(formatUsDate(range.periodEnd));
    setLeftDate({ start: false, end: false });
    periodSelected(range.periodStart, range.periodEnd);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLeftDate({ start: true, end: true });
    let selectedPeriod: { periodStart: string; periodEnd: string };
    try {
      if (startError || endError) throw new Error(startError ?? endError ?? "");
      selectedPeriod = validateReportPeriod(periodStart ?? "", periodEnd ?? "");
    } catch (periodError) {
      setError((periodError as Error).message);
      return;
    }
    let reportValues: Partial<ReportMetricValues>;
    let campaignValues: Array<CampaignDraft & Record<"parsed", ReportMetricValues>>;
    try {
      // Locked fields are left out, so a number typed before Meta imported the days is kept.
      reportValues = Object.fromEntries(
        Object.entries(
          parseReportMetricInputs(
            Object.fromEntries(
              Object.entries(metrics).filter(([key]) => !plan.locked.has(key as ReportMetricKey)),
            ),
          ),
        ).filter(([key]) => !plan.locked.has(key as ReportMetricKey)),
      );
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
    // Same client and exact period updates the saved row (unique client_id, period,
    // period_end); every editable metric is sent, so emptied fields become NULL.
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
    // The form closes at once; the report list and totals refresh in the background (C22).
    void invalidateAfterWrite(queryClient, "performance_reports");
    toast.success(editingReportId ? "Report updated" : "Report saved");
    setExpanded(reportId);
    setShowForm(false);
    resetForm();
  }

  return (
    <div className="space-y-3">
      <SectionTitle
        title="Performance"
        aside={
          canWrite && !showForm ? (
            <Button type="button" size="sm" variant="outline" onClick={openReportForm}>
              Log report
            </Button>
          ) : undefined
        }
      />

      {canWrite && showForm && (
        <form
          onSubmit={submit}
          aria-label={editingReportId ? "Edit report" : "Log report"}
          className="max-w-[720px] rounded-xl bg-card p-4 shadow-card sm:p-5"
        >
          <FormSection title="Period" first>
            <div role="group" aria-label="Period presets" className="flex flex-wrap gap-1.5">
              {REPORT_PERIOD_PRESETS.map((preset) => (
                <Button
                  key={preset.value}
                  type="button"
                  size="sm"
                  variant={activePreset === preset.value ? "default" : "outline"}
                  aria-pressed={activePreset === preset.value}
                  onClick={() => selectPreset(preset.value)}
                >
                  {preset.label}
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                variant={activePreset === null ? "default" : "outline"}
                aria-pressed={activePreset === null}
                onClick={() => startRef.current?.focus()}
              >
                Custom
              </Button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="report-period-start">Start date</Label>
                <MaskedInput
                  ref={startRef}
                  id="report-period-start"
                  inputMode="numeric"
                  placeholder="MM/DD/YYYY"
                  maxLength={10}
                  value={startInput}
                  onValueChange={changeStart}
                  mask={formatDateTyping}
                  caretAnchor="end"
                  onBlur={() => setLeftDate((current) => ({ ...current, start: true }))}
                  aria-invalid={Boolean(startError || rangeError)}
                  aria-describedby={dateError ? "report-period-error" : undefined}
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="report-period-end">End date</Label>
                <MaskedInput
                  id="report-period-end"
                  inputMode="numeric"
                  placeholder="MM/DD/YYYY"
                  maxLength={10}
                  value={endInput}
                  onValueChange={changeEnd}
                  mask={formatDateTyping}
                  caretAnchor="end"
                  onBlur={() => setLeftDate((current) => ({ ...current, end: true }))}
                  aria-invalid={Boolean(endError || rangeError)}
                  aria-describedby={dateError ? "report-period-error" : undefined}
                  className="tabular-nums"
                />
              </div>
            </div>
            {dateError && (
              <p id="report-period-error" className="mt-2 text-[13px] text-destructive">
                {dateError}
              </p>
            )}

            <div
              aria-live="polite"
              className={cn("space-y-2", (plan.notice || notices.length > 0) && "mt-3")}
            >
              {plan.notice && (
                <div className="rounded-lg bg-info-soft px-3 py-2 text-[13px] leading-snug">
                  <p className="font-semibold text-foreground">{plan.notice.title}</p>
                  {plan.notice.detail && (
                    <p className="mt-0.5 text-muted-foreground">{plan.notice.detail}</p>
                  )}
                </div>
              )}
              {notices.map((notice) => (
                <div
                  key={`${notice.kind}-${notice.title}`}
                  className="rounded-lg bg-info-soft px-3 py-2 text-[13px] leading-snug"
                >
                  <p className="font-semibold text-foreground">{notice.title}</p>
                  <p className="mt-0.5 text-muted-foreground">{notice.detail}</p>
                </div>
              ))}
            </div>
          </FormSection>

          <FormSection title="Ads">
            <div className="grid grid-cols-2 gap-3">
              {ADS_FIELDS.map((field) => (
                <MetricInput
                  key={field.key}
                  label={field.label}
                  format={fieldFormat(field)}
                  value={shownMetrics[field.key] ?? ""}
                  placeholder={
                    plan.locked.has(field.key)
                      ? importedPlaceholder
                      : METRIC_PLACEHOLDERS[field.key]
                  }
                  readOnly={plan.locked.has(field.key)}
                  note={fieldNote(field.key)}
                  onChange={(value) => setMetric(field.key, value)}
                />
              ))}
            </div>
            <CalculatedLine
              label="Calculated ads rates"
              items={[
                ["CTR", formatPercentage(calculated.ctr)],
                ["CPC", formatCurrency(calculated.cpc)],
                ["Connect rate", formatPercentage(calculated.connect_rate)],
              ]}
            />
          </FormSection>

          <FormSection title="Sales">
            <div className="grid grid-cols-2 gap-3">
              {SALES_FIELDS.map((field) => (
                <MetricInput
                  key={field.key}
                  label={field.label}
                  format={fieldFormat(field)}
                  value={shownMetrics[field.key] ?? ""}
                  placeholder={
                    plan.locked.has(field.key)
                      ? importedPlaceholder
                      : METRIC_PLACEHOLDERS[field.key]
                  }
                  readOnly={plan.locked.has(field.key)}
                  note={fieldNote(field.key)}
                  onChange={(value) => setMetric(field.key, value)}
                />
              ))}
            </div>
            <CalculatedLine
              label="Calculated sales rates"
              items={[
                ["CPL", formatCurrency(calculated.cpl)],
                ["Booking rate", formatPercentage(calculated.booking_rate)],
                ["Close rate", formatPercentage(calculated.close_rate)],
                ["Cost per sale", formatCurrency(calculated.cost_per_sale)],
                ["ROAS", formatRoasValue(calculated.roas)],
              ]}
            />
            <p className="mt-2 text-[13px] text-muted-foreground">
              Leave a field empty if it was not tracked. Empty is not the same as 0.
            </p>
          </FormSection>

          <FormSection title="Notes" titleFor="report-notes">
            <Textarea
              id="report-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summarize performance, decisions, and next steps"
            />
          </FormSection>

          <div className="mt-4 border-t border-separator pt-4">
            <button
              type="button"
              aria-expanded={showCampaigns}
              aria-controls="report-campaigns"
              onClick={() => setShowCampaigns((open) => !open)}
              className="flex w-full items-center justify-between gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              <span className="text-[15px] font-semibold">
                Campaign breakdown{" "}
                <span className="font-normal text-muted-foreground">
                  {campaigns.length > 0
                    ? `(${campaigns.length} campaign${campaigns.length === 1 ? "" : "s"})`
                    : "(optional)"}
                </span>
              </span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 text-muted-foreground transition-transform",
                  showCampaigns && "rotate-180",
                )}
              />
            </button>
            {showCampaigns && (
              <div id="report-campaigns" className="mt-3 space-y-2">
                {campaigns.map((c, i) => {
                  const preview = previewReportMetrics(previewInputs(c.metrics));
                  return (
                    <fieldset key={i} className="space-y-2 rounded-lg bg-sunk p-2.5">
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
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {REPORT_METRIC_FIELDS.map((field) => (
                          <NumberMaskInput
                            key={field.key}
                            format={fieldFormat(field)}
                            aria-label={`Campaign ${i + 1} ${field.label.toLowerCase()}`}
                            placeholder={field.label}
                            value={c.metrics[field.key] ?? ""}
                            onChange={(value) => updateCampaignMetric(i, field.key, value)}
                          />
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        CPL {formatCurrency(preview.cpl)} · Connect rate{" "}
                        {formatPercentage(preview.connect_rate)} · Cost per sale{" "}
                        {formatCurrency(preview.cost_per_sale)} · ROAS{" "}
                        {formatRoasValue(preview.roas)}
                      </p>
                    </fieldset>
                  );
                })}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setCampaigns((c) => [...c, emptyCampaignDraft()])}
                >
                  + Add campaign
                </Button>
              </div>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={closeReportForm}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving || loadingExisting}>
              {loadingExisting
                ? "Loading..."
                : saving
                  ? "Saving..."
                  : editingReportId
                    ? "Update report"
                    : "Save report"}
            </Button>
          </div>
        </form>
      )}

      <PerformanceMonthCard clientId={clientId} reports={reports} />

      {isLoading && (
        <QueryFeedback
          error={false}
          loadingLabel="Loading..."
          errorLabel=""
          onRetry={() => undefined}
        />
      )}
      {!isLoading && reports.length === 0 && (
        <div className="rounded-xl bg-card shadow-card">
          <EmptyState compact icon={FileText} title="No performance reports logged yet." />
        </div>
      )}
      {reports.length > 0 && (
        <ReportHistoryTable
          clientId={clientId}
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

/** One titled block of the report form, separated from the previous one by a rule. */
function FormSection({
  title,
  titleFor,
  first = false,
  children,
}: {
  title: string;
  /** For a single-field section: the title is that field's label. */
  titleFor?: string;
  first?: boolean;
  children: ReactNode;
}) {
  const heading = "text-[15px] font-semibold tracking-[-0.01em]";
  return (
    <section className={first ? "" : "mt-4 border-t border-separator pt-4"}>
      {titleFor ? (
        <Label htmlFor={titleFor} className={cn("mb-2 block", heading)}>
          {title}
        </Label>
      ) : (
        <h3 className={cn("mb-2", heading)}>{title}</h3>
      )}
      {children}
    </section>
  );
}

/** Live rates under a block of fields; "—" until both inputs of a rate are filled. */
function CalculatedLine({ label, items }: { label: string; items: Array<[string, string]> }) {
  return (
    <dl
      aria-label={label}
      aria-live="polite"
      className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground"
    >
      {items.map(([name, value]) => (
        <div key={name} className="flex gap-1">
          <dt>{name}</dt>
          <dd className="font-semibold text-foreground tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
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
