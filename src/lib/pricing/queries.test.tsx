import { act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { isApiProblem } from "@/lib/api/problem";
import type { StepPriceBody } from "@/lib/api/schema-types";

import { FAKE_API_URL, PRICING_EDITOR, PRICING_READER, STAFF } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { server } from "../../../test/msw";
import { renderHookAs } from "../../../test/render";

import {
  useMaterials,
  usePricingProfile,
  usePricingSteps,
  useRemoveStepPrice,
  useSavePricingProfile,
  useSaveStepPrice,
  useSetQuoteGroup,
  useStepPrices,
  useUnits,
} from "./queries";

const PRICE: StepPriceBody = { failure_percent: "2", blocks: [{ kind: "fixed", amount: "8" }] };

describe("pricing reads", () => {
  it("lists the steps in position order with what their prices cover", async () => {
    const { result } = renderHookAs(STAFF, () => usePricingSteps());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.map((step) => step.key)).toEqual(["print", "finish", "polishing", "final_qc", "packing"]);
    expect(result.current.data!.find((step) => step.key === "finish")).toMatchObject({ priced: true, has_default_price: false, material_price_count: 1 });
  });

  it("reads a step's prices, the default first", async () => {
    const { result } = renderHookAs(STAFF, () => {
      const steps = usePricingSteps();
      const print = steps.data?.find((step) => step.key === "print");
      return { print, prices: useStepPrices(print?.id ?? "") };
    });
    await waitFor(() => expect(result.current.prices.data).toBeDefined());
    expect(result.current.prices.data![0]).toMatchObject({ step_type_id: result.current.print!.id, material_id: null });
  });

  it("joins every page of materials, following next_cursor at 200 a page", async () => {
    const page = fakeState().catalogItems.materials(new URLSearchParams());
    if (!page.ok) throw new Error("no materials");
    const requests: URL[] = [];
    // Two pages whatever is asked.
    server.use(
      http.get(`${FAKE_API_URL}/catalog/materials`, ({ request }) => {
        const url = new URL(request.url);
        requests.push(url);
        return url.searchParams.get("cursor")
          ? HttpResponse.json({ data: page.body.data.slice(2), next_cursor: null })
          : HttpResponse.json({ data: page.body.data.slice(0, 2), next_cursor: "2" });
      }),
    );
    const { result } = renderHookAs(STAFF, () => useMaterials());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.map((material) => material.id)).toEqual(page.body.data.map((material) => material.id));
    expect(requests.map((url) => [url.searchParams.get("limit"), url.searchParams.get("cursor")])).toEqual([
      ["200", null],
      ["200", "2"],
    ]);
  });

  it("reads the units", async () => {
    const { result } = renderHookAs(STAFF, () => useUnits());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.find((unit) => unit.key === "cm2")).toMatchObject({ name: "Square centimetre", dimension: "area" });
  });

  it("reads the profile with erp-api's defaults before it is first set", async () => {
    const { result } = renderHookAs(STAFF, () => usePricingProfile());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ margin_percent: "0", overhead_per_piece: "0", quote_valid_hours: 4 });
  });
});

describe("pricing writes", () => {
  it("rejects unpricing a step that has a price with a 409", async () => {
    const { result } = renderHookAs(PRICING_EDITOR, () => ({ steps: usePricingSteps(), set: useSetQuoteGroup() }));
    await waitFor(() => expect(result.current.steps.isSuccess).toBe(true));
    const finish = result.current.steps.data!.find((step) => step.key === "finish")!;
    await act(async () => {
      await result.current.set.mutateAsync({ id: finish.id, group: null }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.set.isError).toBe(true));
    expect(isApiProblem(result.current.set.error) && result.current.set.error.status).toBe(409);
  });

  it("starts pricing a step and both lists read again with it priced", async () => {
    const { result } = renderHookAs(PRICING_EDITOR, () => ({ steps: usePricingSteps(), set: useSetQuoteGroup() }));
    await waitFor(() => expect(result.current.steps.isSuccess).toBe(true));
    const packing = result.current.steps.data!.find((step) => step.key === "packing")!;
    expect(packing.priced).toBe(false);
    await act(async () => {
      await result.current.set.mutateAsync({ id: packing.id, group: "making" });
    });
    await waitFor(() => expect(result.current.steps.data!.find((step) => step.key === "packing")).toMatchObject({ priced: true, summary_group: "making" }));
  });

  it("saves a price with one Idempotency-Key, and the steps then show the new counts", async () => {
    const requests: Request[] = [];
    server.events.on("request:start", ({ request }) => requests.push(request.clone()));
    try {
      const { result } = renderHookAs(PRICING_EDITOR, () => {
        const steps = usePricingSteps();
        const polishing = steps.data?.find((step) => step.key === "polishing");
        return { steps, polishing, save: useSaveStepPrice(polishing?.id ?? "") };
      });
      await waitFor(() => expect(result.current.polishing).toBeDefined());
      expect(result.current.polishing).toMatchObject({ has_default_price: true, material_price_count: 0 });
      const polishing = result.current.polishing!;

      const materials = fakeState().catalogItems.materials(new URLSearchParams());
      if (!materials.ok) throw new Error("no materials");
      const silver = materials.body.data.find((material) => material.name === "Silver 925")!;
      await act(async () => {
        await result.current.save.mutateAsync({ ...PRICE, material_id: silver.id });
      });

      const puts = requests.filter((r) => r.method === "PUT" && new URL(r.url).pathname === `/pricing/step-types/${polishing.id}/prices`);
      expect(puts).toHaveLength(1);
      const saved = puts[0]!;
      expect(saved.headers.get("idempotency-key")).toBeTruthy();
      expect(await saved.json()).toEqual({ ...PRICE, material_id: silver.id });
      await waitFor(() => expect(result.current.steps.data!.find((step) => step.key === "polishing")).toMatchObject({ has_default_price: true, material_price_count: 1 }));
    } finally {
      server.events.removeAllListeners();
    }
  });

  it("rejects a refused price with the problem's code and errors", async () => {
    const { result } = renderHookAs(PRICING_EDITOR, () => {
      const steps = usePricingSteps();
      return { steps, save: useSaveStepPrice(steps.data?.find((step) => step.key === "packing")?.id ?? "") };
    });
    await waitFor(() => expect(result.current.steps.isSuccess).toBe(true));
    await act(async () => {
      await result.current.save.mutateAsync(PRICE).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.save.isError).toBe(true));
    const error = result.current.save.error;
    expect(isApiProblem(error) && [error.status, error.code]).toEqual([400, "step_not_priced"]);
  });

  it("removes a price and the counts follow", async () => {
    const { result } = renderHookAs(PRICING_EDITOR, () => {
      const steps = usePricingSteps();
      const finish = steps.data?.find((step) => step.key === "finish");
      return { steps, finish, prices: useStepPrices(finish?.id ?? ""), remove: useRemoveStepPrice(finish?.id ?? "") };
    });
    await waitFor(() => expect(result.current.prices.data).toHaveLength(1));
    const price = result.current.prices.data![0]!;
    await act(async () => {
      await result.current.remove.mutateAsync(price.id);
    });
    await waitFor(() => expect(result.current.prices.data).toHaveLength(0));
    await waitFor(() => expect(result.current.steps.data!.find((step) => step.key === "finish")).toMatchObject({ material_price_count: 0 }));
  });

  it("saves the profile as a whole", async () => {
    const { result } = renderHookAs(PRICING_EDITOR, () => ({ profile: usePricingProfile(), save: useSavePricingProfile() }));
    await waitFor(() => expect(result.current.profile.isSuccess).toBe(true));
    await act(async () => {
      await result.current.save.mutateAsync({ margin_percent: "12.5", overhead_per_piece: "1.5", quote_valid_hours: 48 });
    });
    await waitFor(() => expect(result.current.profile.data).toEqual({ margin_percent: "12.5", overhead_per_piece: "1.5", quote_valid_hours: 48 }));
  });

  it("lets a reader read and refuses their write with a 403", async () => {
    const { result } = renderHookAs(PRICING_READER, () => ({ steps: usePricingSteps(), save: useSavePricingProfile() }));
    await waitFor(() => expect(result.current.steps.isSuccess).toBe(true));
    await act(async () => {
      await result.current.save.mutateAsync({ margin_percent: "5", overhead_per_piece: "0", quote_valid_hours: 4 }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.save.isError).toBe(true));
    expect(isApiProblem(result.current.save.error) && result.current.save.error.status).toBe(403);
  });
});
