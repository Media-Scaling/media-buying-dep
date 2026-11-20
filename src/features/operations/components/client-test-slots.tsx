import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import { supabase } from "@/integrations/supabase/client";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { runWrite } from "@/lib/db";
import { formatCurrency, formatRoasValue } from "@/lib/format";
import type { CurrencyDefinition, PricingCurrency } from "@/lib/am";
import { useCurrencies } from "@/features/catalog/queries";
import { useClientTestSlots, useReportingGeos } from "../api/test-slot-queries";
import { canonicalReportingGeoCode, getReportingGeoName } from "../model/reporting-geos";
import {
  isScheduledLaunch,
  numberToTestResultInput,
  parseTestSlotResult,
  previewTestSlotRoas,
} from "../model/test-slot-result";
import {
  SLOT_STATUS,
  TEST_RESULTS,
  type SlotStatus,
  type TestResult,
  type TestSlot,
  slotIsFullyLaunched,
  slotIsShipped,
  slotStateLabel,
  slotStatusTone,
  testResultTone,
} from "../model/test-slot";
import { operationsKeys } from "../query-keys";

export function ClientTestSlots({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const slotsQuery = useClientTestSlots(clientId);
  const geosQuery = useReportingGeos();
  const currenciesQuery = useCurrencies();
  const slots = slotsQuery.data ?? [];
  const reportingGeos = geosQuery.data ?? [];
  const currencies = currenciesQuery.data ?? [];
  const [expanded, setExpanded] = useState<number | null>(null);

  async function updateSlot(id: string, patch: TablesUpdate<"client_test_slots">) {
    const ok = await runWrite(supabase.from("client_test_slots").update(patch).eq("id", id), {
      error: "Couldn't save this test slot",
      success: "Test slot saved",
    });
    if (!ok) return false;
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(clientId) });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.testSlots(clientId) });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.testSlotSummary() });
    await invalidatePortfolioOverview(queryClient);
    return true;
  }

  const shippedCount = slots.filter(slotIsShipped).length;
  const launchedCount = slots.filter(slotIsFullyLaunched).length;
  const isPending = slotsQuery.isPending || geosQuery.isPending || currenciesQuery.isPending;
  const isError = slotsQuery.isError || geosQuery.isError || currenciesQuery.isError;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Test slots
        </h2>
        {slots.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {shippedCount}/{slots.length} shipped · {launchedCount}/{slots.length} fully launched
          </span>
        )}
      </div>
      <div className="rounded-lg border border-border bg-card">
        {(isPending || isError) && (
          <div className="p-3">
            <QueryFeedback
              error={isError}
              loadingLabel="Loading test slots..."
              errorLabel="Couldn't load this client's test slots, GEOs, or currencies."
              onRetry={() => {
                void slotsQuery.refetch();
                void geosQuery.refetch();
                void currenciesQuery.refetch();
              }}
              retrying={slotsQuery.isFetching || geosQuery.isFetching || currenciesQuery.isFetching}
            />
          </div>
        )}
        {!isPending && !isError && slots.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            No test slots yet — they're created automatically for each client.
          </p>
        )}
        {!isError && slots.length > 0 && (
          <div className="divide-y divide-border">
            {slots.map((slot) => (
              <TestSlotRow
                key={slot.id}
                slot={slot}
                expanded={expanded === slot.slot_number}
                onToggle={() =>
                  setExpanded((current) => (current === slot.slot_number ? null : slot.slot_number))
                }
                onSave={(patch) => updateSlot(slot.id, patch)}
                reportingGeos={reportingGeos}
                currencies={currencies}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function TestSlotRow({
  slot,
  expanded,
  onToggle,
  onSave,
  reportingGeos,
  currencies,
}: {
  slot: TestSlot;
  expanded: boolean;
  onToggle: () => void;
  onSave: (patch: TablesUpdate<"client_test_slots">) => Promise<boolean>;
  reportingGeos: Array<{ code: string; name: string }>;
  currencies: CurrencyDefinition[];
}) {
  const [product, setProduct] = useState(slot.product ?? "");
  const [funnelUrl, setFunnelUrl] = useState(slot.funnel_url ?? "");
  const [imagesUrl, setImagesUrl] = useState(slot.images_url ?? "");
  const [adsUrl, setAdsUrl] = useState(slot.ads_url ?? "");
  const [geo, setGeo] = useState(slot.geo ?? "");
  const [testStartedAt, setTestStartedAt] = useState(slot.test_started_at ?? "");
  const [result, setResult] = useState<TestResult | "">(slot.result ?? "");
  const [spend, setSpend] = useState(numberToTestResultInput(slot.spend));
  const [currency, setCurrency] = useState<PricingCurrency>(slot.currency);
  const [revenue, setRevenue] = useState(numberToTestResultInput(slot.revenue));
  const [stripeShopify, setStripeShopify] = useState<SlotStatus>(slot.stripe_shopify_status);
  const [domain, setDomain] = useState<SlotStatus>(slot.domain_status);
  const [techQa, setTechQa] = useState<SlotStatus>(slot.tech_qa_status);
  const [launchDeadline, setLaunchDeadline] = useState(
    slot.funnel_deadline ?? slot.full_launch_deadline ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setProduct(slot.product ?? "");
    setFunnelUrl(slot.funnel_url ?? "");
    setImagesUrl(slot.images_url ?? "");
    setAdsUrl(slot.ads_url ?? "");
    setGeo(slot.geo ?? "");
    setTestStartedAt(slot.test_started_at ?? "");
    setResult(slot.result ?? "");
    setSpend(numberToTestResultInput(slot.spend));
    setCurrency(slot.currency);
    setRevenue(numberToTestResultInput(slot.revenue));
    setStripeShopify(slot.stripe_shopify_status);
    setDomain(slot.domain_status);
    setTechQa(slot.tech_qa_status);
    setLaunchDeadline(slot.funnel_deadline ?? slot.full_launch_deadline ?? "");
    setError(null);
  }, [slot]);

  const state = slotStateLabel(slot);
  const selectedGeo = canonicalReportingGeoCode(geo);
  const selectedGeoName = getReportingGeoName(selectedGeo, reportingGeos);
  const calculatedRoas = previewTestSlotRoas(spend, revenue);
  const currencyOptions = currencies.filter(
    (currencyOption) => currencyOption.is_active || currencyOption.code === currency,
  );

  async function handleSave() {
    const normalizedGeo = canonicalReportingGeoCode(geo);
    let parsedResult;
    try {
      parsedResult = parseTestSlotResult({
        testStartedAt,
        product,
        geo: normalizedGeo,
        spend,
        currency,
        result,
        revenue,
      });
    } catch (validationError) {
      setError((validationError as Error).message);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const saved = await onSave({
        product: product.trim() || null,
        funnel_url: funnelUrl.trim() || null,
        images_url: imagesUrl.trim() || null,
        ads_url: adsUrl.trim() || null,
        geo: normalizedGeo || null,
        ...parsedResult,
        stripe_shopify_status: stripeShopify,
        domain_status: domain,
        tech_qa_status: techQa,
        funnel_deadline: launchDeadline || null,
      });
      if (!saved) return;
      setError(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left text-sm hover:bg-muted/40"
      >
        <span className="text-xs tabular-nums text-muted-foreground">{expanded ? "▾" : "▸"}</span>
        <span className="w-6 shrink-0 font-medium text-muted-foreground">#{slot.slot_number}</span>
        <span className="min-w-[140px] flex-1 truncate">
          {slot.product || <span className="text-muted-foreground">Empty</span>}
        </span>
        <span className="text-xs text-muted-foreground">
          {getReportingGeoName(slot.geo ?? "", reportingGeos) || "—"}
        </span>
        {slot.result && <Chip tone={testResultTone[slot.result]}>{slot.result}</Chip>}
        <Chip tone={slotStatusTone[slot.tech_qa_status]}>QA: {slot.tech_qa_status}</Chip>
        <span className="ml-auto">
          <Chip tone={state.tone}>{state.label}</Chip>
        </span>
      </button>
      {expanded && (
        <div className="space-y-3 border-t border-border px-4 py-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Product">
              <Input value={product} onChange={(event) => setProduct(event.target.value)} />
            </Field>
            <Field label="GEO">
              <select
                value={selectedGeo}
                onChange={(event) => setGeo(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="">Select a GEO</option>
                {selectedGeo && !reportingGeos.some((option) => option.code === selectedGeo) && (
                  <option value={selectedGeo}>{selectedGeoName}</option>
                )}
                {reportingGeos.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Funnel URL">
              <Input value={funnelUrl} onChange={(event) => setFunnelUrl(event.target.value)} />
            </Field>
            <Field label="Images URL">
              <Input value={imagesUrl} onChange={(event) => setImagesUrl(event.target.value)} />
            </Field>
            <Field label="Ads URL">
              <Input value={adsUrl} onChange={(event) => setAdsUrl(event.target.value)} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <SlotStatusSelect
              label="Stripe + Shopify"
              value={stripeShopify}
              onChange={setStripeShopify}
            />
            <SlotStatusSelect label="Domain" value={domain} onChange={setDomain} />
            <SlotStatusSelect label="Tech QA" value={techQa} onChange={setTechQa} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Launch deadline">
              <Input
                type="date"
                value={launchDeadline}
                onChange={(event) => setLaunchDeadline(event.target.value)}
              />
            </Field>
          </div>
          <div className="space-y-3 rounded-md border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-medium">Test result</h3>
                <p className="text-xs text-muted-foreground">
                  Add or edit the current outcome and performance metrics for this test.
                </p>
              </div>
              {slot.result && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Chip tone={testResultTone[slot.result]}>{slot.result}</Chip>
                  <span>Spend {formatCurrency(slot.spend, slot.currency)}</span>
                  <span>ROAS {formatRoasValue(slot.roas)}</span>
                  <span>Revenue {formatCurrency(slot.revenue, slot.currency)}</span>
                </div>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Actual launch date">
                <Input
                  type="date"
                  value={testStartedAt}
                  onChange={(event) => setTestStartedAt(event.target.value)}
                />
                {isScheduledLaunch(testStartedAt) && (
                  <p className="mt-1 text-xs text-primary">
                    Scheduled. It counts as launched on this date.
                  </p>
                )}
              </Field>
              <Field label="Result">
                <select
                  value={result}
                  onChange={(event) => setResult(event.target.value as TestResult | "")}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">Not recorded</option>
                  {TEST_RESULTS.map((testResult) => (
                    <option key={testResult} value={testResult}>
                      {testResult}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Currency">
                <select
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value as PricingCurrency)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  {currencyOptions.map((pricingCurrency) => (
                    <option key={pricingCurrency.code} value={pricingCurrency.code}>
                      {pricingCurrency.code} — {pricingCurrency.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Spend">
                <Input
                  inputMode="decimal"
                  value={spend}
                  onChange={(event) => setSpend(event.target.value)}
                  placeholder="0.00"
                />
              </Field>
              <Field label="Revenue">
                <Input
                  inputMode="decimal"
                  value={revenue}
                  onChange={(event) => setRevenue(event.target.value)}
                  placeholder="0.00"
                />
              </Field>
              <Field label="ROAS (calculated)">
                <Input
                  value={calculatedRoas === null ? "—" : formatRoasValue(calculatedRoas)}
                  readOnly
                  aria-readonly="true"
                  className="bg-muted/40"
                />
              </Field>
            </div>
            <p className="text-xs text-muted-foreground">
              A final result requires Actual launch date, Product, GEO, Spend greater than zero, and
              Revenue. ROAS is calculated automatically.
            </p>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="button" size="sm" onClick={handleSave} disabled={saving}>
            {saving ? "Saving..." : "Save slot"}
          </Button>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function SlotStatusSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SlotStatus;
  onChange: (value: SlotStatus) => void;
}) {
  return (
    <Field label={label}>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as SlotStatus)}
        className={`h-9 w-full rounded-md border px-2 text-sm ${slotStatusTone[value]}`}
      >
        {SLOT_STATUS.map((status) => (
          <option key={status} value={status}>
            {status}
          </option>
        ))}
      </select>
    </Field>
  );
}
