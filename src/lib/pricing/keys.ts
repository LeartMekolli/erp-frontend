/** Pricing's cache keys. They live apart from its hooks so the Catalog's mutations can mark Pricing stale without importing them. */
export const pricingKeys = {
  all: ["pricing"] as const,
  steps: ["pricing", "steps"] as const,
  prices: (stepTypeId: string) => ["pricing", "prices", stepTypeId] as const,
  profile: ["pricing", "profile"] as const,
};
