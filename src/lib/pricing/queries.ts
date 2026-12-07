"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type {
  Material,
  PricingProfile,
  PricingStep,
  QuoteGroup,
  StepPrice,
  StepPriceBody,
  StepTypeResponse,
  Unit,
} from "@/lib/api/schema-types";
import { useApiMutation } from "@/lib/query/use-api-mutation";
import { workflowKeys } from "@/lib/workflows/queries";

export const pricingKeys = {
  all: ["pricing"] as const,
  steps: ["pricing", "steps"] as const,
  prices: (stepTypeId: string) => ["pricing", "prices", stepTypeId] as const,
  profile: ["pricing", "profile"] as const,
  materials: ["pricing", "materials"] as const,
  units: ["pricing", "units"] as const,
};

/** Pricing changes show on the Pricing page and on `/steps` (its Priced column), so both caches read again. */
function useInvalidatePricing() {
  const client = useQueryClient();
  return () => Promise.all([client.invalidateQueries({ queryKey: pricingKeys.all }), client.invalidateQueries({ queryKey: workflowKeys.all })]);
}

/** Every active step type in position order, with whether it has a default price and how many materials have their own. Needs `pricing.read`. */
export function usePricingSteps(enabled = true) {
  return useQuery({
    queryKey: pricingKeys.steps,
    queryFn: async (): Promise<PricingStep[]> => {
      const { data, error, response } = await api.GET("/pricing/step-types");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
  });
}

/** One step's prices: its default first, then each material's own. */
export function useStepPrices(stepTypeId: string) {
  return useQuery({
    queryKey: pricingKeys.prices(stepTypeId),
    // An empty id is a step not known yet (its list still loading): nothing to ask for.
    enabled: stepTypeId !== "",
    queryFn: async (): Promise<StepPrice[]> => {
      const { data, error, response } = await api.GET("/pricing/step-types/{id}/prices", { params: { path: { id: stepTypeId } } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
  });
}

/**
 * Starts pricing a step (a group) or stops it (`null`). Rejects with the problem: 409 for stopping a step that has a
 * price. erp-api gives that 409 no `code` yet, so callers treat any 409 here as "has prices".
 */
export function useSetQuoteGroup() {
  const invalidate = useInvalidatePricing();
  return useApiMutation<{ id: string; group: QuoteGroup | null }, StepTypeResponse>(
    async ({ id, group }, key) => {
      const { data, error, response } = await api.PATCH("/pricing/step-types/{id}", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body: { summary_group: group },
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: invalidate },
  );
}

/** Sets a step's default price or one material's price. Rejects with the problem: 400 `step_not_priced` or `step_price_invalid` (with `errors`). */
export function useSaveStepPrice(stepTypeId: string) {
  const invalidate = useInvalidatePricing();
  return useApiMutation<StepPriceBody, StepPrice>(
    async (body, key) => {
      const { data, error, response } = await api.PUT("/pricing/step-types/{id}/prices", {
        params: { path: { id: stepTypeId }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: invalidate },
  );
}

/** Removes one price of a step, by the price's id. */
export function useRemoveStepPrice(stepTypeId: string) {
  const client = useQueryClient();
  const invalidate = useInvalidatePricing();
  return useApiMutation<string, void>(
    async (priceId) => {
      // erp-api's DELETE takes no Idempotency-Key: a repeat finds the price gone.
      const { error, response } = await api.DELETE("/pricing/step-prices/{id}", { params: { path: { id: priceId } } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: pricingKeys.prices(stepTypeId) }), invalidate()]) },
  );
}

/** The workspace's margin, overhead per piece and how long quotes hold. Needs `pricing.read`. */
export function usePricingProfile() {
  return useQuery({
    queryKey: pricingKeys.profile,
    queryFn: async (): Promise<PricingProfile> => {
      const { data, error, response } = await api.GET("/pricing/profile");
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/** Sets the profile as a whole. Rejects with the problem: 400 with an error for each field. */
export function useSavePricingProfile() {
  const invalidate = useInvalidatePricing();
  return useApiMutation<PricingProfile, PricingProfile>(
    async (body, key) => {
      const { data, error, response } = await api.PUT("/pricing/profile", { params: { header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: invalidate },
  );
}

const MATERIAL_PAGE = 200;

/** Every material, all pages at 200 a page, in the order erp-api gives (newest first). Needs `catalog.read`. */
export function useMaterials(enabled = true) {
  return useQuery({
    queryKey: pricingKeys.materials,
    queryFn: async (): Promise<Material[]> => {
      const materials: Material[] = [];
      let cursor: string | undefined;
      do {
        const { data, error, response } = await api.GET("/catalog/materials", {
          params: { query: { limit: MATERIAL_PAGE, ...(cursor ? { cursor } : {}) } },
        });
        if (!data) throw problemFrom(error, response);
        materials.push(...data.data);
        cursor = data.next_cursor ?? undefined;
      } while (cursor);
      return materials;
    },
    enabled,
  });
}

/** Every unit the workspace can use: the seeded ones and its own. Needs `catalog.read`. */
export function useUnits(enabled = true) {
  return useQuery({
    queryKey: pricingKeys.units,
    queryFn: async (): Promise<Unit[]> => {
      const { data, error, response } = await api.GET("/catalog/units");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
  });
}
