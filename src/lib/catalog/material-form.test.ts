import { describe, expect, it } from "vitest";

import type { Material } from "@/lib/api/schema-types";

import { UNITS } from "../../../test/fake-erp-api/catalog-items";
import { fakeState } from "../../../test/fake-erp-api/state";

import { createBody, draftProblems, materialDraftOf, updateBody, type MaterialDraft } from "./material-form";

function materialNamed(name: string): Material {
  const page = fakeState().catalogItems.materials(new URLSearchParams("include_retired=true"));
  if (!page.ok) throw new Error("no materials");
  return page.body.data.find((material) => material.name === name)!;
}

const feedDraft = (patch: Partial<MaterialDraft> = {}): MaterialDraft => ({
  ...materialDraftOf(null),
  name: "Silver 999",
  density: "10.49",
  source: "feed",
  feedMetal: "silver",
  fallbackPrice: "0.90",
  ...patch,
});

describe("materialDraftOf", () => {
  it("starts a new material priced per gram at a fixed price, with nothing typed", () => {
    expect(materialDraftOf(null)).toEqual({
      name: "",
      pricedUnit: "g",
      density: "",
      source: "manual",
      manualPrice: "",
      feedMetal: "",
      addonPercent: "",
      addonAmount: "",
      fallbackPrice: "",
    });
  });

  it("holds a saved material's values as text, a missing one as blank", () => {
    const draft = materialDraftOf(materialNamed("Silver 925"));
    expect(draft).toMatchObject({ name: "Silver 925", pricedUnit: "g", density: "10.36", source: "feed", feedMetal: "silver", addonPercent: "10", fallbackPrice: "0.90", manualPrice: "" });
    expect(materialDraftOf(materialNamed("PLA")).density).toBe("");
  });
});

describe("draftProblems", () => {
  it("asks for a metal and a fallback from a feed material", () => {
    expect(draftProblems(feedDraft({ feedMetal: "", fallbackPrice: "" }), UNITS)).toEqual({ feedMetal: "Pick a metal.", fallbackPrice: "Enter a fallback price." });
  });

  it("asks for a name and, for a fixed price, the price", () => {
    expect(draftProblems({ ...materialDraftOf(null), density: "1.2" }, UNITS)).toEqual({ name: "Enter a name.", manualPrice: "Enter a price." });
  });

  it("needs a density when the priced unit is a weight", () => {
    expect(draftProblems(feedDraft({ density: "" }), UNITS)).toEqual({ density: "Needed to price parts measured by volume" });
  });

  it("lets a blank density be when the unit isn't a weight, and for a saved material that never had one", () => {
    const resin = { ...materialDraftOf(null), name: "Resin", pricedUnit: "cm3", manualPrice: "0.15" };
    expect(draftProblems(resin, UNITS)).toEqual({});
    const pla = materialNamed("PLA");
    expect(draftProblems(materialDraftOf(pla), UNITS, pla)).toEqual({});
  });

  it("refuses a decimal erp-api would, in words, under its field", () => {
    const problems = draftProblems(feedDraft({ fallbackPrice: "0,9", addonPercent: "-100", addonAmount: "1.0000001", density: "0" }), UNITS);
    expect(problems.fallbackPrice).toBe("Use a number such as 0.85, with a point and at most 6 decimals.");
    expect(problems.addonPercent).toBe("Must be above -100%.");
    expect(problems.addonAmount).toBe("Use a number such as 0.85, with a point and at most 6 decimals.");
    expect(problems.density).toBe("Must be more than 0.");
  });

  it("says a metal's price needs a weight unit", () => {
    expect(draftProblems(feedDraft({ pricedUnit: "cm3" }), UNITS)).toEqual({ pricedUnit: "A metal's price is per weight, so pick a weight unit." });
  });

  it("leaves blank add-ons alone", () => {
    expect(draftProblems(feedDraft({ addonPercent: "", addonAmount: "" }), UNITS)).toEqual({});
  });
});

describe("createBody", () => {
  it("sends a feed material with its metal, add-ons and fallback, and no key", () => {
    expect(createBody(feedDraft({ addonPercent: "8" }))).toEqual({
      name: "Silver 999",
      priced_unit: "g",
      density_g_cm3: "10.49",
      price_source: "feed",
      feed_metal: "silver",
      addon_percent: "8",
      addon_amount: "0",
      fallback_price: "0.90",
    });
  });

  it("sends a fixed price and a blank density as null", () => {
    expect(createBody({ ...materialDraftOf(null), name: " Chain ", pricedUnit: "piece", manualPrice: "3.00" })).toEqual({
      name: "Chain",
      priced_unit: "piece",
      density_g_cm3: null,
      price_source: "manual",
      manual_price: "3.00",
    });
  });
});

describe("updateBody", () => {
  it("sends only the name when only the name changed", () => {
    const silver = materialNamed("Silver 925");
    expect(updateBody({ ...materialDraftOf(silver), name: "Silver 925 plus" }, silver)).toEqual({ name: "Silver 925 plus" });
  });

  it("sends nothing when nothing changed", () => {
    const silver = materialNamed("Silver 925");
    expect(updateBody(materialDraftOf(silver), silver)).toEqual({});
  });

  it("sends the feed's fields when a fixed price switches to a metal", () => {
    const brass = materialNamed("Brass");
    const draft: MaterialDraft = { ...materialDraftOf(brass), source: "feed", feedMetal: "gold", addonPercent: "5", fallbackPrice: "0.02" };
    expect(updateBody(draft, brass)).toEqual({ price_source: "feed", feed_metal: "gold", addon_percent: "5", addon_amount: "0", fallback_price: "0.02" });
  });

  it("sends the price when a metal switches to a fixed price", () => {
    const silver = materialNamed("Silver 925");
    expect(updateBody({ ...materialDraftOf(silver), source: "manual", manualPrice: "0.88" }, silver)).toEqual({ price_source: "manual", manual_price: "0.88" });
  });

  it("sends a cleared density as null and a changed add-on alone", () => {
    const silver = materialNamed("Silver 925");
    expect(updateBody({ ...materialDraftOf(silver), density: "", addonPercent: "12" }, silver)).toEqual({ density_g_cm3: null, addon_percent: "12" });
  });
});
