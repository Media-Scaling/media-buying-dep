import { Label } from "@/components/ui/label";
import type { CatalogProduct } from "@/features/catalog/queries";

export function ProductSelect({
  value,
  onChange,
  products,
  required = false,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  products: CatalogProduct[];
  required?: boolean;
  disabled?: boolean;
}) {
  const visibleProducts = products.filter(
    (product) => product.status === "active" || product.id === value,
  );

  return (
    <div className="space-y-1.5">
      <Label htmlFor="primary_product_id">Product{required ? " *" : ""}</Label>
      <select
        id="primary_product_id"
        value={value}
        required={required}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
      >
        <option value="">Select a registered product</option>
        {visibleProducts.map((product) => (
          <option key={product.id} value={product.id} disabled={product.status !== "active"}>
            {product.name}
            {product.status !== "active" ? " (Archived)" : ""}
          </option>
        ))}
      </select>
      {visibleProducts.length === 0 && (
        <p className="text-xs text-warning">Add an active product before assigning clients.</p>
      )}
    </div>
  );
}
