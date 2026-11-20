import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import {
  type PricingCheckWithClient,
  useCurrencies,
  usePricingAssumptions,
  usePricingChecksData,
} from "@/features/catalog/queries";
import { catalogKeys } from "@/features/catalog/query-keys";
import { useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useClientsData } from "@/features/portfolio/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Chip } from "@/components/app/chip";
import { SummaryCard } from "@/components/app/summary-card";
import {
  CurrencyDefinition,
  PricingAssumptions,
  PricingCurrency,
  calcPricing,
  fmtMoney,
  fmtRoas,
  isInactiveStatus,
  isMissing,
  passFailTone,
} from "@/lib/am";
import { parseNumberInput, type NumberInputOptions } from "@/lib/numeric-input";

export const Route = createFileRoute("/_authenticated/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing | Media Buying Hub" },
      {
        name: "description",
        content:
          "Product pricing and margin calculator: $30 SOP floor and Target ROAS checks per client/product.",
      },
      { property: "og:title", content: "Pricing | Media Buying Hub" },
      { property: "og:description", content: "Product pricing and margin calculator." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("pricing.view"),
  component: PricingPage,
});

function PricingPage() {
  const { data: clientsData } = useClientsData();
  const { data: checksData, isLoading, error } = usePricingChecksData();
  const { data: assumptions } = usePricingAssumptions();
  const { data: currenciesData, isLoading: currenciesLoading } = useCurrencies();
  const { data: profile } = useCurrentProfile();
  const queryClient = useQueryClient();

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PricingCheckWithClient | null>(null);
  const [search, setSearch] = useState("");
  const [floorFilter, setFloorFilter] = useState("");
  const [roasFilter, setRoasFilter] = useState("");

  const checks = useMemo(() => checksData ?? [], [checksData]);
  const currencies = useMemo(() => currenciesData ?? [], [currenciesData]);
  const currencyRate = useMemo(
    () => new Map(currencies.map((currency) => [currency.code, Number(currency.rate_to_usd)])),
    [currencies],
  );
  const inactiveClientIds = useMemo(
    () =>
      new Set(
        (clientsData ?? [])
          .filter(({ client }) => isInactiveStatus(client.status))
          .map(({ client }) => client.id),
      ),
    [clientsData],
  );

  const rows = useMemo(() => {
    if (!assumptions) return [];
    return checks
      .map((c) => ({
        check: c,
        calc: calcPricing(c, assumptions, currencyRate.get(c.currency) ?? 1),
      }))
      .filter(({ check }) => {
        if (
          search &&
          !`${check.client_name} ${check.product}`.toLowerCase().includes(search.toLowerCase())
        ) {
          return false;
        }
        return true;
      })
      .filter(({ calc }) => {
        if (!floorFilter) return true;
        if (isMissing(calc.sop_floor)) return floorFilter === "incomplete";
        return floorFilter === "pass" ? calc.sop_floor.pass : !calc.sop_floor.pass;
      })
      .filter(({ calc }) => {
        if (!roasFilter) return true;
        if (isMissing(calc.roas_vs_target)) return roasFilter === "incomplete";
        return roasFilter === "pass" ? calc.roas_vs_target.pass : !calc.roas_vs_target.pass;
      });
  }, [checks, assumptions, currencyRate, search, floorFilter, roasFilter]);

  const overview = useMemo(() => {
    if (!assumptions) return null;
    let totalRevenue = 0;
    let totalCogs = 0;
    let totalShipping = 0;
    let totalOther = 0;
    let totalPaymentFees = 0;
    let totalRefundsUsed = 0;
    let totalAdSpend = 0;
    let totalNetProfit = 0;
    let passFloor = 0;
    let failFloor = 0;
    let meetRoas = 0;
    // The table lists every check; the overview skips inactive accounts.
    for (const check of checks.filter((item) => !inactiveClientIds.has(item.client_id))) {
      const calc = calcPricing(check, assumptions, currencyRate.get(check.currency) ?? 1);
      const orders = check.orders ?? 0;
      totalRevenue += calc.revenue;
      totalPaymentFees += calc.payment_fees;
      totalRefundsUsed += calc.refunds_used;
      totalAdSpend += check.ad_spend ?? 0;
      if (check.cogs != null) totalCogs += check.cogs * orders;
      totalShipping += (check.shipping ?? 0) * orders;
      totalOther += (check.other_costs ?? 0) * orders;
      if (!isMissing(calc.net_profit)) totalNetProfit += calc.net_profit;
      if (!isMissing(calc.sop_floor)) {
        if (calc.sop_floor.pass) passFloor++;
        else failFloor++;
      }
      if (!isMissing(calc.roas_vs_target) && calc.roas_vs_target.pass) meetRoas++;
    }
    const totalContribution =
      totalRevenue - totalCogs - totalShipping - totalOther - totalPaymentFees - totalRefundsUsed;
    const blendedRoas = totalAdSpend > 0 ? totalRevenue / totalAdSpend : 0;
    const blendedBreakeven = totalContribution > 0 ? totalRevenue / totalContribution : 0;
    return { totalNetProfit, blendedRoas, blendedBreakeven, passFloor, failFloor, meetRoas };
  }, [checks, assumptions, currencyRate, inactiveClientIds]);

  async function deleteCheck(id: string) {
    const ok = await runWrite(supabase.from("product_pricing_checks").delete().eq("id", id), {
      error: "Couldn't delete this product",
      success: "Product removed",
    });
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: catalogKeys.pricingChecks() });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Pricing</h1>
          <p className="text-sm text-muted-foreground">
            Product pricing and margin calculator — $30 SOP floor and Target ROAS checks, per
            client/product.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setShowForm((s) => !s);
          }}
        >
          {showForm ? "Cancel" : "Add product"}
        </Button>
      </div>

      {assumptions && (
        <AssumptionsBar assumptions={assumptions} canEdit={Boolean(profile?.is_manager)} />
      )}

      {/* The form converts stored USD revenue with the catalog rate, so it waits for it. */}
      {(showForm || editing) && !currenciesLoading && (
        <PricingForm
          clients={(clientsData ?? []).map((r) => r.client)}
          currencies={currencies}
          editing={editing}
          onDone={() => {
            setShowForm(false);
            setEditing(null);
          }}
        />
      )}

      {overview && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <SummaryCard
            label="Total net profit"
            value={fmtMoney(overview.totalNetProfit)}
            hint="all rows, USD"
          />
          <SummaryCard label="Blended actual ROAS" value={fmtRoas(overview.blendedRoas)} />
          <SummaryCard label="Blended breakeven ROAS" value={fmtRoas(overview.blendedBreakeven)} />
          <SummaryCard label="Passing $30 floor" value={String(overview.passFloor)} />
          <SummaryCard label="Meeting target ROAS" value={String(overview.meetRoas)} />
          <SummaryCard label="Failing $30 floor" value={String(overview.failFloor)} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search by client or product"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 w-64"
        />
        <select
          value={floorFilter}
          onChange={(e) => setFloorFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">$30 floor: all</option>
          <option value="pass">Passing</option>
          <option value="fail">Failing</option>
          <option value="incomplete">Incomplete</option>
        </select>
        <select
          value={roasFilter}
          onChange={(e) => setRoasFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">Target ROAS: all</option>
          <option value="pass">Meeting</option>
          <option value="fail">Missing</option>
          <option value="incomplete">Incomplete</option>
        </select>
        {(search || floorFilter || roasFilter) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setFloorFilter("");
              setRoasFilter("");
            }}
          >
            Clear
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 font-medium">Price</th>
              <th className="px-3 py-2 font-medium">Revenue (USD)</th>
              <th className="px-3 py-2 font-medium">CPA (USD)</th>
              <th className="px-3 py-2 font-medium">Margin/unit (USD)</th>
              <th className="px-3 py-2 font-medium">$30 floor</th>
              <th className="px-3 py-2 font-medium">ROAS</th>
              <th className="px-3 py-2 font-medium">Net profit (USD)</th>
              <th className="px-3 py-2 font-medium">Recommended price (USD)</th>
              <th className="px-3 py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {(isLoading || currenciesLoading || !assumptions) && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                  Loading...
                </td>
              </tr>
            )}
            {error && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-destructive">
                  Couldn't load pricing checks.
                </td>
              </tr>
            )}
            {!isLoading && !currenciesLoading && assumptions && !rows.length && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                  No products found.
                </td>
              </tr>
            )}
            {rows.map(({ check, calc }) => (
              <tr
                key={check.id}
                className="border-b border-border last:border-0 hover:bg-muted/40 align-top"
              >
                <td className="px-3 py-2">
                  <Link
                    to="/clients/$clientId"
                    params={{ clientId: check.client_id }}
                    className="font-medium hover:underline"
                  >
                    {check.client_name}
                  </Link>
                </td>
                <td className="max-w-[220px] px-3 py-2 text-muted-foreground">{check.product}</td>
                <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                  {fmtMoney(check.price_local, check.currency)}
                  {check.currency !== "USD" && (
                    <span className="block text-[11px]">{fmtMoney(calc.price_usd)} USD</span>
                  )}
                </td>
                <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                  {fmtMoney(calc.revenue)}
                </td>
                <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                  {calc.cpa_actual != null ? fmtMoney(calc.cpa_actual) : "—"}
                </td>
                <td className="px-3 py-2 text-xs tabular-nums">
                  {isMissing(calc.margin_per_unit) ? (
                    <span className="text-muted-foreground">
                      Add {calc.margin_per_unit.missing}
                    </span>
                  ) : (
                    fmtMoney(calc.margin_per_unit)
                  )}
                </td>
                <td className="px-3 py-2 text-xs">
                  {isMissing(calc.sop_floor) ? (
                    <span className="text-muted-foreground">Add {calc.sop_floor.missing}</span>
                  ) : (
                    <Chip tone={passFailTone[calc.sop_floor.pass ? "pass" : "fail"]}>
                      {calc.sop_floor.label}
                    </Chip>
                  )}
                </td>
                <td className="px-3 py-2 text-xs">
                  {isMissing(calc.roas_vs_target) ? (
                    <span className="text-muted-foreground">Add {calc.roas_vs_target.missing}</span>
                  ) : (
                    <Chip tone={passFailTone[calc.roas_vs_target.pass ? "pass" : "fail"]}>
                      {calc.roas_vs_target.label}
                    </Chip>
                  )}
                </td>
                <td className="px-3 py-2 text-xs tabular-nums">
                  {isMissing(calc.net_profit) ? (
                    <span className="text-muted-foreground">Add {calc.net_profit.missing}</span>
                  ) : (
                    fmtMoney(calc.net_profit)
                  )}
                </td>
                <td className="max-w-[280px] px-3 py-2 text-xs text-muted-foreground">
                  {isMissing(calc.recommended_price) ? (
                    `Add ${calc.recommended_price.missing}`
                  ) : (
                    <>
                      <span className="font-medium text-foreground">
                        {fmtMoney(calc.recommended_price)}
                      </span>
                      <span className="block">{calc.recommendation}</span>
                    </>
                  )}
                </td>
                <td className="px-3 py-2 text-right text-xs">
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() => {
                      setShowForm(false);
                      setEditing(check);
                    }}
                  >
                    Edit
                  </button>
                  <span className="mx-1 text-border">·</span>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-destructive hover:underline"
                    onClick={() => deleteCheck(check.id)}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AssumptionsBar({
  assumptions,
  canEdit,
}: {
  assumptions: PricingAssumptions;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [paymentFee, setPaymentFee] = useState(String(assumptions.payment_fee_pct));
  const [refundRate, setRefundRate] = useState(String(assumptions.refund_rate_pct));
  const [marginFloor, setMarginFloor] = useState(String(assumptions.margin_floor));
  const [targetRoas, setTargetRoas] = useState(String(assumptions.target_roas));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!canEdit) return;
    let values: {
      paymentFee: number;
      refundRate: number;
      marginFloor: number;
      targetRoas: number;
    };
    try {
      values = {
        paymentFee: requiredNumber(paymentFee, { label: "Payment fee", min: 0, max: 100 }),
        refundRate: requiredNumber(refundRate, { label: "Refund rate", min: 0, max: 100 }),
        marginFloor: requiredNumber(marginFloor, { label: "Margin floor", min: 0 }),
        targetRoas: requiredNumber(targetRoas, { label: "Target ROAS", min: 0 }),
      };
    } catch (validationError) {
      setError((validationError as Error).message);
      return;
    }

    setError(null);
    setSaving(true);
    const ok = await runWrite(
      supabase
        .from("pricing_assumptions")
        .update({
          payment_fee_pct: values.paymentFee,
          refund_rate_pct: values.refundRate,
          margin_floor: values.marginFloor,
          target_roas: values.targetRoas,
        })
        .eq("id", "default"),
      { error: "Couldn't save the assumptions", success: "Assumptions updated" },
    );
    setSaving(false);
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: catalogKeys.pricingAssumptions() });
    setDirty(false);
  }

  function field(setter: (v: string) => void) {
    return (v: string) => {
      setter(v);
      setDirty(true);
    };
  }

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4">
      <p className="w-full text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {canEdit
          ? "Global assumptions — managers can edit these defaults"
          : "Global assumptions — only managers can edit these defaults"}
      </p>
      <div className="space-y-1.5">
        <Label className="text-xs">Payment fee %</Label>
        <Input
          className="h-8 w-24"
          inputMode="decimal"
          value={paymentFee}
          disabled={!canEdit}
          onChange={(e) => field(setPaymentFee)(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Refund rate %</Label>
        <Input
          className="h-8 w-24"
          inputMode="decimal"
          value={refundRate}
          disabled={!canEdit}
          onChange={(e) => field(setRefundRate)(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Margin floor (USD)</Label>
        <Input
          className="h-8 w-24"
          inputMode="decimal"
          value={marginFloor}
          disabled={!canEdit}
          onChange={(e) => field(setMarginFloor)(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Target ROAS (x)</Label>
        <Input
          className="h-8 w-24"
          inputMode="decimal"
          value={targetRoas}
          disabled={!canEdit}
          onChange={(e) => field(setTargetRoas)(e.target.value)}
        />
      </div>
      {canEdit && dirty && (
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? "Saving..." : "Save"}
        </Button>
      )}
      {error && <p className="w-full text-sm text-destructive">{error}</p>}
    </div>
  );
}

function PricingForm({
  clients,
  currencies,
  editing,
  onDone,
}: {
  clients: Array<{ id: string; name: string }>;
  currencies: CurrencyDefinition[];
  editing: PricingCheckWithClient | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState(editing?.client_id ?? clients[0]?.id ?? "");
  const [product, setProduct] = useState(editing?.product ?? "");
  const [currency, setCurrency] = useState<PricingCurrency>(editing?.currency ?? "USD");
  const [priceLocal, setPriceLocal] = useState(editing ? String(editing.price_local) : "");
  const [cogs, setCogs] = useState(editing?.cogs != null ? String(editing.cogs) : "");
  const [shipping, setShipping] = useState(
    editing?.shipping != null ? String(editing.shipping) : "0",
  );
  const [otherCosts, setOtherCosts] = useState(
    editing?.other_costs != null ? String(editing.other_costs) : "0",
  );
  const [orders, setOrders] = useState(editing?.orders != null ? String(editing.orders) : "");
  const [adSpend, setAdSpend] = useState(editing?.ad_spend != null ? String(editing.ad_spend) : "");
  const [refundsActual, setRefundsActual] = useState(
    editing?.refunds_actual != null ? String(editing.refunds_actual) : "",
  );
  const selectedRate = currencies.find((item) => item.code === currency)?.rate_to_usd ?? 1;
  const [actualRevenue, setActualRevenue] = useState(
    editing
      ? String(
          editing.currency === "USD"
            ? (editing.actual_revenue_usd ?? editing.actual_revenue_local ?? "")
            : (editing.actual_revenue_local ??
                (editing.actual_revenue_usd != null
                  ? Math.round((editing.actual_revenue_usd / selectedRate) * 100) / 100
                  : "")),
        )
      : "",
  );
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId || !product.trim()) {
      setError("Pick a client, name the product, and set a price.");
      return;
    }

    let numericValues: {
      priceLocal: number;
      cogs: number | null;
      shipping: number | null;
      otherCosts: number | null;
      orders: number | null;
      adSpend: number | null;
      refundsActual: number | null;
      actualRevenue: number | null;
    };
    try {
      numericValues = {
        priceLocal: requiredNumber(priceLocal, { label: "Price", min: 0 }),
        cogs: optionalNumber(cogs, { label: "COGS", min: 0 }),
        shipping: optionalNumber(shipping, { label: "Shipping", min: 0 }),
        otherCosts: optionalNumber(otherCosts, { label: "Other costs", min: 0 }),
        orders: optionalNumber(orders, { label: "Orders", integer: true, min: 0 }),
        adSpend: optionalNumber(adSpend, { label: "Ad spend", min: 0 }),
        refundsActual: optionalNumber(refundsActual, { label: "Actual refunds", min: 0 }),
        actualRevenue: optionalNumber(actualRevenue, {
          label: "Revenue",
          min: 0,
        }),
      };
    } catch (validationError) {
      setError((validationError as Error).message);
      return;
    }

    setSaving(true);
    setError(null);
    const payload = {
      client_id: clientId,
      product: product.trim(),
      currency,
      price_local: numericValues.priceLocal,
      cogs: numericValues.cogs,
      shipping: numericValues.shipping,
      other_costs: numericValues.otherCosts,
      orders: numericValues.orders,
      ad_spend: numericValues.adSpend,
      refunds_actual: numericValues.refundsActual,
      actual_revenue_local: currency === "USD" ? null : numericValues.actualRevenue,
      actual_revenue_usd: currency === "USD" ? numericValues.actualRevenue : null,
      notes: notes.trim() || null,
    };
    const { error: err } = editing
      ? await supabase.from("product_pricing_checks").update(payload).eq("id", editing.id)
      : await supabase.from("product_pricing_checks").insert(payload);
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: catalogKeys.pricingChecks() });
    onDone();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Client</Label>
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pricing-product">Product</Label>
          <Input
            id="pricing-product"
            value={product}
            onChange={(e) => setProduct(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Currency</Label>
          <select
            value={currency}
            onChange={(e) => setCurrency(e.target.value as PricingCurrency)}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {currencies
              .filter((item) => item.is_active || item.code === currency)
              .map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code} — {item.name}
                </option>
              ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="space-y-1.5">
          <Label>Price ({currency}) *</Label>
          <Input
            inputMode="decimal"
            required
            value={priceLocal}
            onChange={(e) => setPriceLocal(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>COGS (USD)</Label>
          <Input inputMode="decimal" value={cogs} onChange={(e) => setCogs(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Shipping (USD)</Label>
          <Input
            inputMode="decimal"
            value={shipping}
            onChange={(e) => setShipping(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Other costs (USD)</Label>
          <Input
            inputMode="decimal"
            value={otherCosts}
            onChange={(e) => setOtherCosts(e.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label>Orders (#)</Label>
          <Input inputMode="numeric" value={orders} onChange={(e) => setOrders(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Ad spend (USD)</Label>
          <Input inputMode="decimal" value={adSpend} onChange={(e) => setAdSpend(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Refunds — actual (USD, optional)</Label>
          <Input
            inputMode="decimal"
            value={refundsActual}
            onChange={(e) => setRefundsActual(e.target.value)}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Revenue ({currency}, optional)</Label>
          <Input
            inputMode="decimal"
            value={actualRevenue}
            onChange={(e) => setActualRevenue(e.target.value)}
            placeholder={`Revenue in ${currency}`}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Notes</Label>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Leave Revenue blank to model it as Price × Orders. Currency conversion uses the rate in the
        Currency catalog.
      </p>
      <p className="text-xs text-muted-foreground">
        Number formats accepted: 1,234.56 or 1.234,56. Ambiguous values are rejected.
      </p>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving..." : editing ? "Save changes" : "Add product"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function requiredNumber(raw: string, options: Omit<NumberInputOptions, "required">) {
  const result = parseNumberInput(raw, { ...options, required: true });
  if (!result.ok) throw new Error(result.error);
  if (result.value === null) throw new Error(`${options.label} is required.`);
  return result.value;
}

function optionalNumber(raw: string, options: Omit<NumberInputOptions, "required">) {
  const result = parseNumberInput(raw, options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
