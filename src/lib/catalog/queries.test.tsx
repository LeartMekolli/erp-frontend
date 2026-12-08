import { act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isApiProblem } from "@/lib/api/problem";
import { pricingKeys } from "@/lib/pricing/queries";

import { FAKE_API_URL, STAFF } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { server } from "../../../test/msw";
import { renderHookAs, testQueryClient } from "../../../test/render";

import { inUseOf } from "./conflicts";
import { catalogKeys, useFeedMetals, useMaterialsList, useMetalHistory, useUnitsList, useUpdateMaterial, type MaterialsView } from "./queries";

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
