import { act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isApiProblem } from "@/lib/api/problem";
import { newOrderKeys } from "@/lib/new-order/queries";
import { pricingKeys } from "@/lib/pricing/queries";
import { workflowKeys } from "@/lib/workflows/queries";

import {
  CAST_CATEGORY_ID,
  CAST_RING_ID,
  FINISH_GROUP_ID,
  GIFT_SET_ID,
  GOLD_ID,
  GOLD_NEEDS_POLISHED_RULE_ID,
  LUNA_LOGO_ID,
  METAL_MATERIAL_GROUP_ID,
  NAMEPLATE_ID,
  OLD_BADGE_ID,
  PRINTED_CATEGORY_ID,
  RAW_ID,
  SATIN_ID,
  SILVER_ID,
} from "../../../test/fake-erp-api/catalog-items";
import { WORKFLOW } from "../../../test/fake-erp-api/production";
import { FAKE_API_URL, STAFF, WORKFLOW_EDITOR } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { server } from "../../../test/msw";
import { renderHookAs, testQueryClient } from "../../../test/render";

import { inUseOf } from "./conflicts";
import {
  catalogKeys,
  useClearProductWorkflow,
  useCreateProduct,
  useCreateRule,
  useDeleteRule,
  useFeedMetals,
  useMaterialsList,
  useMetalHistory,
  useOptionGroups,
  useProduct,
  useProductsList,
  useProductWorkflow,
  useSetCategoryWorkflow,
  useSetDesignFile,
  useSetParts,
  useSetProductOptions,
  useSetProductWorkflow,
  useUnitsList,
  useUpdateCategory,
  useUpdateGroup,
  useUpdateMaterial,
  useUpdateProduct,
  useUpdateValue,
  type MaterialsView,
  type ProductsView,
} from "./queries";

afterEach(() => {
  server.events.removeAllListeners();
  vi.useRealTimers();
});

/** Records every request made while a test runs. */
function recordRequests(): Request[] {
  const requests: Request[] = [];
  server.events.on("request:start", ({ request }) => requests.push(request.clone()));
  return requests;
}

function materialNamed(name: string) {
  const page = fakeState().catalogItems.materials(new URLSearchParams());
  if (!page.ok) throw new Error("no materials");
  return page.body.data.find((material) => material.name === name)!;
}

describe("the materials list", () => {
  it("asks by name, with the search, and gets the match", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useMaterialsList({ q: "sil", retired: false }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.items.map((material) => material.name)).toEqual(["Silver 925"]);
    const asked = requests.filter((request) => new URL(request.url).pathname === "/catalog/materials");
    expect(asked).toHaveLength(1);
    const params = new URL(asked[0]!.url).searchParams;
    expect([params.get("sort"), params.get("q"), params.get("include_retired")]).toEqual(["name", "sil", null]);
  });

  it("leaves out a blank search and asks for retired ones when shown", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useMaterialsList({ q: "  ", retired: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.items.map((material) => material.name)).toContain("Brass (old supplier)");
    const params = new URL(requests.find((request) => new URL(request.url).pathname === "/catalog/materials")!.url).searchParams;
    expect([params.get("q"), params.get("include_retired")]).toEqual([null, "true"]);
  });

  it("starts again from the first page, with no cursor, when the search changes", async () => {
    const requests = recordRequests();
    // Two pages for any search, so the first view really holds a cursor to leave behind.
    server.use(
      http.get(`${FAKE_API_URL}/catalog/materials`, ({ request }) => {
        const url = new URL(request.url);
        return url.searchParams.get("cursor")
          ? HttpResponse.json({ data: [], next_cursor: null })
          : HttpResponse.json({ data: [materialNamed("Silver 925")], next_cursor: "name:1" });
      }),
    );
    let view: MaterialsView = { q: "sil", retired: false };
    const { result, rerender } = renderHookAs(STAFF, () => useMaterialsList(view));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    view = { q: "gol", retired: false };
    rerender();
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));

    const asked = requests.filter((request) => new URL(request.url).pathname === "/catalog/materials").map((request) => new URL(request.url).searchParams);
    expect(asked.map((params) => [params.get("q"), params.get("cursor")])).toEqual([
      ["sil", null],
      ["sil", "name:1"],
      ["gol", null],
    ]);
  });
});

describe("changing a material", () => {
  it("sends the change with an Idempotency-Key", async () => {
    const requests = recordRequests();
    const silver = materialNamed("Silver 925");
    const { result } = renderHookAs(STAFF, () => useUpdateMaterial());
    await act(async () => {
      await result.current.mutateAsync({ id: silver.id, body: { name: "Silver 925 sterling" } });
    });
    const patches = requests.filter((request) => request.method === "PATCH" && new URL(request.url).pathname === `/catalog/materials/${silver.id}`);
    expect(patches).toHaveLength(1);
    expect(patches[0]!.headers.get("idempotency-key")).toBeTruthy();
    expect(await patches[0]!.json()).toEqual({ name: "Silver 925 sterling" });
  });

  it("rejects with the problem as it is when the material is still in use", async () => {
    const silver = materialNamed("Silver 925");
    const { result } = renderHookAs(STAFF, () => useUpdateMaterial());
    await act(async () => {
      await result.current.mutateAsync({ id: silver.id, body: { active: false } }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(isApiProblem(error) && [error.status, error.code]).toEqual([409, "in_use"]);
    expect(inUseOf(error)).toMatchObject({ option_values: [expect.objectContaining({ name: "Silver 925" })] });
  });

  it("writes the answer into the material's cache and marks the Catalog and Pricing stale", async () => {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const silver = materialNamed("Silver 925");
    const { result } = renderHookAs(STAFF, () => useUpdateMaterial(), client);
    await act(async () => {
      await result.current.mutateAsync({ id: silver.id, body: { name: "Silver 925 sterling" } });
    });
    expect(client.getQueryData<{ name: string }>(catalogKeys.material(silver.id))?.name).toBe("Silver 925 sterling");
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(catalogKeys.all);
    expect(keys).toContainEqual(pricingKeys.all);
  });
});

describe("the feed's metals", () => {
  it("lists them with their latest price", async () => {
    const { result } = renderHookAs(STAFF, () => useFeedMetals());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.find((metal) => metal.metal === "silver")).toMatchObject({ currency: expect.any(String) });
  });

  it("asks for the 30 days ending today, in UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-08T23:30:00Z"));
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useMetalHistory("silver"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const asked = requests.find((request) => new URL(request.url).pathname === "/catalog/feed-metals/silver/history")!;
    const params = new URL(asked.url).searchParams;
    expect([params.get("from"), params.get("to")]).toEqual(["2026-11-09", "2026-12-08"]);
    expect(result.current.data!.points.length).toBeGreaterThan(0);
  });

  it("asks for nothing while no metal is picked", () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useMetalHistory(null));
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests.filter((request) => new URL(request.url).pathname.includes("/feed-metals/"))).toHaveLength(0);
  });
});

describe("the units list", () => {
  it("leaves out retired units unless asked", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useUnitsList(false));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const asked = requests.find((request) => new URL(request.url).pathname === "/catalog/units")!;
    expect(new URL(asked.url).searchParams.get("include_retired")).toBeNull();
    expect(result.current.data!.find((unit) => unit.name === "Pennyweight")).toBeDefined();
  });
});

describe("the option groups", () => {
  const valueIds = (groups: { values: { id: string }[] }[] | undefined) => (groups ?? []).flatMap((group) => group.values.map((value) => value.id));

  it("leaves out retired values unless asked, and sends no include_retired", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useOptionGroups(false));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(valueIds(result.current.data)).not.toContain(SATIN_ID);
    const asked = requests.find((request) => new URL(request.url).pathname === "/catalog/option-groups")!;
    expect(new URL(asked.url).searchParams.get("include_retired")).toBeNull();
  });

  it("keeps them when asked for retired ones", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useOptionGroups(true));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(valueIds(result.current.data)).toContain(SATIN_ID);
    const asked = requests.find((request) => new URL(request.url).pathname === "/catalog/option-groups")!;
    expect(new URL(asked.url).searchParams.get("include_retired")).toBe("true");
  });
});

describe("the option rules", () => {
  it("sends a new rule with an Idempotency-Key", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useCreateRule());
    await act(async () => {
      await result.current.mutateAsync({ kind: "excludes", value_id: GOLD_ID, target_value_ids: [RAW_ID] });
    });
    const posts = requests.filter((request) => request.method === "POST" && new URL(request.url).pathname === "/catalog/option-rules");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.headers.get("idempotency-key")).toBeTruthy();
    expect(await posts[0]!.json()).toEqual({ kind: "excludes", value_id: GOLD_ID, target_value_ids: [RAW_ID] });
  });

  it("marks the rules stale when one is deleted", async () => {
    const client = testQueryClient();
    client.setQueryData(catalogKeys.rules(), []);
    expect(client.getQueryState(catalogKeys.rules())?.isInvalidated).toBe(false);
    const { result } = renderHookAs(STAFF, () => useDeleteRule(), client);
    await act(async () => {
      await result.current.mutateAsync(GOLD_NEEDS_POLISHED_RULE_ID);
    });
    expect(client.getQueryState(catalogKeys.rules())?.isInvalidated).toBe(true);
  });
});

describe("renaming what workflows name", () => {
  /** The queries marked stale while `change` runs. */
  async function invalidatedBy<T>(hook: () => T, change: (hook: T) => Promise<unknown>) {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHookAs(STAFF, hook, client);
    await act(async () => {
      await change(result.current);
    });
    return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  }

  it("marks the workflows stale when a value is renamed", async () => {
    const keys = await invalidatedBy(
      () => useUpdateValue(),
      (update) => update.mutateAsync({ id: GOLD_ID, body: { name: "Gold 22k" } }),
    );
    expect(keys).toContainEqual(workflowKeys.all);
    expect(keys).toContainEqual(catalogKeys.all);
  });

  it("marks the workflows stale when a group is renamed", async () => {
    const keys = await invalidatedBy(
      () => useUpdateGroup(),
      (update) => update.mutateAsync({ id: FINISH_GROUP_ID, body: { name: "Surface" } }),
    );
    expect(keys).toContainEqual(workflowKeys.all);
    expect(keys).toContainEqual(catalogKeys.all);
  });

  it("marks the workflows stale when a category is renamed", async () => {
    const keys = await invalidatedBy(
      () => useUpdateCategory(),
      (update) => update.mutateAsync({ id: CAST_CATEGORY_ID, body: { name: "Cast parts" } }),
    );
    expect(keys).toContainEqual(workflowKeys.all);
    expect(keys).toContainEqual(catalogKeys.all);
  });
});

describe("a category's workflow", () => {
  it("rejects with the 403 problem as it is, naming the steps, when the person may not change prices", async () => {
    const { result } = renderHookAs(WORKFLOW_EDITOR, () => useSetCategoryWorkflow());
    await act(async () => {
      await result.current.mutateAsync({ id: CAST_CATEGORY_ID, workflowId: WORKFLOW.id }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(isApiProblem(error) && [error.status, error.code]).toEqual([403, "pricing_permission_required"]);
    expect(error).toMatchObject({ steps: ["finish", "print"] });
  });

  it("marks the Catalog, Pricing and the workflows stale when it succeeds", async () => {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHookAs(STAFF, () => useSetCategoryWorkflow(), client);
    await act(async () => {
      await result.current.mutateAsync({ id: CAST_CATEGORY_ID, workflowId: WORKFLOW.id });
    });
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(workflowKeys.all);
    expect(keys).toContainEqual(catalogKeys.all);
    expect(keys).toContainEqual(pricingKeys.all);
  });
});

const NO_FILTERS: ProductsView = { q: "", categoryId: "", kind: "", scope: "", published: "", retired: false };

/** The `/catalog/products` requests among `requests`, as their query strings. */
const productQueries = (requests: Request[]) =>
  requests.filter((request) => request.method === "GET" && new URL(request.url).pathname === "/catalog/products").map((request) => new URL(request.url).searchParams);

/** The one request of `method` to `path` among `requests`. */
async function sentTo(requests: Request[], method: string, path: string) {
  const found = requests.filter((request) => request.method === method && new URL(request.url).pathname === path);
  expect(found).toHaveLength(1);
  return { key: found[0]!.headers.get("idempotency-key"), body: (await found[0]!.json()) as unknown };
}

describe("the products list", () => {
  it("asks by name with no filter at all when none is set", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useProductsList({ ...NO_FILTERS, q: "   " }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const asked = productQueries(requests);
    expect(asked).toHaveLength(1);
    expect(Object.fromEntries(asked[0]!)).toEqual({ sort: "name", limit: "50" });
    expect(result.current.items.map((product) => product.id)).toContain(CAST_RING_ID);
    expect(result.current.items.map((product) => product.id)).not.toContain(OLD_BADGE_ID);
  });

  it("sends only the filters that are set, the search trimmed", async () => {
    const requests = recordRequests();
    const view: ProductsView = { q: " ring ", categoryId: CAST_CATEGORY_ID, kind: "custom", scope: "shared", published: "false", retired: true };
    const { result } = renderHookAs(STAFF, () => useProductsList(view));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(Object.fromEntries(productQueries(requests)[0]!)).toEqual({
      sort: "name",
      limit: "50",
      q: "ring",
      category_id: CAST_CATEGORY_ID,
      kind: "custom",
      scope: "shared",
      published: "false",
      include_retired: "true",
    });
  });

  it("starts again from the first page, with no cursor, when a filter changes", async () => {
    const requests = recordRequests();
    // A next page for every first page, so the first view really holds a cursor to leave behind.
    server.use(
      http.get(`${FAKE_API_URL}/catalog/products`, ({ request }) =>
        HttpResponse.json({ data: [], next_cursor: new URL(request.url).searchParams.get("cursor") ? null : "name:1" }),
      ),
    );
    let view: ProductsView = { ...NO_FILTERS, kind: "custom" };
    const { result, rerender } = renderHookAs(STAFF, () => useProductsList(view));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    view = { ...NO_FILTERS, kind: "assembly" };
    rerender();
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false));

    expect(productQueries(requests).map((params) => [params.get("kind"), params.get("cursor")])).toEqual([
      ["custom", null],
      ["custom", "name:1"],
      ["assembly", null],
    ]);
  });
});

describe("one product", () => {
  it("reads it by id", async () => {
    const { result } = renderHookAs(STAFF, () => useProduct(NAMEPLATE_ID));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toMatchObject({ id: NAMEPLATE_ID, name: "Nameplate" });
  });
});

describe("changing a product", () => {
  it("sends a new product with an Idempotency-Key and writes it into the cache", async () => {
    const client = testQueryClient();
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useCreateProduct(), client);
    const body = { category_id: PRINTED_CATEGORY_ID, name: "Key tag", kind: "ready_made" as const, sizing: { mode: "none" as const } };
    let made: { id: string } | undefined;
    await act(async () => {
      made = await result.current.mutateAsync(body);
    });
    const sent = await sentTo(requests, "POST", "/catalog/products");
    expect(sent.key).toBeTruthy();
    expect(sent.body).toEqual(body);
    expect(client.getQueryData<{ name: string }>(catalogKeys.product(made!.id))?.name).toBe("Key tag");
  });

  it("sends only the change, and marks the Catalog, Pricing and the new order page's products stale", async () => {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useUpdateProduct(), client);
    await act(async () => {
      await result.current.mutateAsync({ id: NAMEPLATE_ID, body: { name: "Nameplate XL" } });
    });
    const sent = await sentTo(requests, "PATCH", `/catalog/products/${NAMEPLATE_ID}`);
    expect(sent.key).toBeTruthy();
    expect(sent.body).toEqual({ name: "Nameplate XL" });
    expect(client.getQueryData<{ name: string }>(catalogKeys.product(NAMEPLATE_ID))?.name).toBe("Nameplate XL");
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(catalogKeys.all);
    expect(keys).toContainEqual(pricingKeys.all);
    expect(keys).toContainEqual([...newOrderKeys.all, "products"]);
  });

  it("rejects with the problem as it is when an assembly still uses the product", async () => {
    const { result } = renderHookAs(STAFF, () => useUpdateProduct());
    await act(async () => {
      await result.current.mutateAsync({ id: NAMEPLATE_ID, body: { active: false } }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(isApiProblem(error) && [error.status, error.code]).toEqual([409, "in_use"]);
  });

  it("sends the option groups with an Idempotency-Key", async () => {
    const client = testQueryClient();
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useSetProductOptions(), client);
    const body = { groups: [{ group_id: METAL_MATERIAL_GROUP_ID, required: true, value_ids: [SILVER_ID, GOLD_ID], default_value_id: SILVER_ID }] };
    await act(async () => {
      await result.current.mutateAsync({ id: CAST_RING_ID, body });
    });
    const sent = await sentTo(requests, "PUT", `/catalog/products/${CAST_RING_ID}/options`);
    expect(sent.key).toBeTruthy();
    expect(sent.body).toEqual(body);
    expect(client.getQueryData<{ options: unknown[] }>(catalogKeys.product(CAST_RING_ID))?.options).toHaveLength(1);
  });

  it("sends the parts with an Idempotency-Key", async () => {
    const client = testQueryClient();
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useSetParts(), client);
    const body = { parts: [{ product_id: NAMEPLATE_ID, quantity: 3, size: { named: "M" } }] };
    await act(async () => {
      await result.current.mutateAsync({ id: GIFT_SET_ID, body });
    });
    const sent = await sentTo(requests, "PUT", `/catalog/products/${GIFT_SET_ID}/parts`);
    expect(sent.key).toBeTruthy();
    expect(sent.body).toEqual(body);
    expect(client.getQueryData<{ parts: { quantity: number }[] }>(catalogKeys.product(GIFT_SET_ID))?.parts[0]?.quantity).toBe(3);
  });

  it("sends the design file version with an Idempotency-Key, and rejects with the refusal for a product that can't have one", async () => {
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useSetDesignFile());
    await act(async () => {
      await result.current.mutateAsync({ id: CAST_RING_ID, fileVersionId: GOLD_ID }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const sent = await sentTo(requests, "PUT", `/catalog/products/${CAST_RING_ID}/design-file`);
    expect(sent.key).toBeTruthy();
    expect(sent.body).toEqual({ file_version_id: GOLD_ID });
    expect(isApiProblem(result.current.error) && result.current.error.status).toBe(409);
  });
});

describe("a product's workflow", () => {
  it("asks for nothing while it is switched off, and reads it when on", async () => {
    const requests = recordRequests();
    const off = renderHookAs(STAFF, () => useProductWorkflow(CAST_RING_ID, false));
    expect(off.result.current.fetchStatus).toBe("idle");
    expect(requests.filter((request) => new URL(request.url).pathname.startsWith("/workflow/products"))).toHaveLength(0);

    const on = renderHookAs(STAFF, () => useProductWorkflow(CAST_RING_ID, true));
    await waitFor(() => expect(on.result.current.isSuccess).toBe(true));
    expect(on.result.current.data).toMatchObject({ product_id: CAST_RING_ID, own: false });
  });

  it("sends the workflow with an Idempotency-Key and marks the Catalog, Pricing and the workflows stale", async () => {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useSetProductWorkflow(), client);
    await act(async () => {
      await result.current.mutateAsync({ id: CAST_RING_ID, workflowId: WORKFLOW.id });
    });
    const sent = await sentTo(requests, "PUT", `/workflow/products/${CAST_RING_ID}/workflow`);
    expect(sent.key).toBeTruthy();
    expect(sent.body).toEqual({ workflow_id: WORKFLOW.id });
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(workflowKeys.all);
    expect(keys).toContainEqual(catalogKeys.all);
    expect(keys).toContainEqual(pricingKeys.all);
  });

  it("rejects with the 403 problem as it is, naming the steps, when the person may not change prices", async () => {
    const { result } = renderHookAs(WORKFLOW_EDITOR, () => useSetProductWorkflow());
    await act(async () => {
      await result.current.mutateAsync({ id: CAST_RING_ID, workflowId: WORKFLOW.id }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    const error = result.current.error;
    expect(isApiProblem(error) && [error.status, error.code]).toEqual([403, "pricing_permission_required"]);
    expect(error).toMatchObject({ steps: expect.any(Array) });
  });

  it("sends a product back to its category's workflow, with no Idempotency-Key", async () => {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const requests = recordRequests();
    const { result } = renderHookAs(STAFF, () => useClearProductWorkflow(), client);
    await act(async () => {
      await result.current.mutateAsync(LUNA_LOGO_ID);
    });
    const deletes = requests.filter((request) => request.method === "DELETE" && new URL(request.url).pathname === `/workflow/products/${LUNA_LOGO_ID}/workflow`);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.headers.get("idempotency-key")).toBeNull();
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toContainEqual(workflowKeys.all);
  });
});
