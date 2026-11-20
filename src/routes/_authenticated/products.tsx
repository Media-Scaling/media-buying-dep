import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Boxes, PackageCheck, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/app/chip";
import { SummaryCard } from "@/components/app/summary-card";
import {
  type CatalogProduct,
  type ProductDeliverable,
  useProductCatalog,
} from "@/features/catalog/queries";
import { catalogKeys } from "@/features/catalog/query-keys";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";

export const Route = createFileRoute("/_authenticated/products")({
  head: () => ({
    meta: [
      { title: "Products | Media Buying Hub" },
      {
        name: "description",
        content: "Configure Media Scaling products and their operational deliverables.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("catalog.manage"),
  component: ProductsPage,
});

type ProductFormState = {
  code: string;
  name: string;
  description: string;
  operationalNotes: string;
  commercialNotes: string;
};

const EMPTY_PRODUCT: ProductFormState = {
  code: "",
  name: "",
  description: "",
  operationalNotes: "",
  commercialNotes: "",
};

function ProductsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useProductCatalog();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [productForm, setProductForm] = useState<ProductFormState>(EMPTY_PRODUCT);

  const products = useMemo(() => data?.products ?? [], [data?.products]);
  const deliverables = useMemo(() => data?.deliverables ?? [], [data?.deliverables]);
  const selectedProduct = products.find((product) => product.id === selectedId) ?? products[0];

  useEffect(() => {
    if (!selectedId && products[0]) setSelectedId(products[0].id);
    if (
      selectedId &&
      products.length > 0 &&
      !products.some((product) => product.id === selectedId)
    ) {
      setSelectedId(products[0]?.id ?? null);
    }
  }, [products, selectedId]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: catalogKeys.products() });
  }

  async function createProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = productForm.code.trim();
    const name = productForm.name.trim();
    if (!code || !name) {
      toast.error("Product code and name are required");
      return;
    }

    setCreating(true);
    const { data: created, error: createError } = await supabase
      .from("products")
      .insert({
        code,
        name,
        description: productForm.description,
        operational_notes: productForm.operationalNotes,
        commercial_notes: productForm.commercialNotes,
      })
      .select("id")
      .single();

    if (createError) {
      toast.error("Couldn't create this product", { description: createError.message });
    } else {
      toast.success("Product created");
      setProductForm(EMPTY_PRODUCT);
      setCreateOpen(false);
      setSelectedId(created.id);
      await refresh();
    }
    setCreating(false);
  }

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading products...</p>;

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
        Couldn't load the product catalog: {(error as Error).message}
      </div>
    );
  }

  const activeProducts = products.filter((product) => product.status === "active");
  const activeDeliverables = deliverables.filter((deliverable) => deliverable.is_active);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Products</h1>
          <p className="text-sm text-muted-foreground">
            Configure the services sold by Media Scaling and the deliverables included in each one.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" />
          Add product
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryCard label="Active products" value={String(activeProducts.length)} />
        <SummaryCard
          label="Active deliverables"
          value={String(activeDeliverables.length)}
          hint="Across the entire catalog"
        />
        <SummaryCard
          label="Archived products"
          value={String(products.length - activeProducts.length)}
        />
      </div>

      {products.length === 0 ? (
        <EmptyCatalog onCreate={() => setCreateOpen(true)} />
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                Product catalog
              </p>
            </div>
            <div className="divide-y divide-border">
              {products.map((product) => {
                const count = deliverables.filter(
                  (deliverable) => deliverable.product_id === product.id && deliverable.is_active,
                ).length;
                const selected = product.id === selectedProduct?.id;
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => setSelectedId(product.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      selected ? "bg-primary/8" : "hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{product.name}</p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {product.code} · {count} deliverables
                        </p>
                      </div>
                      <span
                        className={`mt-1 size-2 shrink-0 rounded-full ${
                          product.status === "active" ? "bg-success" : "bg-muted-foreground/50"
                        }`}
                        aria-label={product.status}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {selectedProduct && (
            <ProductEditor
              key={selectedProduct.id}
              product={selectedProduct}
              deliverables={deliverables.filter(
                (deliverable) => deliverable.product_id === selectedProduct.id,
              )}
              onRefresh={refresh}
            />
          )}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <form onSubmit={createProduct} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add product</DialogTitle>
              <DialogDescription>
                Add a commercial Media Scaling service. Ecommerce products tested for clients remain
                separate from this catalog.
              </DialogDescription>
            </DialogHeader>
            <ProductFields idPrefix="create" value={productForm} onChange={setProductForm} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Creating..." : "Create product"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EmptyCatalog({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center">
      <Boxes className="mx-auto size-8 text-muted-foreground" />
      <h2 className="mt-3 text-base font-semibold">No products configured</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        Create the first product only after its commercial name and deliverables have been
        validated.
      </p>
      <Button type="button" size="sm" className="mt-4" onClick={onCreate}>
        <Plus className="size-4" />
        Add first product
      </Button>
    </div>
  );
}

function ProductEditor({
  product,
  deliverables,
  onRefresh,
}: {
  product: CatalogProduct;
  deliverables: ProductDeliverable[];
  onRefresh: () => Promise<void>;
}) {
  const [form, setForm] = useState<ProductFormState>(() => productToForm(product));
  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  useEffect(() => setForm(productToForm(product)), [product]);

  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.code.trim() || !form.name.trim()) {
      toast.error("Product code and name are required");
      return;
    }

    setSaving(true);
    const ok = await runWrite(
      supabase
        .from("products")
        .update({
          code: form.code,
          name: form.name,
          description: form.description,
          operational_notes: form.operationalNotes,
          commercial_notes: form.commercialNotes,
        })
        .eq("id", product.id),
      { error: "Couldn't save this product", success: "Product saved" },
    );
    if (ok) await onRefresh();
    setSaving(false);
  }

  async function toggleProductStatus() {
    const archiving = product.status === "active";
    if (
      archiving &&
      !window.confirm(
        "Archive this product? It will no longer be available to account managers, but its history will be retained.",
      )
    ) {
      return;
    }

    setStatusBusy(true);
    const ok = await runWrite(
      supabase
        .from("products")
        .update({ status: archiving ? "archived" : "active" })
        .eq("id", product.id),
      {
        error: `Couldn't ${archiving ? "archive" : "restore"} this product`,
        success: archiving ? "Product archived" : "Product restored",
      },
    );
    if (ok) await onRefresh();
    setStatusBusy(false);
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{product.name}</h2>
              <Chip
                tone={
                  product.status === "active"
                    ? "bg-success-soft text-success"
                    : "bg-muted text-muted-foreground"
                }
              >
                {product.status === "active" ? "Active" : "Archived"}
              </Chip>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Catalog code: <span className="font-mono">{product.code}</span>
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={statusBusy}
            onClick={toggleProductStatus}
          >
            <Archive className="size-4" />
            {statusBusy
              ? "Saving..."
              : product.status === "active"
                ? "Archive product"
                : "Restore product"}
          </Button>
        </div>

        <form onSubmit={saveProduct} className="space-y-4">
          <ProductFields idPrefix={product.id} value={form} onChange={setForm} />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving..." : "Save product"}
            </Button>
          </div>
        </form>
      </section>

      <DeliverablesEditor product={product} deliverables={deliverables} onRefresh={onRefresh} />
    </div>
  );
}

function ProductFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: ProductFormState;
  onChange: (value: ProductFormState) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-product-code`}>Product code *</Label>
        <Input
          id={`${idPrefix}-product-code`}
          value={value.code}
          onChange={(event) => onChange({ ...value, code: event.target.value })}
          placeholder="LAUNCHPAD"
          autoComplete="off"
        />
        <p className="text-[11px] text-muted-foreground">
          Stable identifier. Spaces are converted to hyphens.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-product-name`}>Product name *</Label>
        <Input
          id={`${idPrefix}-product-name`}
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
          placeholder="Launchpad"
        />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-product-description`}>Description</Label>
        <Textarea
          id={`${idPrefix}-product-description`}
          rows={2}
          value={value.description}
          onChange={(event) => onChange({ ...value, description: event.target.value })}
          placeholder="Short description shown to the team"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-operational-notes`}>Operational notes</Label>
        <Textarea
          id={`${idPrefix}-operational-notes`}
          rows={3}
          value={value.operationalNotes}
          onChange={(event) => onChange({ ...value, operationalNotes: event.target.value })}
          placeholder="Internal process, scope, and operating rules"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-commercial-notes`}>Commercial notes</Label>
        <Textarea
          id={`${idPrefix}-commercial-notes`}
          rows={3}
          value={value.commercialNotes}
          onChange={(event) => onChange({ ...value, commercialNotes: event.target.value })}
          placeholder="Commercial terms and package context"
        />
      </div>
    </div>
  );
}

function DeliverablesEditor({
  product,
  deliverables,
  onRefresh,
}: {
  product: CatalogProduct;
  deliverables: ProductDeliverable[];
  onRefresh: () => Promise<void>;
}) {
  const orderedDeliverables = useMemo(
    () => [...deliverables].sort((a, b) => a.display_order - b.display_order),
    [deliverables],
  );
  const [title, setTitle] = useState("");
  const [groupName, setGroupName] = useState("");
  const [adding, setAdding] = useState(false);

  async function addDeliverable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast.error("Deliverable title is required");
      return;
    }

    setAdding(true);
    const nextOrder = Math.max(0, ...orderedDeliverables.map((item) => item.display_order)) + 1;
    const ok = await runWrite(
      supabase.from("product_deliverables").insert({
        product_id: product.id,
        deliverable_key: `deliverable-${crypto.randomUUID()}`,
        title: cleanTitle,
        group_name: groupName,
        display_order: nextOrder,
      }),
      { error: "Couldn't add this deliverable", success: "Deliverable added" },
    );
    if (ok) {
      setTitle("");
      setGroupName("");
      await onRefresh();
    }
    setAdding(false);
  }

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-b border-border p-5">
        <div className="flex items-center gap-2">
          <PackageCheck className="size-4 text-primary" />
          <h2 className="font-semibold">Deliverables</h2>
          <Chip>{orderedDeliverables.filter((item) => item.is_active).length} active</Chip>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          Define what the team must deliver when this product is assigned to a client.
        </p>
      </div>

      <form
        onSubmit={addDeliverable}
        className="grid gap-3 border-b border-border bg-muted/15 p-4 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end"
      >
        <div className="space-y-1.5">
          <Label htmlFor={`new-deliverable-${product.id}`}>New deliverable</Label>
          <Input
            id={`new-deliverable-${product.id}`}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Deliverable title"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`new-deliverable-group-${product.id}`}>Group</Label>
          <Input
            id={`new-deliverable-group-${product.id}`}
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            placeholder="Optional group"
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={adding}>
          <Plus className="size-4" />
          {adding ? "Adding..." : "Add"}
        </Button>
      </form>

      {orderedDeliverables.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">
          No deliverables configured for this product.
        </p>
      ) : (
        <div className="divide-y divide-border">
          {orderedDeliverables.map((deliverable) => (
            <DeliverableRow key={deliverable.id} deliverable={deliverable} onRefresh={onRefresh} />
          ))}
        </div>
      )}
    </section>
  );
}

function DeliverableRow({
  deliverable,
  onRefresh,
}: {
  deliverable: ProductDeliverable;
  onRefresh: () => Promise<void>;
}) {
  const [title, setTitle] = useState(deliverable.title);
  const [description, setDescription] = useState(deliverable.description ?? "");
  const [groupName, setGroupName] = useState(deliverable.group_name ?? "");
  const [required, setRequired] = useState(deliverable.is_required);
  const [active, setActive] = useState(deliverable.is_active);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setTitle(deliverable.title);
    setDescription(deliverable.description ?? "");
    setGroupName(deliverable.group_name ?? "");
    setRequired(deliverable.is_required);
    setActive(deliverable.is_active);
  }, [deliverable]);

  async function saveDeliverable() {
    if (!title.trim()) {
      toast.error("Deliverable title is required");
      return;
    }

    setSaving(true);
    const ok = await runWrite(
      supabase
        .from("product_deliverables")
        .update({
          title,
          description,
          group_name: groupName,
          is_required: required,
          is_active: active,
        })
        .eq("id", deliverable.id),
      { error: "Couldn't save this deliverable", success: "Deliverable saved" },
    );
    if (ok) await onRefresh();
    setSaving(false);
  }

  async function archiveDeliverable() {
    const ok = await runWrite(
      supabase.from("product_deliverables").update({ is_active: false }).eq("id", deliverable.id),
      { error: "Couldn't archive this deliverable", success: "Deliverable archived" },
    );
    if (ok) await onRefresh();
  }

  // Deletes for good only when no client has completed it; otherwise offers to archive,
  // so completed client history is never lost.
  async function deleteDeliverable() {
    const confirmed = window.confirm(
      `Delete "${deliverable.title}" permanently?\n\n` +
        "It will also be removed from the pending tasks of every client with this product. " +
        "This cannot be undone.",
    );
    if (!confirmed) return;

    setDeleting(true);
    const { data, error } = await supabase.rpc("delete_product_deliverable", {
      target_deliverable_id: deliverable.id,
    });
    setDeleting(false);

    if (error) {
      if (error.message.includes("Archive it instead")) {
        const archive = window.confirm(
          `${error.message}\n\nArchive "${deliverable.title}" now? It disappears from new work, ` +
            "and completed client history is kept.",
        );
        if (archive) await archiveDeliverable();
        return;
      }
      toast.error("Couldn't delete this deliverable", { description: error.message });
      return;
    }

    const removed = (data as { client_tasks_removed?: number } | null)?.client_tasks_removed ?? 0;
    toast.success("Deliverable deleted", {
      description: removed
        ? `Removed from ${removed} client pending task${removed === 1 ? "" : "s"}.`
        : undefined,
    });
    await onRefresh();
  }

  return (
    <div className={`space-y-3 p-4 ${deliverable.is_active ? "" : "bg-muted/20 opacity-75"}`}>
      <div className="grid gap-3 lg:grid-cols-[40px_minmax(0,1fr)_200px]">
        <span className="pt-2 text-center text-xs tabular-nums text-muted-foreground">
          {deliverable.display_order}
        </span>
        <div className="space-y-2">
          <Input value={title} onChange={(event) => setTitle(event.target.value)} />
          <Textarea
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Description and acceptance context"
            className="min-h-16 text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Group</Label>
          <Input
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            placeholder="Optional group"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-4">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={required} onCheckedChange={setRequired} />
          Required
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={active} onCheckedChange={setActive} />
          Active
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={saveDeliverable}
        >
          {saving ? "Saving..." : "Save deliverable"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={saving || deleting}
          onClick={deleteDeliverable}
        >
          <Trash2 className="size-4" />
          {deleting ? "Deleting..." : "Delete"}
        </Button>
      </div>
    </div>
  );
}

function productToForm(product: CatalogProduct): ProductFormState {
  return {
    code: product.code,
    name: product.name,
    description: product.description ?? "",
    operationalNotes: product.operational_notes ?? "",
    commercialNotes: product.commercial_notes ?? "",
  };
}
