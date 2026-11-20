import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, CheckCircle2, PackagePlus, RotateCcw } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  type ClientProduct,
  type ClientProductDeliverable,
  useClientProducts,
  useProductCatalog,
} from "@/features/catalog/queries";
import { catalogKeys } from "@/features/catalog/query-keys";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { runWrite } from "@/lib/db";
import { pct } from "@/lib/am";

type ProductStatus = Database["public"]["Enums"]["client_product_status"];

const STATUS_LABEL: Record<ProductStatus, string> = {
  active: "Active",
  completed: "Completed",
  removed: "Removed",
};

const STATUS_TONE: Record<ProductStatus, string> = {
  active: "bg-primary/10 text-primary",
  completed: "bg-success-soft text-success",
  removed: "bg-muted text-muted-foreground",
};

export function ClientProducts({ clientId, canManage }: { clientId: string; canManage: boolean }) {
  const queryClient = useQueryClient();
  const clientProductsQuery = useClientProducts(clientId);
  const catalogQuery = useProductCatalog();
  const [selectedProductId, setSelectedProductId] = useState("");
  const [assigning, setAssigning] = useState(false);

  const assignments = useMemo(
    () => clientProductsQuery.data?.assignments ?? [],
    [clientProductsQuery.data?.assignments],
  );
  const deliverables = useMemo(
    () => clientProductsQuery.data?.deliverables ?? [],
    [clientProductsQuery.data?.deliverables],
  );
  const availableProducts = useMemo(() => {
    const assignedProductIds = new Set(assignments.map((assignment) => assignment.product_id));
    return (catalogQuery.data?.products ?? []).filter(
      (product) => product.status === "active" && !assignedProductIds.has(product.id),
    );
  }, [assignments, catalogQuery.data?.products]);

  useEffect(() => {
    if (!selectedProductId && availableProducts[0]) {
      setSelectedProductId(availableProducts[0].id);
    }
    if (
      selectedProductId &&
      !availableProducts.some((product) => product.id === selectedProductId)
    ) {
      setSelectedProductId(availableProducts[0]?.id ?? "");
    }
  }, [availableProducts, selectedProductId]);

  async function refresh() {
    // Assigning, completing or removing a product can change the Primary product
    // (Ownership and lifecycle), so the client record is refreshed too.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: catalogKeys.clientProducts(clientId) }),
      queryClient.invalidateQueries({ queryKey: portfolioKeys.client(clientId) }),
      queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() }),
    ]);
  }

  async function assignProduct(productId = selectedProductId) {
    if (!productId) return;
    setAssigning(true);
    const ok = await runWrite(
      supabase.rpc("assign_product_to_client", {
        target_client_id: clientId,
        target_product_id: productId,
      }),
      { error: "Couldn't assign this product", success: "Product assigned" },
    );
    if (ok) {
      setSelectedProductId("");
      await refresh();
    }
    setAssigning(false);
  }

  if (clientProductsQuery.isLoading || catalogQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading client products...</p>;
  }

  const loadError = clientProductsQuery.error ?? catalogQuery.error;
  if (loadError) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
        Couldn't load client products: {(loadError as Error).message}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Products and deliverables
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Product delivery is tracked separately from the global onboarding checklist.
          </p>
        </div>

        {canManage && availableProducts.length > 0 && (
          <div className="flex min-w-[280px] flex-wrap items-center justify-end gap-2">
            <select
              value={selectedProductId}
              onChange={(event) => setSelectedProductId(event.target.value)}
              className="h-9 min-w-[210px] rounded-md border border-input bg-background px-3 text-sm"
              aria-label="Product to assign"
            >
              {availableProducts.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name} ({product.code})
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              disabled={!selectedProductId || assigning}
              onClick={() => assignProduct()}
            >
              <PackagePlus className="size-4" />
              {assigning ? "Assigning..." : "Assign product"}
            </Button>
          </div>
        )}
      </div>

      {assignments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center">
          <PackagePlus className="mx-auto size-7 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium">No products assigned</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {canManage
              ? availableProducts.length > 0
                ? "Choose an active catalog product to begin delivery tracking."
                : "Create or restore an active catalog product before assigning it."
              : "A manager must assign a product before its deliverables appear here."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {assignments.map((assignment) => (
            <ClientProductCard
              key={assignment.id}
              clientId={clientId}
              assignment={assignment}
              deliverables={deliverables.filter(
                (deliverable) => deliverable.client_product_id === assignment.id,
              )}
              canManage={canManage}
              canActivate={
                (catalogQuery.data?.products ?? []).find(
                  (product) => product.id === assignment.product_id,
                )?.status === "active"
              }
              onRefresh={refresh}
              onReactivate={assignProduct}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ClientProductCard({
  clientId,
  assignment,
  deliverables,
  canManage,
  canActivate,
  onRefresh,
  onReactivate,
}: {
  clientId: string;
  assignment: ClientProduct;
  deliverables: ClientProductDeliverable[];
  canManage: boolean;
  canActivate: boolean;
  onRefresh: () => Promise<void>;
  onReactivate: (productId: string) => Promise<void>;
}) {
  const activeDeliverables = deliverables.filter((deliverable) => !deliverable.retired_at);
  const done = activeDeliverables.filter((deliverable) => deliverable.status === "done").length;
  const requiredPending = activeDeliverables.some(
    (deliverable) => deliverable.is_required && deliverable.status !== "done",
  );
  const editable = assignment.status === "active";

  async function setStatus(status: ProductStatus) {
    if (
      status === "removed" &&
      !window.confirm("Remove this product from the client? Its delivery history will be retained.")
    ) {
      return;
    }

    const ok = await runWrite(
      supabase.rpc("set_client_product_status", {
        target_client_product_id: assignment.id,
        requested_status: status,
      }),
      {
        error: status === "completed" ? "Couldn't complete this product" : "Couldn't update it",
        success:
          status === "completed"
            ? "Product completed"
            : status === "removed"
              ? "Product removed"
              : "Product reopened",
      },
    );
    if (ok) await onRefresh();
  }

  return (
    <section
      className={`overflow-hidden rounded-xl border border-border bg-card ${assignment.status === "removed" ? "opacity-75" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{assignment.product_name}</h3>
            <Chip tone={STATUS_TONE[assignment.status]}>{STATUS_LABEL[assignment.status]}</Chip>
            <span className="font-mono text-[11px] text-muted-foreground">
              {assignment.product_code}
            </span>
          </div>
          <div className="mt-2 flex max-w-lg items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded bg-muted">
              <div
                className="h-full rounded bg-primary transition-all"
                style={{ width: `${pct(done, activeDeliverables.length)}%` }}
              />
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">
              {done}/{activeDeliverables.length}
            </span>
          </div>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {assignment.status === "active" && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={requiredPending}
                  title={requiredPending ? "Complete all required deliverables first" : undefined}
                  onClick={() => setStatus("completed")}
                >
                  <CheckCircle2 className="size-4" />
                  Complete
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setStatus("removed")}
                >
                  <Archive className="size-4" />
                  Remove
                </Button>
              </>
            )}
            {assignment.status === "completed" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canActivate}
                title={!canActivate ? "Restore the catalog product first" : undefined}
                onClick={() => setStatus("active")}
              >
                <RotateCcw className="size-4" />
                Reopen
              </Button>
            )}
            {assignment.status === "removed" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canActivate}
                title={!canActivate ? "Restore the catalog product first" : undefined}
                onClick={() => onReactivate(assignment.product_id)}
              >
                <RotateCcw className="size-4" />
                Reactivate
              </Button>
            )}
          </div>
        )}
      </div>

      <DeliverableList clientId={clientId} deliverables={deliverables} editable={editable} />
    </section>
  );
}

function DeliverableList({
  clientId,
  deliverables,
  editable,
}: {
  clientId: string;
  deliverables: ClientProductDeliverable[];
  editable: boolean;
}) {
  const active = deliverables.filter((deliverable) => !deliverable.retired_at);
  const retired = deliverables.filter((deliverable) => deliverable.retired_at);

  if (active.length === 0 && retired.length === 0) {
    return (
      <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
        This product has no deliverables configured.
      </p>
    );
  }

  return (
    <div className="divide-y divide-border border-t border-border">
      {active.map((deliverable) => (
        <DeliverableRow
          key={deliverable.id}
          clientId={clientId}
          deliverable={deliverable}
          editable={editable}
        />
      ))}
      {retired.length > 0 && (
        <details className="bg-muted/20 px-4 py-2.5">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {retired.length} retired {retired.length === 1 ? "deliverable" : "deliverables"}
          </summary>
          <div className="mt-2 space-y-1 pl-4 text-xs text-muted-foreground">
            {retired.map((deliverable) => (
              <p key={deliverable.id}>
                {deliverable.title} · {deliverable.status === "done" ? "completed" : "pending"}
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function DeliverableRow({
  clientId,
  deliverable,
  editable,
}: {
  clientId: string;
  deliverable: ClientProductDeliverable;
  editable: boolean;
}) {
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState(deliverable.notes ?? "");
  const [showNotes, setShowNotes] = useState(Boolean(deliverable.notes));
  const checked = deliverable.status === "done";

  useEffect(() => setNotes(deliverable.notes ?? ""), [deliverable.notes]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: catalogKeys.clientProducts(clientId) });
  }

  async function toggle(done: boolean) {
    if (!editable) return;
    const ok = await runWrite(
      supabase
        .from("client_product_deliverables")
        .update({ status: done ? "done" : "pending" })
        .eq("id", deliverable.id),
      { error: "Couldn't update this deliverable" },
    );
    if (ok) await refresh();
  }

  async function saveNotes() {
    if (!editable) return;
    const ok = await runWrite(
      supabase
        .from("client_product_deliverables")
        .update({ notes: notes.trim() || null })
        .eq("id", deliverable.id),
      { error: "Couldn't save this note", success: "Note saved" },
    );
    if (ok) await refresh();
  }

  return (
    <div className="px-4 py-3">
      <div className="flex items-start gap-3">
        <Checkbox
          checked={checked}
          disabled={!editable}
          onCheckedChange={(value) => toggle(Boolean(value))}
          className="mt-0.5"
        />
        <span className="w-6 shrink-0 text-xs tabular-nums text-muted-foreground">
          {deliverable.display_order}.
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-sm ${checked ? "text-muted-foreground line-through" : ""}`}>
              {deliverable.title}
            </span>
            {deliverable.is_required && (
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Required
              </span>
            )}
            {deliverable.group_name && (
              <span className="text-[11px] text-muted-foreground">{deliverable.group_name}</span>
            )}
          </div>
          {deliverable.description && (
            <p className="mt-0.5 text-xs text-muted-foreground">{deliverable.description}</p>
          )}
        </div>
        <button
          type="button"
          disabled={!editable}
          onClick={() => setShowNotes((current) => !current)}
          className="shrink-0 text-xs text-muted-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-50"
        >
          {notes ? "Note" : "+ note"}
        </button>
      </div>
      {showNotes && (
        <div className="mt-2 flex items-start gap-2 pl-12">
          <Textarea
            rows={2}
            value={notes}
            disabled={!editable}
            onChange={(event) => setNotes(event.target.value)}
            className="text-sm"
          />
          {editable && (
            <Button type="button" size="sm" variant="outline" onClick={saveNotes}>
              Save
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
