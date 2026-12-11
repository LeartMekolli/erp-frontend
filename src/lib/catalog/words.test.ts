import { describe, expect, it } from "vitest";

import type { FeedMetal, Material, OptionRule, Product, Unit } from "@/lib/api/schema-types";

import { UNITS } from "../../../test/fake-erp-api/catalog-items";
import { fakeState } from "../../../test/fake-erp-api/state";

import {
  bringBackBlockedText,
  DIMENSION_LABEL,
  factorLine,
  inUseGroups,
  lacksMeasuresText,
  MODEL_TYPE,
  measureLines,
  measureWords,
  missingMeasuresText,
  openTakenLabel,
  priceFrom,
  priceText,
  productBringBackText,
  productOptionsText,
  ruleLine,
  ruleSentence,
  ruleText,
  sizeLabel,
  sizingText,
  statusWords,
  strandedPartsText,
  takenText,
  usageText,
} from "./words";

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
          { key: "S", name: "Small", scale: "0.8" },
          { key: "M", name: "Medium", scale: "1" },
          { key: "L", name: "Large", scale: "1.25" },
        ],
      }),
    ).toBe("Small 0.8× · Medium 1× · Large 1.25×");
  });
});

describe("sizeLabel", () => {
  it("is the size's name, never its key", () => {
    const size = { key: "xl-2", name: "Extra large", scale: "1.5" };
    expect(sizeLabel(size)).toBe("Extra large");
  });
});

describe("productOptionsText", () => {
  const names = new Map([
    ["g1", "Material"],
    ["g2", "Finish"],
  ]);
  const option = (group_id: string) => ({ group_id, required: false, default_value_id: null, value_ids: [] });
  const sizes = { mode: "named" as const, sizes: [{ key: "S", name: "Small", scale: "0.8" }, { key: "M", name: "Medium", scale: "1" }, { key: "L", name: "Large", scale: "1.25" }] };

  it("names the groups in order, then the named sizes' labels", () => {
    expect(productOptionsText({ options: [option("g1")], sizing: sizes }, names)).toBe("Material · Small Medium Large");
    expect(productOptionsText({ options: [option("g1"), option("g2")], sizing: { mode: "none" } }, names)).toBe("Material · Finish");
  });

  it("is empty when nothing is offered, and never shows a group by its id", () => {
    expect(productOptionsText({ options: [], sizing: { mode: "range", min: "0.5", max: "2" } }, names)).toBe("");
    expect(productOptionsText({ options: [option("g1")], sizing: { mode: "none" } }, new Map())).toBe("");
  });
});

describe("ruleText", () => {
  const polished = { id: "a", name: "Polished", active: true };
  const raw = { id: "b", name: "Raw", active: true };
  const rule = (kind: OptionRule["kind"], targets: OptionRule["targets"]): OptionRule => ({
    id: "10000000-0000-4000-8000-000000000009",
    kind,
    value_id: "10000000-0000-4000-8000-000000000008",
    target_value_ids: targets.map((target) => target.id),
    value: { id: "10000000-0000-4000-8000-000000000008", name: "Gold 18k", active: true },
    targets,
  });

  it("says a requires rule as only with any one of its targets", () => {
    expect(ruleText(rule("requires", [polished, raw]))).toBe("Only with Polished or Raw");
    expect(ruleText(rule("requires", [polished]))).toBe("Only with Polished");
  });

  it("says an excludes rule as not with its targets", () => {
    expect(ruleText(rule("excludes", [polished, raw]))).toBe("Not with Polished or Raw");
  });

  it("marks a target that is retired", () => {
    expect(ruleText(rule("requires", [{ ...polished, active: false }]))).toBe("Only with Polished (retired)");
    expect(ruleText(rule("requires", [{ ...polished, active: false }, raw]))).toBe("Only with Polished (retired) or Raw");
  });
});

describe("measureLines", () => {
  it("words the 3D measures as the new order page does, then the flat ones as sent", () => {
    expect(
      measureLines([
        { type: "surface_area", value: "1860", unit: "mm2" },
        { type: "volume", value: "1240", unit: "mm3" },
        { type: "bounding_box_x", value: "22", unit: "mm" },
        { type: "bounding_box_y", value: "18", unit: "mm" },
        { type: "bounding_box_z", value: "4", unit: "mm" },
        { type: "page_count", value: "12", unit: "page" },
        { type: "mystery", value: "1", unit: "mm" },
      ]),
    ).toEqual(["Volume 1,240 mm³", "Size 22 × 18 × 4 mm", "Surface area 1,860 mm²", "Page count 12 page"]);
  });

  it("says nothing for a file with no measures", () => {
    expect(measureLines([])).toEqual([]);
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

describe("ruleLine, ruleSentence and bringBackBlockedText", () => {
  const rule: OptionRule = {
    id: "r1",
    kind: "requires",
    value_id: "v1",
    target_value_ids: ["v2"],
    value: { id: "v1", name: "Gold 18k", active: true },
    targets: [{ id: "v2", name: "Polished", active: false }],
  };

  it("names the value a rule belongs to before its words", () => {
    expect(ruleLine(rule)).toBe("Gold 18k: Only with Polished (retired)");
  });

  it("says what a rule will do before it is made", () => {
    expect(ruleSentence("requires", "Gold 18k", ["Polished"])).toBe("Choosing Gold 18k will need Polished.");
    expect(ruleSentence("requires", "Gold 18k", ["Polished", "Raw"])).toBe("Choosing Gold 18k will need Polished or Raw.");
    expect(ruleSentence("excludes", "Polished", ["Raw"])).toBe("Choosing Polished rules out Raw.");
    expect(ruleSentence("excludes", "Polished", ["Raw", "Satin", "Matte"])).toBe("Choosing Polished rules out Raw, Satin and Matte.");
    expect(ruleSentence("excludes", "Polished", [])).toBe("");
  });

  it("says which rules stop something coming back", () => {
    expect(bringBackBlockedText("Finish", [rule])).toBe("Finish can't come back yet: Gold 18k: Only with Polished (retired). Bring back what these rules need first.");
  });
});

describe("factorLine", () => {
  it("says what one of the unit equals in its base unit", () => {
    expect(factorLine("Pennyweight", "1.55517384", gram)).toBe("1 pennyweight = 1.55517384 g");
  });
});

describe("missingMeasuresText", () => {
  it("names the measures in words, joined with or", () => {
    expect(missingMeasuresText(["page_count"])).toBe("page count");
    expect(missingMeasuresText(["volume", "surface_area"])).toBe("volume or surface area");
  });
});

describe("lacksMeasuresText", () => {
  it("names the missing measures and the category", () => {
    expect(lacksMeasuresText(["page_count"], "Printed parts")).toBe("It has no page count, which Printed parts needs.");
    expect(lacksMeasuresText(["surface_area", "bounding_box_x"], "Cast metal parts")).toBe("It has no surface area or size across (x), which Cast metal parts needs.");
  });
});

describe("strandedPartsText", () => {
  it("names one assembly and its parts", () => {
    expect(strandedPartsText("Nameplate", ["Gift set"])).toBe("Gift set uses Nameplate at a size this sizing no longer has. Change Gift set's parts first.");
  });

  it("names several, once each", () => {
    expect(strandedPartsText("Nameplate", ["Gift set", "Desk set", "Gift set"])).toBe("Gift set and Desk set use Nameplate at a size this sizing no longer has. Change their parts first.");
  });

  it("still says it when erp-api names none", () => {
    expect(strandedPartsText("Nameplate", [])).toBe("An assembly still uses Nameplate at a size this sizing no longer has. Change its parts first.");
  });
});

describe("takenText and openTakenLabel", () => {
  it("say an active item exists and name it on the button", () => {
    const taken = { name: "Finish", active: true };
    expect(takenText(taken)).toBe("Finish already exists.");
    expect(openTakenLabel(taken)).toBe("Open Finish");
  });

  it("say a retired item exists, retired, and offer Open it", () => {
    const taken = { name: "Engraving", active: false };
    expect(takenText(taken)).toBe("Engraving already exists, retired.");
    expect(openTakenLabel(taken)).toBe("Open it");
  });
});

describe("what stops a product being retired", () => {
  it("names the assemblies that still use it, under Made of parts", () => {
    expect(inUseGroups({ assemblies: [{ id: "a", name: "Gift set", active: true }] })).toEqual([{ title: "Made of parts", names: ["Gift set"] }]);
    expect(usageText({ assemblies: [{ id: "a", name: "Gift set", active: true }] })).toBe("1 assembly");
  });
});

describe("productBringBackText", () => {
  it("says in words what is retired, for each kind erp-api names", () => {
    expect(productBringBackText("Old badge", "category_retired")).toBe("Old badge can't come back yet: its category is retired. Bring that back or change it first.");
    expect(productBringBackText("Old badge", "material_retired")).toContain("its material is retired");
    expect(productBringBackText("Old badge", "option_group_retired")).toContain("an option group it offers is retired");
    expect(productBringBackText("Old badge", "option_value_retired")).toContain("an option value it offers is retired");
    expect(productBringBackText("Old badge", "product_retired")).toContain("a product it is made of is retired");
  });

  it("has no words for any other code", () => {
    expect(productBringBackText("Old badge", "in_use")).toBeNull();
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
