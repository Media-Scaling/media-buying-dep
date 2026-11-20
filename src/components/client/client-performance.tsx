import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { mediaBuyingKeys } from "@/features/media-buying/query-keys";
import { getReportCampaigns, useClientReports } from "@/features/media-buying/queries";
import {
  findOverlappingReports,
  findReportForPeriod,
  formatReportPeriod,
  previewReportRoas,
  reportCoverage,
  reportPeriodMode,
  todayDateInput,
  validateReportPeriod,
  type ReportPeriodMode,
} from "@/features/media-buying/report-form";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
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
import { PerformanceReport, ReportCampaign } from "@/lib/am";
import { parseNumberInput, type NumberInputOptions } from "@/lib/numeric-input";
import { formatRoasValue } from "@/lib/format";

type CampaignDraft = {
  id: string | null;
  campaign_name: string;
  spend: string;
  ctr: string;
  connect_rate: string;
  atc: string;
  ic: string;
  purchases: string;
  revenue: string;
};

function emptyCampaignDraft(): CampaignDraft {
  return {
    id: null,
    campaign_name: "",
    spend: "",
    ctr: "",
    connect_rate: "",
    atc: "",
    ic: "",
    purchases: "",
    revenue: "",
  };
}

export function ClientPerformance({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useClientReports(clientId);
  const reports = data ?? [];
  const [showForm, setShowForm] = useState(false);
  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>("daily");
  const [reportDate, setReportDate] = useState(todayDateInput);
  const [periodStart, setPeriodStart] = useState(todayDateInput);
  const [periodEnd, setPeriodEnd] = useState(todayDateInput);
  const [spend, setSpend] = useState("");
  const [ctr, setCtr] = useState("");
  const [connectRate, setConnectRate] = useState("");
  const [atc, setAtc] = useState("");
  const [ic, setIc] = useState("");
  const [purchases, setPurchases] = useState("");
  const [revenue, setRevenue] = useState("");
  const [notes, setNotes] = useState("");
  const [campaigns, setCampaigns] = useState<CampaignDraft[]>([]);
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const [originalCampaignIds, setOriginalCampaignIds] = useState<string[]>([]);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [legacyRoas, setLegacyRoas] = useState<number | null>(null);
  const loadRequest = useRef(0);
  const coverage = useMemo(() => reportCoverage(data ?? []), [data]);
  const calculatedRoas = previewReportRoas(spend, revenue);
  const selectedStart = periodMode === "daily" ? reportDate : periodStart;
  const selectedEnd = periodMode === "daily" ? reportDate : periodEnd;
  const overlapping = showForm
    ? findOverlappingReports(reports, selectedStart, selectedEnd).filter(
        (report) => report.id !== editingReportId,
      )
    : [];

  function updateCampaign(i: number, key: keyof CampaignDraft, value: string) {
    setCampaigns((c) => c.map((row, idx) => (idx === i ? { ...row, [key]: value } : row)));
  }

  function clearReportValues() {
    loadRequest.current += 1;
    setLoadingExisting(false);
    setSpend("");
    setCtr("");
    setConnectRate("");
    setAtc("");
    setIc("");
    setPurchases("");
    setRevenue("");
    setLegacyRoas(null);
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
    setSpend(numberToInput(report.spend));
    setCtr(numberToInput(report.ctr));
    setConnectRate(numberToInput(report.connect_rate));
    setAtc(numberToInput(report.atc));
    setIc(numberToInput(report.ic));
    setPurchases(numberToInput(report.purchases));
    setRevenue(numberToInput(report.revenue));
    setLegacyRoas(report.revenue === null ? report.roas : null);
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
    let reportValues: {
      spend: number | null;
      ctr: number | null;
      connectRate: number | null;
      atc: number | null;
      ic: number | null;
      purchases: number | null;
      revenue: number | null;
    };
    let campaignValues: Array<CampaignDraft & Record<"parsed", ParsedCampaignValues>>;
    try {
      reportValues = {
        spend: optionalMetric(spend, { label: "Spend", min: 0 }),
        ctr: optionalMetric(ctr, { label: "CTR", min: 0, max: 100 }),
        connectRate: optionalMetric(connectRate, {
          label: "Connect rate",
          min: 0,
          max: 100,
        }),
        atc: optionalMetric(atc, { label: "ATC", integer: true, min: 0 }),
        ic: optionalMetric(ic, { label: "IC", integer: true, min: 0 }),
        purchases: optionalMetric(purchases, {
          label: "Purchases",
          integer: true,
          min: 0,
        }),
        revenue: optionalMetric(revenue, { label: "Revenue", min: 0 }),
      };
      campaignValues = campaigns
        .filter((campaign) => campaign.campaign_name.trim())
        .map((campaign, index) => ({
          ...campaign,
          parsed: parseCampaignValues(campaign, index),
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
          spend: reportValues.spend,
          ctr: reportValues.ctr,
          connect_rate: reportValues.connectRate,
          atc: reportValues.atc,
          ic: reportValues.ic,
          purchases: reportValues.purchases,
          revenue: reportValues.revenue,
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
    await queryClient.invalidateQueries({ queryKey: mediaBuyingKeys.reports(clientId) });
    await queryClient.invalidateQueries({ queryKey: mediaBuyingKeys.reports() });
    await queryClient.invalidateQueries({ queryKey: mediaBuyingKeys.reportCampaigns(reportId) });
    await queryClient.invalidateQueries({ queryKey: mediaBuyingKeys.monthToDate() });
    await invalidatePortfolioOverview(queryClient);
    toast.success(editingReportId ? "Report updated" : "Report saved");
    setExpanded(reportId);
    setShowForm(false);
    resetForm();
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Performance
        </h2>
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
      </div>

      {showForm && (
        <form onSubmit={submit} className="space-y-4 rounded-lg border border-border bg-card p-4">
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

          <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-8">
            <MetricInput
              label="Spend (USD)"
              value={spend}
              placeholder="e.g. 1,250.00"
              onChange={setSpend}
            />
            <MetricInput
              label="Revenue (USD)"
              value={revenue}
              placeholder="e.g. 3,750.00"
              onChange={setRevenue}
            />
            <div className="space-y-1.5">
              <Label htmlFor="report-roas">ROAS (calculated)</Label>
              <Input
                id="report-roas"
                value={calculatedRoas === null ? "—" : formatRoasValue(calculatedRoas)}
                readOnly
                aria-readonly="true"
                tabIndex={-1}
                className="bg-muted/40"
              />
            </div>
            <MetricInput label="CTR (%)" value={ctr} placeholder="e.g. 1.8" onChange={setCtr} />
            <MetricInput
              label="Connect rate (%)"
              value={connectRate}
              placeholder="e.g. 35"
              onChange={setConnectRate}
            />
            <MetricInput label="ATC" value={atc} placeholder="e.g. 42" onChange={setAtc} />
            <MetricInput label="IC" value={ic} placeholder="e.g. 18" onChange={setIc} />
            <MetricInput
              label="Purchases"
              value={purchases}
              placeholder="e.g. 7"
              onChange={setPurchases}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            ROAS is calculated automatically: Revenue ÷ Spend. Number formats accepted: 1,234.56 or
            1.234,56. Ambiguous values are rejected.
          </p>
          {legacyRoas !== null && !revenue.trim() && (
            <p className="text-xs text-warning">
              This report was logged before revenue was tracked (ROAS {formatRoasValue(legacyRoas)}
              ). Enter the revenue to keep its ROAS when you save.
            </p>
          )}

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
            {campaigns.map((c, i) => (
              <div
                key={i}
                className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-10"
              >
                <Input
                  placeholder="Campaign name"
                  value={c.campaign_name}
                  onChange={(e) => updateCampaign(i, "campaign_name", e.target.value)}
                  className="sm:col-span-2"
                />
                <Input
                  placeholder="Spend"
                  value={c.spend}
                  onChange={(e) => updateCampaign(i, "spend", e.target.value)}
                />
                <Input
                  placeholder="Revenue"
                  value={c.revenue}
                  onChange={(e) => updateCampaign(i, "revenue", e.target.value)}
                />
                <Input
                  placeholder="CTR %"
                  value={c.ctr}
                  onChange={(e) => updateCampaign(i, "ctr", e.target.value)}
                />
                <Input
                  placeholder="Connect %"
                  value={c.connect_rate}
                  onChange={(e) => updateCampaign(i, "connect_rate", e.target.value)}
                />
                <Input
                  placeholder="ATC"
                  value={c.atc}
                  onChange={(e) => updateCampaign(i, "atc", e.target.value)}
                />
                <Input
                  placeholder="IC"
                  value={c.ic}
                  onChange={(e) => updateCampaign(i, "ic", e.target.value)}
                />
                <Input
                  placeholder="Purchases"
                  value={c.purchases}
                  onChange={(e) => updateCampaign(i, "purchases", e.target.value)}
                />
                <div className="flex items-center gap-1">
                  <span
                    className="flex h-9 min-w-0 flex-1 items-center rounded-md border border-input bg-muted/40 px-2 text-xs tabular-nums text-muted-foreground"
                    title="ROAS (calculated): Revenue ÷ Spend"
                  >
                    {(() => {
                      const value = previewReportRoas(c.spend, c.revenue);
                      return value === null ? "ROAS —" : formatRoasValue(value);
                    })()}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCampaigns((rows) => rows.filter((_, idx) => idx !== i))}
                    className="shrink-0 text-xs text-muted-foreground hover:text-destructive"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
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
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          Loading...
        </p>
      )}
      {!isLoading && reports.length === 0 && (
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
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
          onEdit={(report) => void loadExistingReport(report)}
        />
      )}
    </div>
  );
}

type ParsedCampaignValues = {
  spend: number | null;
  ctr: number | null;
  connect_rate: number | null;
  atc: number | null;
  ic: number | null;
  purchases: number | null;
  revenue: number | null;
};

function numberToInput(value: number | null) {
  return value === null ? "" : String(value);
}

function campaignToDraft(campaign: ReportCampaign): CampaignDraft {
  return {
    id: campaign.id,
    campaign_name: campaign.campaign_name,
    spend: numberToInput(campaign.spend),
    ctr: numberToInput(campaign.ctr),
    connect_rate: numberToInput(campaign.connect_rate),
    atc: numberToInput(campaign.atc),
    ic: numberToInput(campaign.ic),
    purchases: numberToInput(campaign.purchases),
    revenue: numberToInput(campaign.revenue),
  };
}

function optionalMetric(raw: string, options: Omit<NumberInputOptions, "required">) {
  const result = parseNumberInput(raw, options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function parseCampaignValues(campaign: CampaignDraft, index: number): ParsedCampaignValues {
  const prefix = `Campaign ${index + 1}`;
  return {
    spend: optionalMetric(campaign.spend, { label: `${prefix} spend`, min: 0 }),
    ctr: optionalMetric(campaign.ctr, { label: `${prefix} CTR`, min: 0, max: 100 }),
    connect_rate: optionalMetric(campaign.connect_rate, {
      label: `${prefix} connect rate`,
      min: 0,
      max: 100,
    }),
    atc: optionalMetric(campaign.atc, { label: `${prefix} ATC`, integer: true, min: 0 }),
    ic: optionalMetric(campaign.ic, { label: `${prefix} IC`, integer: true, min: 0 }),
    purchases: optionalMetric(campaign.purchases, {
      label: `${prefix} purchases`,
      integer: true,
      min: 0,
    }),
    revenue: optionalMetric(campaign.revenue, { label: `${prefix} revenue`, min: 0 }),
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
