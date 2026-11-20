import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { CurrencyDefinition, PricingAssumptions, ProductPricingCheck } from "@/lib/am";
import { catalogKeys } from "./query-keys";

export type CatalogProduct = Tables<"products">;
export type ProductDeliverable = Tables<"product_deliverables">;
export type ClientProduct = Tables<"client_products">;
export type ClientProductDeliverable = Tables<"client_product_deliverables">;

export type ProductCatalogData = {
  products: CatalogProduct[];
  deliverables: ProductDeliverable[];
};

export async function getProductCatalog(): Promise<ProductCatalogData> {
  const [productsResult, deliverablesResult] = await Promise.all([
    supabase.from("products").select("*").order("status").order("name"),
    supabase.from("product_deliverables").select("*").order("display_order"),
  ]);
  if (productsResult.error) throw productsResult.error;
  if (deliverablesResult.error) throw deliverablesResult.error;

  return {
    products: productsResult.data ?? [],
    deliverables: deliverablesResult.data ?? [],
  };
}

export function useProductCatalog() {
  return useQuery({
    queryKey: catalogKeys.products(),
    queryFn: getProductCatalog,
    refetchOnMount: "always",
  });
}

export async function getCurrencies() {
  const { data, error } = await supabase
    .from("currencies")
    .select("*")
    .order("display_order")
    .order("code");
  if (error) throw error;
  return (data ?? []) as CurrencyDefinition[];
}

export function useCurrencies() {
  return useQuery({ queryKey: catalogKeys.currencies(), queryFn: getCurrencies });
}

export type ClientProductsData = {
  assignments: ClientProduct[];
  deliverables: ClientProductDeliverable[];
};

export async function getClientProducts(clientId: string): Promise<ClientProductsData> {
  const assignmentsResult = await supabase
    .from("client_products")
    .select("*")
    .eq("client_id", clientId)
    .order("assigned_at", { ascending: false });

  if (assignmentsResult.error) throw assignmentsResult.error;
  const assignments = assignmentsResult.data ?? [];
  if (assignments.length === 0) return { assignments, deliverables: [] };

  const deliverablesResult = await supabase
    .from("client_product_deliverables")
    .select("*")
    .in(
      "client_product_id",
      assignments.map((assignment) => assignment.id),
    )
    .order("display_order");

  if (deliverablesResult.error) throw deliverablesResult.error;
  return { assignments, deliverables: deliverablesResult.data ?? [] };
}

export function useClientProducts(clientId: string) {
  return useQuery({
    queryKey: catalogKeys.clientProducts(clientId),
    queryFn: () => getClientProducts(clientId),
  });
}

export async function getPricingAssumptions() {
  const { data, error } = await supabase
    .from("pricing_assumptions")
    .select("*")
    .eq("id", "default")
    .single();
  if (error) throw error;
  return data as unknown as PricingAssumptions;
}

export function usePricingAssumptions() {
  return useQuery({
    queryKey: catalogKeys.pricingAssumptions(),
    queryFn: getPricingAssumptions,
  });
}

export type PricingCheckWithClient = ProductPricingCheck & { client_name: string };

export async function getPricingChecksData() {
  const { data, error } = await supabase
    .from("product_pricing_checks")
    .select("*, clients(name)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (
    (data ?? []) as unknown as Array<ProductPricingCheck & { clients: { name: string } | null }>
  ).map((check) => ({
    ...check,
    client_name: check.clients?.name ?? "—",
  })) as PricingCheckWithClient[];
}

export function usePricingChecksData() {
  return useQuery({ queryKey: catalogKeys.pricingChecks(), queryFn: getPricingChecksData });
}
