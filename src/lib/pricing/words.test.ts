import { describe, expect, it } from "vitest";

import type { PriceBlock, PricingStep, StepPrice } from "@/lib/api/schema-types";

import { UNITS } from "../../../test/fake-erp-api/catalog";
import { fakeState } from "../../../test/fake-erp-api/state";

import { GROUP_HINT, GROUP_LABEL, hoursAndDays, measureName, missingDefault, priceLines, pricesSummary, unitSymbol, versionNote, type PriceContext } from "./words";

function context(): PriceContext {
  const page = fakeState().catalogItems.materials(new URLSearchParams());
  if (!page.ok) throw new Error("no materials");
  return {
    currency: "EUR",
    materials: new Map(page.body.data.map((material) => [material.id, material])),
    units: new Map(UNITS.map((unit) => [unit.key, unit])),
  };
}

const silverId = (c: PriceContext) => [...c.materials.values()].find((material) => material.name === "Silver 925")!.id;

const priceOf = (blocks: PriceBlock[], failure = "0"): StepPrice => ({
  id: "10000000-0000-4000-8000-000000000001",
  step_type_id: "10000000-0000-4000-8000-000000000002",
  material_id: null,
  failure_percent: failure,
  blocks,
});

const stepOf = (priced: boolean, hasDefault: boolean, materials: number): PricingStep => ({
  id: "10000000-0000-4000-8000-000000000003",
  key: "polishing",
  name: "Polishing",
  position: 3,
  summary_group: priced ? "finishing" : null,
  priced,
  active: true,
  has_default_price: hasDefault,
  material_price_count: materials,
});

describe("priceLines", () => {
  it("says the order's material, by weight, with its loss", () => {
    const lines = priceLines(priceOf([{ kind: "material", source: { configuration: true }, basis: "weight", loss_percent: "5" }]), context());
    expect(lines[0]).toBe("Material: the order's material, by weight, plus 5% loss");
  });

  it("names a catalogue material, and leaves out a loss of nothing", () => {
    const c = context();
    const lines = priceLines(priceOf([{ kind: "material", source: { material_id: silverId(c) }, basis: "volume", loss_percent: "0" }]), c);
    expect(lines[0]).toBe("Material: Silver 925, by volume");
  });

  it("says a removed material instead of showing its id", () => {
    const lines = priceLines(
      priceOf([{ kind: "material", source: { material_id: "20000000-0000-4000-8000-000000000009" }, basis: "piece", loss_percent: "1" }]),
      context(),
    );
    expect(lines[0]).toBe("Material: a removed material, per piece, plus 1% loss");
  });

  it("writes setup per run, shared by the quantity", () => {
    expect(priceLines(priceOf([{ kind: "setup", amount: "15" }]), context())[0]).toBe("Setup: €15.00 per run, shared by the quantity");
  });

  it("writes labour with its minutes per unit of a measure and the hourly rate", () => {
    const lines = priceLines(
      priceOf([{ kind: "labour", base_minutes: "5", per: { measure: "surface_area", unit: "cm2", minutes: "1" }, hourly_rate: "30" }]),
      context(),
    );
    expect(lines[0]).toBe("Labour: 5 min, plus 1 min per cm² of surface area, at €30.00 an hour");
  });

  it("writes machine time without a per part", () => {
    expect(priceLines(priceOf([{ kind: "machine_time", base_minutes: "20", hourly_rate: "12.5" }]), context())[0]).toBe(
      "Machine time: 20 min, at €12.50 an hour",
    );
  });

  it("keeps every decimal of a rate: six places per mm³", () => {
    const lines = priceLines(priceOf([{ kind: "per_measure", measure: "volume", unit: "mm3", rate: "0.000125" }]), context());
    expect(lines[0]).toBe("Rate: €0.000125 per mm³ of volume");
  });

  it("writes a batch with the material lost per batch", () => {
    const lines = priceLines(
      priceOf([{ kind: "batch", size: 8, cost_per_batch: "40", material: { source: { configuration: true }, amount: "20", unit: "g" } }]),
      context(),
    );
    expect(lines[0]).toBe("Batches of 8: €40.00 per batch, and 20 g of the order's material lost per batch");
  });

  it("writes a batch with no lost material", () => {
    expect(priceLines(priceOf([{ kind: "batch", size: 4, cost_per_batch: "9.5" }]), context())[0]).toBe("Batches of 4: €9.50 per batch");
  });

  it("writes a fixed amount per piece, then the failure allowance last", () => {
    expect(priceLines(priceOf([{ kind: "fixed", amount: "8" }], "2"), context())).toEqual(["Fixed: €8.00 per piece", "Failure allowance: 2%"]);
  });

  it("says a removed unit instead of showing its key", () => {
    const lines = priceLines(priceOf([{ kind: "per_measure", measure: "volume", unit: "gone_unit", rate: "1" }]), context());
    expect(lines[0]).toBe("Rate: €1.00 per a removed unit of volume");
  });

  it("shows a workspace's own unit by its name", () => {
    const c = context();
    c.units.set("pennyweight", {
      key: "pennyweight",
      name: "Pennyweight",
      dimension: "mass",
      factor: "1.55517384",
      seeded: false,
      active: true,
      used_by: { materials: [], step_types: [], min_size_surcharges: 0 },
    });
    const lines = priceLines(priceOf([{ kind: "batch", size: 2, cost_per_batch: "1", material: { source: { configuration: true }, amount: "3", unit: "pennyweight" } }]), c);
    expect(lines[0]).toContain("3 Pennyweight of the order's material");
  });
});

describe("pricesSummary", () => {
  it.each([
    [true, true, 2, "Default + 2 materials"],
    [true, true, 1, "Default + 1 material"],
    [true, true, 0, "Default only"],
    [true, false, 2, "2 materials, no default"],
    [true, false, 1, "1 material, no default"],
    [true, false, 0, "No prices yet"],
    [false, false, 0, ""],
  ])("priced %s, default %s, %s materials", (priced, hasDefault, materials, words) => {
    expect(pricesSummary(stepOf(priced, hasDefault, materials))).toBe(words);
  });
});

describe("missingDefault", () => {
  it("is true only for a priced step with no default", () => {
    expect(missingDefault(stepOf(true, false, 1))).toBe(true);
    expect(missingDefault(stepOf(true, true, 0))).toBe(false);
    expect(missingDefault(stepOf(false, false, 0))).toBe(false);
  });
});

describe("versionNote", () => {
  const cast = { id: "1", name: "Cast metal parts" };
  const printed = { id: "2", name: "Printed parts" };
  const standard = { id: "3", name: "Standard production" };

  it("names two workflows with 'and'", () => {
    expect(versionNote("Polishing", true, [cast, printed])).toBe(
      "Quotes start charging Polishing once Cast metal parts and Printed parts are saved as new versions.",
    );
  });

  it("names one workflow", () => {
    expect(versionNote("Polishing", true, [cast])).toBe("Quotes start charging Polishing once Cast metal parts is saved as a new version.");
  });

  it("joins three with commas and 'and'", () => {
    expect(versionNote("Polishing", false, [cast, printed, standard])).toBe(
      "Quotes stop charging Polishing once Cast metal parts, Printed parts and Standard production are saved as new versions.",
    );
  });

  it("says when no workflow uses the step", () => {
    expect(versionNote("Polishing", true, [])).toBe("No workflow uses Polishing yet.");
  });
});

describe("hoursAndDays", () => {
  it.each([
    [1, "1 hour"],
    [4, "4 hours"],
    [23, "23 hours"],
    [24, "24 hours (1 day)"],
    [36, "36 hours (1.5 days)"],
    [48, "48 hours (2 days)"],
    [100, "100 hours (4.17 days)"],
  ])("%s hours", (hours, words) => {
    expect(hoursAndDays(hours)).toBe(words);
  });
});

describe("names", () => {
  it("names the measures in words", () => {
    expect(measureName("surface_area")).toBe("surface area");
    expect(measureName("bounding_box_x")).toBe("bounding box width");
  });

  it("writes a unit by its symbol when it's built in, else by its name", () => {
    expect(unitSymbol({ key: "cm3", name: "Cubic centimetre", seeded: true })).toBe("cm³");
    expect(unitSymbol({ key: "toz", name: "Troy ounce", seeded: true })).toBe("troy oz");
    expect(unitSymbol({ key: "pennyweight", name: "Pennyweight", seeded: false })).toBe("Pennyweight");
    expect(unitSymbol({ key: "g", name: "My grams", seeded: false })).toBe("My grams");
  });

  it("labels each quote group and says where it shows", () => {
    expect(GROUP_LABEL).toEqual({ material: "Material", making: "Making", finishing: "Finishing" });
    expect(Object.keys(GROUP_HINT)).toEqual(["material", "making", "finishing"]);
  });
});
