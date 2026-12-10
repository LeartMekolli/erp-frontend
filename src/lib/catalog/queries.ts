"use client";

import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type {
  Category,
  CreateCategoryBody,
  CreateGroupBody,
  CreateMaterialBody,
  CreateRuleBody,
  CreateUnitBody,
  CreateValueBody,
  FeedMetal,
  FeedMetalHistory,
  Material,
  OptionGroup,
  OptionRule,
  OptionValue,
  PriceOverrideBody,
  Unit,
  UpdateCategoryBody,
  UpdateGroupBody,
  UpdateMaterialBody,
  UpdateUnitBody,
  UpdateValueBody,
} from "@/lib/api/schema-types";
import { pricingKeys } from "@/lib/pricing/keys";
import { useApiMutation } from "@/lib/query/use-api-mutation";
import { useCursorList } from "@/lib/query/use-cursor-list";
import { workflowKeys } from "@/lib/workflows/queries";

const LIST_PAGE = 50;
const EVERY_PAGE = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the Materials list shows: the search text, and whether retired materials are in it. */
export interface MaterialsView {
  q: string;
  retired: boolean;
}

/**
 * The Catalog's cache keys. A list's key holds its view, so another search or filter is another list that starts
 * at its first page, and a cursor never crosses views.
 */
export const catalogKeys = {
  all: ["catalog"] as const,
  materials: (view: MaterialsView) => ["catalog", "materials", view] as const,
  everyMaterial: ["catalog", "every-material"] as const,
  material: (id: string) => ["catalog", "material", id] as const,
  feedMetals: () => ["catalog", "feed-metals"] as const,
  history: (metal: string, from: string, to: string) => ["catalog", "feed-metals", metal, from, to] as const,
  units: (includeRetired: boolean) => ["catalog", "units", includeRetired] as const,
  groups: (includeRetired: boolean) => ["catalog", "groups", includeRetired] as const,
  rules: () => ["catalog", "rules"] as const,
  categories: (includeRetired: boolean) => ["catalog", "categories", includeRetired] as const,
  products: (view: unknown) => ["catalog", "products", view] as const,
  product: (id: string) => ["catalog", "product", id] as const,
  productWorkflow: (id: string) => ["catalog", "product-workflow", id] as const,
};

/** A Catalog change shows on every Catalog screen, and on Pricing, which reads materials and units too. */
function refresh(client: QueryClient) {
  return Promise.all([client.invalidateQueries({ queryKey: catalogKeys.all }), client.invalidateQueries({ queryKey: pricingKeys.all })]);
}

/** `refresh`, and the workflows too: they name categories and option values ("runs on"), so a rename or a retirement shows there. */
function refreshWithWorkflows(client: QueryClient) {
  return Promise.all([refresh(client), client.invalidateQueries({ queryKey: workflowKeys.all })]);
}

/**
 * Materials by name, 50 at a time, as the view filters them. Another view starts again from its first page; the
 * rows already shown stay, with `isPlaceholderData`, until it comes. Needs `catalog.read`.
 */
export function useMaterialsList(view: MaterialsView) {
  const q = view.q.trim();
  const retired = view.retired;
  return useCursorList<Material>({
    queryKey: catalogKeys.materials({ q, retired }),
    fetchPage: async (cursor) => {
      const query = { sort: "name" as const, ...(q ? { q } : {}), ...(retired ? { include_retired: "true" as const } : {}), limit: LIST_PAGE, ...(cursor ? { cursor } : {}) };
      const { data, error, response } = await api.GET("/catalog/materials", { params: { query } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    keepPrevious: true,
  });
}

/** Every material that isn't retired, all pages at 200 a page, in the order erp-api gives (newest first). Needs `catalog.read`. */
export function useEveryMaterial(enabled = true) {
  return useQuery({
    queryKey: catalogKeys.everyMaterial,
    queryFn: async (): Promise<Material[]> => {
      const materials: Material[] = [];
      let cursor: string | undefined;
      do {
        const { data, error, response } = await api.GET("/catalog/materials", { params: { query: { limit: EVERY_PAGE, ...(cursor ? { cursor } : {}) } } });
        if (!data) throw problemFrom(error, response);
        materials.push(...data.data);
        cursor = data.next_cursor ?? undefined;
      } while (cursor);
      return materials;
    },
    enabled,
  });
}

/** One material, retired or not. Nothing is asked while `id` is null. */
export function useMaterial(id: string | null) {
  return useQuery({
    queryKey: catalogKeys.material(id ?? ""),
    enabled: id !== null,
    queryFn: async (): Promise<Material> => {
      const { data, error, response } = await api.GET("/catalog/materials/{id}", { params: { path: { id: id ?? "" } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/** Makes a material. Rejects with the problem: 409 `name_taken` or 400 with an error for each field. */
export function useCreateMaterial() {
  const client = useQueryClient();
  return useApiMutation<CreateMaterialBody, Material>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/catalog/materials", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (material) => client.setQueryData(catalogKeys.material(material.id), material),
      onSettled: () => refresh(client),
    },
  );
}

/** Changes a material; only what's sent changes. Retiring one that's in use rejects with the 409 `in_use` problem. */
export function useUpdateMaterial() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: UpdateMaterialBody }, Material>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PATCH("/catalog/materials/{id}", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (material) => client.setQueryData(catalogKeys.material(material.id), material),
      onSettled: () => refresh(client),
    },
  );
}

/** Sets a material's price by hand. Needs `material.price.override`. */
export function useSetOverride() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: PriceOverrideBody }, Material>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PUT("/catalog/materials/{id}/price-override", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (material) => client.setQueryData(catalogKeys.material(material.id), material),
      onSettled: () => refresh(client),
    },
  );
}

/** Takes a material's hand-set price away, so its source sets the price again. Needs `material.price.override`. */
export function useRemoveOverride() {
  const client = useQueryClient();
  return useApiMutation<string, void>(
    async (id) => {
      // erp-api's DELETE takes no Idempotency-Key: a repeat finds the price already gone.
      const { error, response } = await api.DELETE("/catalog/materials/{id}/price-override", { params: { path: { id } } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => refresh(client) },
  );
}

/** The metals the price feed follows, with each one's latest price per gram. A metal with no price has `null`s. */
export function useFeedMetals() {
  return useQuery({
    queryKey: catalogKeys.feedMetals(),
    queryFn: async (): Promise<FeedMetal[]> => {
      const { data, error, response } = await api.GET("/catalog/feed-metals");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
  });
}

/** A UTC day as erp-api writes it: `2026-12-08`. */
function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * A metal's price on each of the last `days` days, ending today (UTC). The range is fixed when the screen opens,
 * so the answer stays one cached list while it's open. Nothing is asked while `metal` is null.
 */
export function useMetalHistory(metal: string | null, days = 30) {
  const [today] = useState(() => Date.now());
  const from = utcDay(today - (days - 1) * DAY_MS);
  const to = utcDay(today);
  return useQuery({
    queryKey: catalogKeys.history(metal ?? "", from, to),
    enabled: metal !== null,
    queryFn: async (): Promise<FeedMetalHistory> => {
      const { data, error, response } = await api.GET("/catalog/feed-metals/{metal}/history", {
        params: { path: { metal: metal ?? "" }, query: { from, to } },
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/**
 * The seeded units and the workspace's own, with the retired ones only when asked for. Needs `catalog.read`. Turning Show
 * retired on or off keeps the last list on screen until the other one comes, rather than going back to loading.
 */
export function useUnitsList(includeRetired: boolean, enabled = true) {
  return useQuery({
    queryKey: catalogKeys.units(includeRetired),
    queryFn: async (): Promise<Unit[]> => {
      const query = includeRetired ? { include_retired: "true" as const } : {};
      const { data, error, response } = await api.GET("/catalog/units", { params: { query } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Makes a unit of the workspace's own. Rejects with the problem: 409 `name_taken`. */
export function useCreateUnit() {
  const client = useQueryClient();
  return useApiMutation<CreateUnitBody, Unit>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/catalog/units", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refresh(client) },
  );
}

/** Changes a unit by its key. Rejects with the problem: 409 `unit_seeded`, `unit_in_use` or `in_use`. */
export function useUpdateUnit() {
  const client = useQueryClient();
  return useApiMutation<{ key: string; body: UpdateUnitBody }, Unit>(
    async ({ key: unitKey, body }, key) => {
      const { data, error, response } = await api.PATCH("/catalog/units/{key}", { params: { path: { key: unitKey }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refresh(client) },
  );
}

/**
 * The option groups with their values, rules count and what uses each, retired ones only when asked for. Not paginated.
 * Needs `catalog.read`. Turning Show retired on or off keeps the last list on screen until the other one comes.
 */
export function useOptionGroups(includeRetired: boolean) {
  return useQuery({
    queryKey: catalogKeys.groups(includeRetired),
    queryFn: async (): Promise<OptionGroup[]> => {
      const query = includeRetired ? { include_retired: "true" as const } : {};
      const { data, error, response } = await api.GET("/catalog/option-groups", { params: { query } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    placeholderData: keepPreviousData,
  });
}

/** Makes an option group. Needs `catalog.write`. Rejects with the problem: 409 `name_taken` (with the `option_group`) or `key_taken`. */
export function useCreateGroup() {
  const client = useQueryClient();
  return useApiMutation<CreateGroupBody, OptionGroup>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/catalog/option-groups", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refresh(client) },
  );
}

/**
 * Renames, retires or restores an option group; only what's sent changes. Needs `catalog.write`. Rejects with the problem:
 * 409 `name_taken`, `in_use` (an active product offers it, or a rule needs one of its values) or `rule_targets_retired`
 * (restoring brings back a value whose `requires` rule has no live target).
 */
export function useUpdateGroup() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: UpdateGroupBody }, OptionGroup>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PATCH("/catalog/option-groups/{id}", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refreshWithWorkflows(client) },
  );
}

/**
 * Adds a value to an option group, optionally selecting a material. Needs `catalog.write`. Rejects with the problem: 409
 * `key_taken`, `name_taken` (with the `option_value`) or `material_retired`, 404 for an unknown group.
 */
export function useCreateValue() {
  const client = useQueryClient();
  return useApiMutation<{ groupId: string; body: CreateValueBody }, OptionValue>(
    async ({ groupId, body }, key) => {
      const { data, error, response } = await api.POST("/catalog/option-groups/{id}/values", {
        params: { path: { id: groupId }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refresh(client) },
  );
}

/**
 * Renames, retires or restores an option value, or changes its material; only what's sent changes. Needs `catalog.write`.
 * Rejects with the problem: 409 `name_taken`, `in_use`, `rule_targets_retired` or `material_retired`.
 */
export function useUpdateValue() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: UpdateValueBody }, OptionValue>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PATCH("/catalog/option-values/{id}", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refreshWithWorkflows(client) },
  );
}

/** Every rule between option values: choosing the value excludes, or requires one of, its targets. Needs `catalog.read`. */
export function useOptionRules() {
  return useQuery({
    queryKey: catalogKeys.rules(),
    queryFn: async (): Promise<OptionRule[]> => {
      const { data, error, response } = await api.GET("/catalog/option-rules");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
  });
}

/**
 * Makes a rule. Needs `catalog.write`. Rejects with the problem: 409 `option_value_retired` (with its `path`),
 * `rule_exists` or `rule_conflict` (both with the existing `rule`), 404 for an unknown value.
 */
export function useCreateRule() {
  const client = useQueryClient();
  return useApiMutation<CreateRuleBody, OptionRule>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/catalog/option-rules", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refresh(client) },
  );
}

/** Deletes a rule. Needs `catalog.write`. Rejects with the problem: 404 when the rule is already gone. */
export function useDeleteRule() {
  const client = useQueryClient();
  return useApiMutation<string, void>(
    async (id) => {
      // erp-api's DELETE takes no Idempotency-Key: a repeat finds the rule already gone.
      const { error, response } = await api.DELETE("/catalog/option-rules/{id}", { params: { path: { id } } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => refresh(client) },
  );
}

/**
 * Every category with its required measures and workflow, retired ones only when asked for. Not paginated. Needs
 * `catalog.read`. Turning Show retired on or off keeps the last list on screen until the other one comes.
 */
export function useCategories(includeRetired: boolean) {
  return useQuery({
    queryKey: catalogKeys.categories(includeRetired),
    queryFn: async (): Promise<Category[]> => {
      const query = includeRetired ? { include_retired: "true" as const } : {};
      const { data, error, response } = await api.GET("/catalog/categories", { params: { query } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    placeholderData: keepPreviousData,
  });
}

/** Makes a category. Needs `catalog.write`. Rejects with the problem: 409 `key_taken` or `name_taken` (with the `category`). */
export function useCreateCategory() {
  const client = useQueryClient();
  return useApiMutation<CreateCategoryBody, Category>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/catalog/categories", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refresh(client) },
  );
}

/**
 * Renames a category, replaces its required measures, or retires or restores it. Needs `catalog.write`. Rejects with the
 * problem: 409 `name_taken`, `in_use` (an active product is in it) or `measure_missing` (with the `products` whose design
 * file lacks an added measure).
 */
export function useUpdateCategory() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: UpdateCategoryBody }, Category>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PATCH("/catalog/categories/{id}", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refreshWithWorkflows(client) },
  );
}

/**
 * Sets the workflow a category's products go through. Needs `workflow.write`, and `pricing.write` too when the new
 * workflow's priced steps differ from the current one's: otherwise it rejects with the 403 `pricing_permission_required`
 * problem, naming the `steps`. Workflows list their categories, so those are marked stale too.
 */
export function useSetCategoryWorkflow() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; workflowId: string }, { category_id: string; workflow_id: string }>(
    async ({ id, workflowId }, key) => {
      const { data, error, response } = await api.PUT("/workflow/categories/{id}/workflow", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body: { workflow_id: workflowId },
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refreshWithWorkflows(client) },
  );
}
