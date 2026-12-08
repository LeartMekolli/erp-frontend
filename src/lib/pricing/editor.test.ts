import { describe, expect, it } from "vitest";

import type { PriceBlock, StepPrice, Unit } from "@/lib/api/schema-types";

import { UNITS } from "../../../test/fake-erp-api/catalog";
import { fakeState } from "../../../test/fake-erp-api/state";

import {
  ADDABLE,
  canAdd,
  checkState,
  editorStateOf,
  newBlock,
  placeRefusals,
  priceBody,
  PRICEABLE_MEASURES,
  refusalText,
  unitsFor,
  withMeasure,
  type EditorState,
} from "./editor";
import type { PriceContext } from "./words";

const units: Unit[] = [...UNITS];

function context(): PriceContext {
  const page = fakeState().catalogItems.materials(new URLSearchParams());
  if (!page.ok) throw new Error("no materials");
  return {
    currency: "EUR",
    materials: new Map(page.body.data.map((material) => [material.id, material])),
    units: new Map(units.map((unit) => [unit.key, unit])),
  };
}

const idOf = (c: PriceContext, name: string) => [...c.materials.values()].find((material) => material.name === name)!.id;

const fixed = (amount = "8"): PriceBlock => ({ kind: "fixed", amount });
const stateOf = (blocks: PriceBlock[], failurePercent = "0"): EditorState => ({ materialId: null, failurePercent, blocks });

describe("a new price", () => {
  it("starts with no blocks and no failure allowance, and asks for a block", () => {
    const state = editorStateOf(null);
    expect(state).toEqual({ materialId: null, failurePercent: "0", blocks: [] });
    expect(checkState(state)).toEqual([{ block: null, field: "blocks", text: "Add at least one block" }]);
  });

  it("copies a saved price so editing never changes what was read", () => {
    const price: StepPrice = {
      id: "10000000-0000-4000-8000-000000000001",
      step_type_id: "10000000-0000-4000-8000-000000000002",
      material_id: "10000000-0000-4000-8000-000000000003",
      failure_percent: "2",
      blocks: [fixed()],
    };
    const state = editorStateOf(price);
    expect(state).toEqual({ materialId: price.material_id, failurePercent: "2", blocks: price.blocks });
    state.blocks[0] = fixed("9");
    expect(price.blocks[0]).toEqual(fixed("8"));
  });

  it("offers the kinds in the spec's order, each starting empty", () => {
    expect(ADDABLE).toEqual(["material", "machine_time", "labour", "per_measure", "fixed", "setup", "batch"]);
    expect(newBlock("material")).toEqual({ kind: "material", source: { configuration: true }, basis: "weight", loss_percent: "" });
    expect(newBlock("fixed")).toEqual({ kind: "fixed", amount: "" });
    expect(ADDABLE.map((kind) => newBlock(kind).kind)).toEqual(ADDABLE);
  });
});

describe("canAdd", () => {
  it("refuses a second setup and a second batch, but not a second of anything else", () => {
    const state = stateOf([newBlock("setup"), newBlock("batch"), newBlock("fixed")]);
    expect(canAdd(state, "setup")).toBe(false);
    expect(canAdd(state, "batch")).toBe(false);
    expect(canAdd(state, "fixed")).toBe(true);
    expect(canAdd(state, "labour")).toBe(true);
  });

  it("refuses an 11th block", () => {
    const full = stateOf(Array.from({ length: 10 }, () => fixed()));
    expect(ADDABLE.some((kind) => canAdd(full, kind))).toBe(false);
    expect(canAdd(stateOf(Array.from({ length: 9 }, () => fixed())), "fixed")).toBe(true);
  });
});

describe("withMeasure", () => {
  const area: PriceBlock = { kind: "per_measure", measure: "surface_area", unit: "cm2", rate: "0.4" };

  it("clears the unit when the new measure is of another dimension", () => {
    expect(withMeasure(area, "volume", units)).toEqual({ ...area, measure: "volume", unit: "" });
  });

  it("keeps the unit when the new measure has the same dimension", () => {
    const width: PriceBlock = { kind: "per_measure", measure: "width", unit: "mm", rate: "1" };
    expect(withMeasure(width, "height", units)).toEqual({ ...width, measure: "height" });
  });

  it("does the same for a labour block's per part", () => {
    const labour: PriceBlock = { kind: "labour", base_minutes: "5", per: { measure: "surface_area", unit: "cm2", minutes: "1" }, hourly_rate: "30" };
    expect(withMeasure(labour, "volume", units)).toEqual({ ...labour, per: { measure: "volume", unit: "", minutes: "1" } });
  });

  it("leaves a block with no measure as it is", () => {
    expect(withMeasure(fixed(), "volume", units)).toEqual(fixed());
  });

  it("clears a unit this workspace doesn't have", () => {
    expect(withMeasure({ ...area, unit: "gone" }, "surface_area", units)).toEqual({ ...area, unit: "" });
  });
});

describe("unitsFor and the measures", () => {
  it("lists only the units of the measure's dimension", () => {
    expect(unitsFor("surface_area", units).map((unit) => unit.key)).toEqual(["mm2", "cm2"]);
    expect(unitsFor("page_count", units).map((unit) => unit.key)).toEqual(["piece"]);
    expect(unitsFor("resolution", units)).toEqual([]);
  });

  it("leaves resolution out of what a price can use", () => {
    expect(PRICEABLE_MEASURES).not.toContain("resolution");
    expect(PRICEABLE_MEASURES).toHaveLength(8);
  });
});

describe("checkState", () => {
  it.each(["1,5", "-2", "0.0000001", "", "1e3", "1234567890123"])("refuses the amount %j", (amount) => {
    const errors = checkState(stateOf([fixed(amount)]));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ block: 0, field: "amount" });
  });

  it.each(["0.000125", "0", "8", "999999999999.999999"])("accepts the amount %j", (amount) => {
    expect(checkState(stateOf([fixed(amount)]))).toEqual([]);
  });

  it("refuses a loss over 100, a negative one and one with too many decimals; accepts 100", () => {
    const loss = (value: string) => checkState(stateOf([{ kind: "material", source: { configuration: true }, basis: "weight", loss_percent: value }]));
    expect(loss("100.5")[0]).toMatchObject({ block: 0, field: "loss_percent", text: "Use a number from 0 to 100" });
    expect(loss("-1")).toHaveLength(1);
    expect(loss("5.12345")).toHaveLength(1);
    expect(loss("100")).toEqual([]);
    expect(loss("100.0000")).toEqual([]);
    expect(loss("0")).toEqual([]);
  });

  it("refuses a failure allowance over 100", () => {
    expect(checkState(stateOf([fixed()], "101"))).toEqual([{ block: null, field: "failure_percent", text: "Use a number from 0 to 100" }]);
  });

  it("refuses 11 blocks, two setups and two batches", () => {
    expect(checkState(stateOf(Array.from({ length: 11 }, () => fixed())))).toEqual([{ block: null, field: "blocks", text: "A price has at most 10 blocks" }]);
    const setup: PriceBlock = { kind: "setup", amount: "1" };
    expect(checkState(stateOf([setup, setup])).map((error) => error.text)).toEqual(["A price has at most one setup block"]);
    const batch: PriceBlock = { kind: "batch", size: 2, cost_per_batch: "1" };
    expect(checkState(stateOf([batch, batch])).map((error) => error.text)).toEqual(["A price has at most one batch block"]);
  });

  it("refuses a batch size outside 1 to 10000 or not whole", () => {
    const size = (value: number) => checkState(stateOf([{ kind: "batch", size: value, cost_per_batch: "1" }]));
    expect(size(0)[0]).toMatchObject({ block: 0, field: "size" });
    expect(size(10001)[0]).toMatchObject({ block: 0, field: "size" });
    expect(size(1.5)[0]).toMatchObject({ block: 0, field: "size" });
    expect(size(Number.NaN)[0]).toMatchObject({ block: 0, field: "size" });
    expect(size(10000)).toEqual([]);
  });

  it("asks for a unit and a material that were left empty, each on its own block", () => {
    const errors = checkState(
      stateOf([
        { kind: "material", source: { material_id: "" }, basis: "weight", loss_percent: "0" },
        { kind: "per_measure", measure: "volume", unit: "", rate: "1" },
        { kind: "labour", base_minutes: "1", per: { measure: "width", unit: "", minutes: "1" }, hourly_rate: "1" },
      ]),
    );
    expect(errors).toEqual([
      { block: 0, field: "source", text: "Pick a material" },
      { block: 1, field: "unit", text: "Pick a unit" },
      { block: 2, field: "per.unit", text: "Pick a unit" },
    ]);
  });

  it("checks every field of a time block and a batch's lost material", () => {
    const errors = checkState(
      stateOf([
        { kind: "machine_time", base_minutes: "x", hourly_rate: "y" },
        { kind: "batch", size: 4, cost_per_batch: "1", material: { source: { configuration: true }, amount: "z", unit: "g" } },
      ]),
    );
    expect(errors.map((error) => [error.block, error.field])).toEqual([
      [0, "base_minutes"],
      [0, "hourly_rate"],
      [1, "material.amount"],
    ]);
  });
});

describe("priceBody", () => {
  it("leaves material_id out for the default", () => {
    const body = priceBody(stateOf([fixed()], "2"));
    expect(body).toEqual({ failure_percent: "2", blocks: [fixed()] });
    expect("material_id" in body).toBe(false);
  });

  it("includes material_id for a material's price", () => {
    expect(priceBody({ ...stateOf([fixed()]), materialId: "10000000-0000-4000-8000-000000000003" })).toEqual({
      material_id: "10000000-0000-4000-8000-000000000003",
      failure_percent: "0",
      blocks: [fixed()],
    });
  });

  it("sends a six-decimal rate exactly as typed", () => {
    const body = priceBody(stateOf([{ kind: "per_measure", measure: "volume", unit: "mm3", rate: "0.000125" }]));
    expect(JSON.stringify(body)).toContain('"rate":"0.000125"');
  });
});

describe("placeRefusals", () => {
  it("puts two refusals on one save under their own fields", () => {
    const c = context();
    const state = stateOf([
      { kind: "material", source: { material_id: idOf(c, "PLA") }, basis: "weight", loss_percent: "0" },
      fixed(),
      { kind: "per_measure", measure: "surface_area", unit: "mm", rate: "1" },
    ]);
    const { placed, top } = placeRefusals(
      [
        { path: "blocks.0.source.material_id", code: "density_missing", message: "The material has no density" },
        { path: "blocks.2.unit", code: "unit_wrong_dimension", message: "Not a unit of area" },
      ],
      state,
      c,
    );
    expect(top).toEqual([]);
    expect(placed).toEqual([
      { block: 0, field: "source", text: "PLA has no density, so it can't be charged by weight" },
      { block: 2, field: "unit", text: "That unit can't measure surface area. Pick a unit of area" },
    ]);
  });

  it("sends a path naming a block that no longer exists to the top, with erp-api's message", () => {
    const { placed, top } = placeRefusals(
      [{ path: "blocks.9.unit", code: "unit_wrong_dimension", message: "Not a unit of area" }],
      stateOf([fixed(), fixed(), fixed()]),
      context(),
    );
    expect(placed).toEqual([]);
    expect(top).toEqual(["Not a unit of area"]);
  });

  it("sends a path that names no block to the top", () => {
    const { placed, top } = placeRefusals([{ path: "failure_percent", code: "unit_unknown", message: "Nope" }], stateOf([fixed()]), context());
    expect(placed).toEqual([]);
    expect(top).toEqual(["Nope"]);
  });

  it("keeps what was typed: the state is not touched", () => {
    const state = stateOf([{ kind: "per_measure", measure: "surface_area", unit: "mm", rate: "0.000125" }]);
    const before = structuredClone(state);
    placeRefusals([{ path: "blocks.0.unit", code: "unit_wrong_dimension", message: "x" }], state, context());
    expect(state).toEqual(before);
  });

  it("names the per part's fields and a batch's lost material", () => {
    const c = context();
    const state = stateOf([
      { kind: "labour", base_minutes: "1", per: { measure: "volume", unit: "mm", minutes: "1" }, hourly_rate: "1" },
      { kind: "batch", size: 2, cost_per_batch: "1", material: { source: { material_id: idOf(c, "PLA") }, amount: "1", unit: "g" } },
    ]);
    const { placed } = placeRefusals(
      [
        { path: "blocks.0.per.unit", code: "unit_wrong_dimension", message: "x" },
        { path: "blocks.1.material.source.material_id", code: "density_missing", message: "x" },
      ],
      state,
      c,
    );
    expect(placed.map((error) => [error.block, error.field])).toEqual([
      [0, "per.unit"],
      [1, "material.source"],
    ]);
  });
});

describe("refusalText", () => {
  it("says by volume when the block charges by volume", () => {
    const c = context();
    const block: PriceBlock = { kind: "material", source: { material_id: idOf(c, "PLA") }, basis: "volume", loss_percent: "0" };
    expect(refusalText("density_missing", block, c)).toBe("PLA has no density, so it can't be charged by volume");
  });

  it("says a unit or material is gone", () => {
    expect(refusalText("unit_unknown", fixed(), context())).toBe("This unit no longer exists. Pick another");
    expect(refusalText("material_not_found", fixed(), context())).toBe("This material no longer exists. Pick another");
    expect(refusalText("measure_not_priced", fixed(), context())).toBe("This measure can't be priced. Pick another");
  });

  it("names the material whose price can't be charged this way", () => {
    const c = context();
    const block: PriceBlock = { kind: "material", source: { material_id: idOf(c, "Silver 925") }, basis: "piece", loss_percent: "0" };
    expect(refusalText("unit_mismatch", block, c)).toBe("Silver 925 is priced in a unit that can't be charged this way");
  });

  it("keeps erp-api's message for a code AMI doesn't know", () => {
    expect(refusalText("something_new", fixed(), context(), "erp-api says so")).toBe("erp-api says so");
  });
});
