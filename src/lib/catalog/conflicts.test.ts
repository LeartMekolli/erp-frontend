import { describe, expect, it } from "vitest";

import type { ApiProblem } from "@/lib/api/problem";

import { inUseOf, measureMissingOf, nameTakenOf, retiredOf } from "./conflicts";

const ID = "a3a3a3a3-0000-4000-8000-000000000003";

const conflict = (code: string, extra: Record<string, unknown> = {}): ApiProblem => ({
  type: `urn:problem:${code}`,
  title: "Conflict",
  status: 409,
  code,
  detail: "Refused",
  ...extra,
});

describe("nameTakenOf", () => {
  it("reads the item that has the name, retired or not", () => {
    const error = conflict("name_taken", { material: { id: ID, name: "Brass", active: false, key: "brass" } });
    expect(nameTakenOf(error, "material")).toEqual({ id: ID, name: "Brass", active: false });
  });

  it("reads a unit by its key", () => {
    const error = conflict("name_taken", { unit: { key: "pennyweight", name: "Pennyweight", active: true } });
    expect(nameTakenOf(error, "unit")).toEqual({ id: "pennyweight", name: "Pennyweight", active: true });
  });

  it("is null for a 400, another refusal, another kind or something that isn't a problem", () => {
    expect(nameTakenOf({ ...conflict("name_taken", { material: { id: ID, name: "Brass", active: true } }), status: 400 }, "material")).toBeNull();
    expect(nameTakenOf(conflict("in_use"), "material")).toBeNull();
    expect(nameTakenOf(conflict("name_taken", { material: { id: ID, name: "Brass", active: true } }), "product")).toBeNull();
    expect(nameTakenOf(conflict("name_taken", { material: { id: ID } }), "material")).toBeNull();
    expect(nameTakenOf(new TypeError("Failed to fetch"), "material")).toBeNull();
    expect(nameTakenOf(null, "material")).toBeNull();
  });
});

describe("inUseOf", () => {
  it("reads what still uses the item", () => {
    const usedBy = { products: [{ id: ID, name: "Cast ring", active: true }], option_values: [] };
    expect(inUseOf(conflict("in_use", { used_by: usedBy }))).toEqual(usedBy);
  });

  it("is null for another refusal, a missing used_by or something that isn't a problem", () => {
    expect(inUseOf(conflict("name_taken"))).toBeNull();
    expect(inUseOf(conflict("in_use"))).toBeNull();
    expect(inUseOf(conflict("in_use", { used_by: [] }))).toBeNull();
    expect(inUseOf("in_use")).toBeNull();
  });
});

describe("retiredOf", () => {
  it("reads the code and the field of a retired item", () => {
    expect(retiredOf(conflict("material_retired", { path: "material_id" }))).toEqual({ code: "material_retired", path: "material_id" });
    expect(retiredOf(conflict("option_value_retired", { path: "options.0.default" }))).toEqual({
      code: "option_value_retired",
      path: "options.0.default",
    });
  });

  it("is null without a path, for another refusal or for another status", () => {
    expect(retiredOf(conflict("material_retired"))).toBeNull();
    expect(retiredOf(conflict("in_use", { path: "x" }))).toBeNull();
    expect(retiredOf({ ...conflict("material_retired", { path: "material_id" }), status: 400 })).toBeNull();
  });
});

describe("measureMissingOf", () => {
  it("reads the products that lack the measure", () => {
    const error = conflict("measure_missing", { products: [{ id: ID, name: "Cast ring" }] });
    expect(measureMissingOf(error)).toEqual([{ id: ID, name: "Cast ring" }]);
  });

  it("is null for another refusal or without products", () => {
    expect(measureMissingOf(conflict("in_use"))).toBeNull();
    expect(measureMissingOf(conflict("measure_missing"))).toBeNull();
  });
});
