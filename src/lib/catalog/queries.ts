"use client";

import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type {
  Category,
  CheckBody,
  CheckResult,
  CreateCategoryBody,
  CreateGroupBody,
  CreateMaterialBody,
  CreateProductBody,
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
  PricePreview,
  PreviewBody,
  Product,
  ProductKind,
  ProductOptionsBody,
  ProductPartsBody,
  ProductWorkflow,
  Unit,
  UpdateCategoryBody,
  UpdateGroupBody,
  UpdateMaterialBody,
  UpdateProductBody,
  UpdateUnitBody,
  UpdateValueBody,
} from "@/lib/api/schema-types";
import { newOrderKeys } from "@/lib/new-order/queries";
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
  everyReadyMade: ["catalog", "every-ready-made"] as const,
  designFile: (fileId: string) => ["catalog", "design-file", fileId] as const,
  /** Try it's answers; `key` is `bodyKey` of the body that was sent, so each configuration of each product has its own. */
  tryIt: (kind: "check" | "preview", key: string) => ["catalog", "try", kind, key] as const,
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
 * What the Products list shows: the search text, the filters (empty means any) and whether retired products are in it.
 * `scope` is the shared catalog or a customer's own products.
 */
export interface ProductsView {
  q: string;
  categoryId: string;
  kind: ProductKind | "";
  scope: "" | "shared" | "private";
  published: "" | "true" | "false";
  retired: boolean;
}

/** `refresh`, and the products the new order page offers: a rename, a publish or a retirement changes that list. */
function refreshProducts(client: QueryClient) {
  return Promise.all([refresh(client), client.invalidateQueries({ queryKey: [...newOrderKeys.all, "products"] })]);
}

/**
 * Products by name, 50 at a time, as the view filters them: only the filters that are set are sent. Another view starts
 * again from its first page, with no cursor; the rows already shown stay, with `isPlaceholderData`, until it comes.
 * Needs `catalog.read`.
 */
export function useProductsList(view: ProductsView) {
  const q = view.q.trim();
  const { categoryId, kind, scope, published, retired } = view;
  return useCursorList<Product>({
    queryKey: catalogKeys.products({ q, categoryId, kind, scope, published, retired }),
    fetchPage: async (cursor) => {
      const query = {
        sort: "name" as const,
        ...(q ? { q } : {}),
        ...(categoryId ? { category_id: categoryId } : {}),
        ...(kind ? { kind } : {}),
        ...(scope ? { scope } : {}),
        ...(published ? { published } : {}),
        ...(retired ? { include_retired: "true" as const } : {}),
        limit: LIST_PAGE,
        ...(cursor ? { cursor } : {}),
      };
      const { data, error, response } = await api.GET("/catalog/products", { params: { query } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    keepPrevious: true,
  });
}

/** One product, retired or not. Needs `catalog.read`. */
export function useProduct(id: string) {
  return useQuery({
    queryKey: catalogKeys.product(id),
    queryFn: async (): Promise<Product> => {
      const { data, error, response } = await api.GET("/catalog/products/{id}", { params: { path: { id } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/**
 * Makes a product. Needs `catalog.write`. Rejects with the problem: 409 `key_taken`, `name_taken` (with the `product`),
 * `category_retired` or `material_retired` (with the `path`), 404 for an unknown category, material or customer.
 */
export function useCreateProduct() {
  const client = useQueryClient();
  return useApiMutation<CreateProductBody, Product>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/catalog/products", { body, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (product) => client.setQueryData(catalogKeys.product(product.id), product),
      onSettled: () => refreshProducts(client),
    },
  );
}

/**
 * Changes a product (name, category, sizing, material, customer, published, retired); only what's sent changes. Needs
 * `catalog.write`. Rejects with the problem: 409 `name_taken`, `in_use` (an assembly still uses it, or a new sizing no longer offers the size an assembly makes it at), `file_measure_missing`, `file_other_customer`, and a 403 `pricing_permission_required` for a category move that changes the priced steps without `pricing.write`.
 */
export function useUpdateProduct() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: UpdateProductBody }, Product>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PATCH("/catalog/products/{id}", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (product) => client.setQueryData(catalogKeys.product(product.id), product),
      onSettled: () => refreshProducts(client),
    },
  );
}

/** Replaces the option groups a product offers. Needs `catalog.write`. Rejects with the problem: 400 with an error for each field, 409 `option_group_retired` or `option_value_retired`. */
export function useSetProductOptions() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: ProductOptionsBody }, Product>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PUT("/catalog/products/{id}/options", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (product) => client.setQueryData(catalogKeys.product(product.id), product),
      onSettled: () => refreshProducts(client),
    },
  );
}

/** Replaces an assembly's parts. Needs `catalog.write`. Rejects with the problem: 400 with an error for each field, 409 `product_retired`. */
export function useSetParts() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: ProductPartsBody }, Product>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PUT("/catalog/products/{id}/parts", { params: { path: { id }, header: idempotencyHeader(key) }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (product) => client.setQueryData(catalogKeys.product(product.id), product),
      onSettled: () => refreshProducts(client),
    },
  );
}

/**
 * Whether a configuration of a product works (`POST /catalog/products/{id}/check`): accepted with its scaled measures and
 * material, or refused with every reason. Needs `catalog.read`. A POST that stores nothing, so it has no `Idempotency-Key` and
 * changes no cache. `key` is `bodyKey(productId, body)`; nothing is asked while `body` is null, and the last answer stays on
 * screen (`isPlaceholderData`) until the next one comes.
 */
export function useCheck(productId: string, body: CheckBody | null, key: string) {
  return useQuery({
    queryKey: catalogKeys.tryIt("check", key),
    queryFn: async (): Promise<CheckResult> => {
      if (body === null) throw new Error("There is nothing to check yet.");
      const { data, error, response } = await api.POST("/catalog/products/{id}/check", { params: { path: { id: productId } }, body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    enabled: body !== null,
    placeholderData: keepPreviousData,
  });
}

/**
 * What a configuration would cost (`POST /pricing/quotes/preview`), or every reason it can't be priced. Needs `quote.create`;
 * the step by step breakdown comes only with `pricing.read`. Saves no quote. `enabled` is false without `quote.create`, or
 * while a model is awaited; nothing is asked while `body` is null either.
 */
export function usePreview(body: PreviewBody | null, key: string, enabled: boolean) {
  return useQuery({
    queryKey: catalogKeys.tryIt("preview", key),
    queryFn: async (): Promise<PricePreview> => {
      if (body === null) throw new Error("There is nothing to price yet.");
      const { data, error, response } = await api.POST("/pricing/quotes/preview", { body });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    enabled: enabled && body !== null,
    placeholderData: keepPreviousData,
  });
}

/** Pins a measured design file version on a ready-made product. Needs `catalog.write`. Rejects with the problem: 409 `product_not_ready_made`, `file_not_design`, `file_not_measured` (with `file_status`), `file_measure_missing` (with `measures` and `category`) or `file_other_customer`. */
export function useSetDesignFile() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; fileVersionId: string }, Product>(
    async ({ id, fileVersionId }, key) => {
      const { data, error, response } = await api.PUT("/catalog/products/{id}/design-file", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body: { file_version_id: fileVersionId },
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSuccess: (product) => client.setQueryData(catalogKeys.product(product.id), product),
      onSettled: () => refreshProducts(client),
    },
  );
}

/**
 * Every shared ready-made product that isn't retired, all pages at 200 a page, by name: what an assembly can be made of
 * (`products.service.ts` takes shared, ready-made, live products as parts). Needs `catalog.read`. Nothing is asked while `enabled` is false.
 */
export function useEveryReadyMade(enabled: boolean) {
  return useQuery({
    queryKey: catalogKeys.everyReadyMade,
    queryFn: async (): Promise<Product[]> => {
      const products: Product[] = [];
      let cursor: string | undefined;
      do {
        const { data, error, response } = await api.GET("/catalog/products", {
          params: { query: { kind: "ready_made", scope: "shared", sort: "name", limit: EVERY_PAGE, ...(cursor ? { cursor } : {}) } },
        });
        if (!data) throw problemFrom(error, response);
        products.push(...data.data);
        cursor = data.next_cursor ?? undefined;
      } while (cursor);
      return products;
    },
    enabled,
  });
}

/**
 * A design file with its versions, newest first, each with what was measured on it (`GET /files/{id}`). Needs `file.read`:
 * pass a null `fileId` without it, or when no file is pinned.
 */
export function useDesignFile(fileId: string | null) {
  return useQuery({
    queryKey: catalogKeys.designFile(fileId ?? ""),
    enabled: fileId !== null,
    queryFn: async () => {
      const { data, error, response } = await api.GET("/files/{id}", { params: { path: { id: fileId ?? "" } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/** The workflow a product goes through, its own or its category's. Needs `workflow.read`: pass `enabled` false without it. */
export function useProductWorkflow(id: string, enabled: boolean) {
  return useQuery({
    queryKey: catalogKeys.productWorkflow(id),
    enabled,
    queryFn: async (): Promise<ProductWorkflow> => {
      const { data, error, response } = await api.GET("/workflow/products/{id}/workflow", { params: { path: { id } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/**
 * Gives a product its own workflow in place of its category's. Needs `workflow.write`, and `pricing.write` too when the priced
 * steps differ: otherwise it rejects with the 403 `pricing_permission_required` problem, naming the `steps`.
 */
export function useSetProductWorkflow() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; workflowId: string }, ProductWorkflow>(
    async ({ id, workflowId }, key) => {
      const { data, error, response } = await api.PUT("/workflow/products/{id}/workflow", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body: { workflow_id: workflowId },
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => refreshWithWorkflows(client) },
  );
}

/** Sends a product back to its category's workflow. Same permissions and 403 as `useSetProductWorkflow`. */
export function useClearProductWorkflow() {
  const client = useQueryClient();
  return useApiMutation<string, void>(
    async (id) => {
      // erp-api's DELETE takes no Idempotency-Key: a repeat finds the product already on its category's workflow.
      const { error, response } = await api.DELETE("/workflow/products/{id}/workflow", { params: { path: { id } } });
      if (!response.ok) throw problemFrom(error, response);
    },
    { onSettled: () => refreshWithWorkflows(client) },
  );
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
 * `rule_exists` or `rule_conflict` (with the existing `rule` involved), 400 for a target in the value's own group, 404 for an unknown value.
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
