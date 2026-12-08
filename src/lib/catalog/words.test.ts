import { describe, expect, it } from "vitest";

import type { FeedMetal, Material, OptionRule, Product, Unit } from "@/lib/api/schema-types";

import { UNITS } from "../../../test/fake-erp-api/catalog-items";
import { fakeState } from "../../../test/fake-erp-api/state";

import { DIMENSION_LABEL, factorLine, inUseGroups, MODEL_TYPE, measureWords, priceFrom, priceText, ruleText, sizingText, statusWords, usageText } from "./words";

const NOW = new Date("2026-12-08T12:00:00.000Z");
const TWO_HOURS_AGO = new Date(NOW.getTime() - 2 * 3_600_000).toISOString();

const store = () => fakeState().catalogItems;

function materials(): Material[] {
  const page = store().materials(new URLSearchParams());
  if (!page.ok) throw new Error("no materials");
  return page.body.data;
}

function products(): Product[] {
  const page = store().products(new URLSearchParams("include_retired=true"));
  if (!page.ok) throw new Error("no products");
  return page.body.data;
}

const productNamed = (name: string) => products().find((product) => product.name === name)!;

function metals(): Map<string, FeedMetal> {
  const answer = store().feedMetals();
  if (!answer.ok) throw new Error("no metals");
  return new Map(answer.body.data.map((metal) => [metal.metal, metal]));
}

const units = new Map<string, Unit>(UNITS.map((unit) => [unit.key, unit]));
const gram = units.get("g")!;

/** Silver 925 following the silver feed with an 8% add-on, as of two hours ago. */
function feedMaterial(overrides: Partial<Material> = {}): Material {
  const silver = materials().find((material) => material.name === "Silver 925")!;
  return {
    ...silver,
    override: null,
    addon_percent: "8",
    addon_amount: "0",
    current_price: { unit_price: "0.91", currency: silver.currency, per_unit: "g", source: "feed", as_of: TWO_HOURS_AGO, stale: false },
    price_missing: null,
    ...overrides,
  };
}

describe("MODEL_TYPE", () => {
  it("names each kind in the Catalog's words, with its line", () => {
    expect(MODEL_TYPE.custom).toEqual({ label: "Customer's model", line: "The customer uploads their file with each order." });
    expect(MODEL_TYPE.ready_made).toEqual({ label: "Our model", line: "You upload one model; customers pick size and options." });
    expect(MODEL_TYPE.assembly).toEqual({ label: "Made of parts", line: "Built from products you already have." });
  });
});

describe("DIMENSION_LABEL", () => {
  it("labels every dimension", () => {
    expect(DIMENSION_LABEL).toEqual({ mass: "Weight", volume: "Volume", area: "Area", length: "Length", count: "Count" });
  });
});

describe("priceText", () => {
  it("shows the price as sent with its unit's symbol", () => {
    expect(priceText({ unit_price: "0.91", currency: "EUR", per_unit: "g" }, units)).toBe("0.91 EUR / g");
    expect(priceText({ unit_price: "0.0120", currency: "EUR", per_unit: "cm3" }, units)).toBe("0.0120 EUR / cm³");
  });

  it("says a removed unit instead of showing its key", () => {
    expect(priceText({ unit_price: "1", currency: "EUR", per_unit: "gone" }, units)).toBe("1 EUR / a removed unit");
  });
});

describe("priceFrom", () => {
  it("says the metal, its add-on and how fresh the price is", () => {
    expect(priceFrom(feedMaterial(), metals(), NOW)).toEqual({ icon: "metal", text: "Silver feed + 8% · 2 hours ago" });
  });

  it("adds a fixed amount after the percent, and leaves out an add-on of nothing", () => {
    expect(priceFrom(feedMaterial({ addon_amount: "0.05" }), metals(), NOW).text).toBe("Silver feed + 8% + 0.05 EUR · 2 hours ago");
    expect(priceFrom(feedMaterial({ addon_percent: "0.00" }), metals(), NOW).text).toBe("Silver feed · 2 hours ago");
  });

  it("warns when the feed price is out of date", () => {
    const material = feedMaterial();
    const stale = { ...material, current_price: { ...material.current_price!, stale: true } };
    expect(priceFrom(stale, metals(), NOW)).toEqual({ icon: "warning", text: "Silver feed + 8% · Out of date" });
  });

  it("says when the fallback price is in use", () => {
    const material = feedMaterial();
    const fallback = { ...material, current_price: { ...material.current_price!, source: "fallback" as const, as_of: null } };
    expect(priceFrom(fallback, metals(), NOW)).toEqual({ icon: "warning", text: "Fallback price: no feed price yet" });
  });

  it("says a price set by hand, and a fixed price", () => {
    const silver = materials().find((material) => material.name === "Silver 925")!;
    expect(silver.current_price?.source).toBe("override");
    expect(priceFrom(silver, metals(), NOW)).toEqual({ icon: "hand", text: "Set by hand" });
    const brass = materials().find((material) => material.name === "Brass")!;
    expect(priceFrom(brass, metals(), NOW)).toEqual({ icon: "fixed", text: "Fixed price" });
  });

  it("says why a material has no price", () => {
    const none = feedMaterial({ current_price: null, price_missing: "The feed has no price for gold yet" });
    expect(priceFrom(none, metals(), NOW)).toEqual({ icon: "warning", text: "No price: the feed has no price for gold yet" });
  });

  it("says a metal the feed no longer lists, never its key", () => {
    const text = priceFrom(feedMaterial({ feed_metal: "copper" }), metals(), NOW).text;
    expect(text).toBe("Follows a metal no longer in the feed");
    expect(text).not.toMatch(/copper/);
  });

  it("says a metal is followed, without naming it, while the feed's metals aren't known", () => {
    expect(priceFrom(feedMaterial(), null, NOW)).toEqual({ icon: "metal", text: "Follows a metal + 8% · 2 hours ago" });
  });
});

describe("usageText", () => {
  const ref = (name: string) => ({ id: "10000000-0000-4000-8000-000000000001", name, active: true });

  it("counts what uses a material, leaving out what doesn't", () => {
    const used = { products: [ref("A"), ref("B"), ref("C")], option_values: [ref("Silver 925")], step_types: [ref("Casting"), ref("Polishing")], partners: [] };
    expect(usageText(used)).toBe("3 products, 1 option value, 2 step prices");
  });

  it("says Not used when nothing does", () => {
    expect(usageText({ products: [], option_values: [], step_types: [], partners: [] })).toBe("Not used");
    expect(usageText({ materials: [], step_types: [], min_size_surcharges: 0 })).toBe("Not used");
  });

  it("counts an option value's rules and a unit's surcharges by number", () => {
    expect(usageText({ products: [ref("Cast ring")], rules: 1, partners: [], workflows: [ref("Cast metal parts")] })).toBe(
      "1 product, 1 rule, 1 workflow",
    );
    expect(usageText({ materials: [ref("Silver 925")], step_types: [], min_size_surcharges: 2 })).toBe("1 material, 2 minimum-size surcharges");
  });
});

describe("inUseGroups", () => {
  const ref = (name: string) => ({ id: "10000000-0000-4000-8000-000000000001", name, active: true });

  it("groups the names that use an item and skips the empty kinds", () => {
    expect(inUseGroups({ products: [ref("Cast ring")], option_values: [ref("Silver 925")], step_types: [], partners: [] })).toEqual([
      { title: "Products", names: ["Cast ring"] },
      { title: "Option values", names: ["Silver 925"] },
    ]);
  });

  it("says how many when only a count comes", () => {
    expect(inUseGroups({ products: 2 })).toEqual([{ title: "Products", names: ["2 products"] }]);
    expect(inUseGroups({ products: 1 })).toEqual([{ title: "Products", names: ["1 product"] }]);
    expect(inUseGroups({ products: 0 })).toEqual([]);
  });

  it("returns nothing for an empty answer", () => {
    expect(inUseGroups({})).toEqual([]);
  });
});

describe("sizingText", () => {
  it("says a product that isn't sized", () => {
    expect(sizingText({ mode: "none" })).toBe("Not sized");
  });

  it("says a range with its scales as sent", () => {
    expect(sizingText({ mode: "range", min: "0.5", max: "2" })).toBe("From 0.5× to 2×");
  });

  it("lists named sizes in order", () => {
    expect(
      sizingText({
        mode: "named",
        sizes: [
          { key: "S", scale: "0.8" },
          { key: "M", scale: "1" },
          { key: "L", scale: "1.25" },
        ],
      }),
    ).toBe("S 0.8× · M 1× · L 1.25×");
  });
});

describe("ruleText", () => {
  const names: Record<string, string> = { a: "Polished", b: "Raw" };
  const nameOf = (id: string) => names[id] ?? "a removed value";
  const rule = (kind: OptionRule["kind"], targets: string[]): OptionRule => ({
    id: "10000000-0000-4000-8000-000000000009",
    kind,
    value_id: "10000000-0000-4000-8000-000000000008",
    target_value_ids: targets,
  });

  it("says a requires rule as only with any one of its targets", () => {
    expect(ruleText(rule("requires", ["a", "b"]), nameOf)).toBe("Only with Polished or Raw");
    expect(ruleText(rule("requires", ["a"]), nameOf)).toBe("Only with Polished");
  });

  it("says an excludes rule as not with its targets", () => {
    expect(ruleText(rule("excludes", ["a", "b"]), nameOf)).toBe("Not with Polished or Raw");
  });
});

describe("measureWords", () => {
  it("says the sides of the bounding box as a size across", () => {
    expect(measureWords("bounding_box_x")).toBe("Size across (x)");
    expect(measureWords("bounding_box_z")).toBe("Size across (z)");
  });

  it("capitalises every other measure and never shows its key", () => {
    expect(measureWords("surface_area")).toBe("Surface area");
    expect(measureWords("volume")).toBe("Volume");
    expect(measureWords("page_count")).toBe("Page count");
  });
});

describe("factorLine", () => {
  it("says what one of the unit equals in its base unit", () => {
    expect(factorLine("Pennyweight", "1.55517384", gram)).toBe("1 pennyweight = 1.55517384 g");
  });
});

describe("statusWords", () => {
  it("says Published for a shared published product", () => {
    expect(statusWords(productNamed("Cast ring"))).toEqual(["Published"]);
  });

  it("says Not published and who a private product is for", () => {
    const luna = productNamed("Luna logo stand");
    expect(statusWords({ ...luna, published: false })).toEqual(["Not published", "Only for Luna Jewels"]);
  });

  it("says Retired alone for a retired product", () => {
    expect(statusWords(productNamed("Old badge"))).toEqual(["Retired"]);
  });
});
