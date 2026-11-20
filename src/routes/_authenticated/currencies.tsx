import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, BadgeDollarSign, Plus } from "lucide-react";
import { toast } from "sonner";
import { Chip } from "@/components/app/chip";
import { SummaryCard } from "@/components/app/summary-card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCurrencies } from "@/features/catalog/queries";
import { catalogKeys } from "@/features/catalog/query-keys";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { parseNumberInput } from "@/lib/numeric-input";
import type { CurrencyDefinition } from "@/lib/am";

export const Route = createFileRoute("/_authenticated/currencies")({
  head: () => ({
    meta: [
      { title: "Currencies | Media Buying Hub" },
      {
        name: "description",
        content: "Manage currencies and USD conversion rates used by pricing and test slots.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("catalog.manage"),
  component: CurrenciesPage,
});

type CurrencyForm = {
  code: string;
  name: string;
  symbol: string;
  rate: string;
  order: string;
};

const EMPTY_CURRENCY: CurrencyForm = {
  code: "",
  name: "",
  symbol: "",
  rate: "",
  order: "1000",
};

function CurrenciesPage() {
  const queryClient = useQueryClient();
  const currenciesQuery = useCurrencies();
  const currencies = useMemo(() => currenciesQuery.data ?? [], [currenciesQuery.data]);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CURRENCY);
  const selected = currencies.find((currency) => currency.code === selectedCode) ?? currencies[0];

  useEffect(() => {
    if (!selectedCode && currencies[0]) setSelectedCode(currencies[0].code);
    if (
      selectedCode &&
      currencies.length &&
      !currencies.some((item) => item.code === selectedCode)
    ) {
      setSelectedCode(currencies[0]?.code ?? null);
    }
  }, [currencies, selectedCode]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: catalogKeys.currencies() });
  }

  async function createCurrency(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseCurrencyForm(createForm);
    if (!parsed) return;

    setCreating(true);
    const { error } = await supabase.from("currencies").insert(parsed);
    if (error) {
      toast.error("Couldn't add this currency", { description: error.message });
    } else {
      toast.success("Currency added");
      setSelectedCode(parsed.code);
      setCreateForm(EMPTY_CURRENCY);
      setCreateOpen(false);
      await refresh();
    }
    setCreating(false);
  }

  if (currenciesQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading currencies...</p>;
  }

  if (currenciesQuery.error) {
    return (
      <p className="rounded-lg border border-destructive/30 bg-destructive-soft p-4 text-sm text-destructive">
        Couldn't load currencies: {(currenciesQuery.error as Error).message}
      </p>
    );
  }

  const activeCount = currencies.filter((currency) => currency.is_active).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Currencies</h1>
          <p className="text-sm text-muted-foreground">
            Manage the currencies and USD rates used by Pricing and Test slots.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" /> Add currency
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryCard label="Active currencies" value={String(activeCount)} />
        <SummaryCard label="Archived currencies" value={String(currencies.length - activeCount)} />
        <SummaryCard label="Base currency" value="USD" hint="Rate fixed at 1.00" />
      </div>

      {currencies.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <BadgeDollarSign className="mx-auto size-8 text-muted-foreground" />
          <h2 className="mt-3 text-base font-semibold">No currencies configured</h2>
          <Button type="button" size="sm" className="mt-4" onClick={() => setCreateOpen(true)}>
            Add first currency
          </Button>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3 text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              Currency catalog
            </div>
            <div className="divide-y divide-border">
              {currencies.map((currency) => (
                <button
                  key={currency.code}
                  type="button"
                  onClick={() => setSelectedCode(currency.code)}
                  className={`w-full px-4 py-3 text-left ${currency.code === selected?.code ? "bg-primary/8" : "hover:bg-muted/40"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">
                        {currency.code} · {currency.name}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        1 {currency.code} = {currency.rate_to_usd} USD
                      </p>
                    </div>
                    <Chip
                      tone={
                        currency.is_active
                          ? "bg-success-soft text-success"
                          : "bg-muted text-muted-foreground"
                      }
                    >
                      {currency.is_active ? "Active" : "Archived"}
                    </Chip>
                  </div>
                </button>
              ))}
            </div>
          </aside>
          {selected && <CurrencyEditor key={selected.code} currency={selected} refresh={refresh} />}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <form onSubmit={createCurrency} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add currency</DialogTitle>
              <DialogDescription>
                Use the three-letter ISO code and the current value of one unit in USD.
              </DialogDescription>
            </DialogHeader>
            <CurrencyFields value={createForm} onChange={setCreateForm} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Adding..." : "Add currency"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CurrencyEditor({
  currency,
  refresh,
}: {
  currency: CurrencyDefinition;
  refresh: () => Promise<void>;
}) {
  const [form, setForm] = useState<CurrencyForm>(() => currencyToForm(currency));
  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseCurrencyForm(form);
    if (!parsed) return;

    setSaving(true);
    const ok = await runWrite(
      supabase
        .from("currencies")
        .update({
          name: parsed.name,
          symbol: parsed.symbol,
          rate_to_usd: parsed.rate_to_usd,
          display_order: parsed.display_order,
        })
        .eq("code", currency.code),
      { error: "Couldn't save this currency", success: "Currency saved" },
    );
    if (ok) await refresh();
    setSaving(false);
  }

  async function toggleStatus() {
    if (currency.code === "USD") {
      toast.error("USD is the base currency and cannot be archived");
      return;
    }
    setStatusBusy(true);
    const ok = await runWrite(
      supabase
        .from("currencies")
        .update({ is_active: !currency.is_active })
        .eq("code", currency.code),
      {
        error: "Couldn't update this currency",
        success: currency.is_active ? "Currency archived" : "Currency restored",
      },
    );
    if (ok) await refresh();
    setStatusBusy(false);
  }

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{currency.name}</h2>
            <Chip
              tone={
                currency.is_active
                  ? "bg-success-soft text-success"
                  : "bg-muted text-muted-foreground"
              }
            >
              {currency.is_active ? "Active" : "Archived"}
            </Chip>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Currency code: <span className="font-mono">{currency.code}</span>
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={statusBusy || currency.code === "USD"}
          onClick={toggleStatus}
        >
          <Archive className="size-4" />
          {statusBusy ? "Saving..." : currency.is_active ? "Archive" : "Restore"}
        </Button>
      </div>
      <form onSubmit={save} className="space-y-4">
        <CurrencyFields
          value={form}
          onChange={setForm}
          codeLocked
          rateLocked={currency.code === "USD"}
        />
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Saving..." : "Save currency"}
          </Button>
        </div>
      </form>
    </section>
  );
}

function CurrencyFields({
  value,
  onChange,
  codeLocked = false,
  rateLocked = false,
}: {
  value: CurrencyForm;
  onChange: (value: CurrencyForm) => void;
  codeLocked?: boolean;
  rateLocked?: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label>Currency code *</Label>
        <Input
          value={value.code}
          disabled={codeLocked}
          maxLength={3}
          placeholder="USD"
          onChange={(event) => onChange({ ...value, code: event.target.value.toUpperCase() })}
        />
      </div>
      <div className="space-y-1.5">
        <Label>Name *</Label>
        <Input
          value={value.name}
          placeholder="US Dollar"
          onChange={(event) => onChange({ ...value, name: event.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label>Symbol</Label>
        <Input
          value={value.symbol}
          placeholder="$"
          onChange={(event) => onChange({ ...value, symbol: event.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label>Value of 1 unit in USD *</Label>
        <Input
          inputMode="decimal"
          value={value.rate}
          disabled={rateLocked}
          placeholder="e.g. 1.17"
          onChange={(event) => onChange({ ...value, rate: event.target.value })}
        />
        {rateLocked && (
          <p className="text-xs text-muted-foreground">USD is the base currency (always 1.00).</p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label>Display order</Label>
        <Input
          inputMode="numeric"
          value={value.order}
          onChange={(event) => onChange({ ...value, order: event.target.value })}
        />
      </div>
    </div>
  );
}

function parseCurrencyForm(form: CurrencyForm) {
  const code = form.code.trim().toUpperCase();
  const name = form.name.trim();
  const parsedRate = parseNumberInput(form.rate, { label: "USD rate", required: true });
  const parsedOrder = parseNumberInput(form.order, {
    label: "Display order",
    required: true,
    integer: true,
    min: 0,
  });
  if (!/^[A-Z]{3}$/.test(code)) {
    toast.error("Use a valid three-letter currency code");
    return null;
  }
  if (!name) {
    toast.error("Currency name is required");
    return null;
  }
  if (!parsedRate.ok) {
    toast.error(parsedRate.error);
    return null;
  }
  const rate = parsedRate.value ?? 0;
  if (rate <= 0) {
    toast.error("USD rate must be greater than zero");
    return null;
  }
  if (code === "USD" && rate !== 1) {
    toast.error("USD is the base currency and must stay at 1.00");
    return null;
  }
  if (!parsedOrder.ok) {
    toast.error(parsedOrder.error);
    return null;
  }
  const order = parsedOrder.value ?? 1000;
  return {
    code,
    name,
    symbol: form.symbol.trim() || null,
    rate_to_usd: rate,
    display_order: order,
  };
}

function currencyToForm(currency: CurrencyDefinition): CurrencyForm {
  return {
    code: currency.code,
    name: currency.name,
    symbol: currency.symbol ?? "",
    rate: String(currency.rate_to_usd),
    order: String(currency.display_order),
  };
}
