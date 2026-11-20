export const catalogKeys = {
  all: ["catalog"] as const,
  pricingAssumptions: () => [...catalogKeys.all, "pricing-assumptions"] as const,
  pricingChecks: () => [...catalogKeys.all, "pricing-checks"] as const,
  currencies: () => [...catalogKeys.all, "currencies"] as const,
  products: () => [...catalogKeys.all, "products"] as const,
  productDeliverables: (productId: string) =>
    [...catalogKeys.all, "product-deliverables", productId] as const,
  clientProducts: (clientId: string) => [...catalogKeys.all, "client-products", clientId] as const,
};
