import { describe, expect, it } from "vitest";

import type { ApiProblem } from "@/lib/api/problem";

import { blockingRulesOf, brokenRulesOf, fileMeasuresMissingOf, fileRefusalOf, fileStatusOf, inUseAssembliesOf, inUseOf, measureMissingOf, nameTakenOf, retiredOf, ruleConflictOf } from "./conflicts";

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

const RULE = {
  id: "a7a7a7a7-0000-4000-8000-000000000002",
  kind: "requires",
  value_id: "a3a3a3a3-0000-4000-8000-000000000002",
  target_value_ids: ["a3a3a3a3-0000-4000-8000-000000000004"],
  value: { id: "a3a3a3a3-0000-4000-8000-000000000002", name: "Gold 18k", active: true },
  targets: [{ id: "a3a3a3a3-0000-4000-8000-000000000004", name: "Polished", active: true }],
};

describe("ruleConflictOf", () => {
  it("reads which refusal it is and the existing rule", () => {
    expect(ruleConflictOf(conflict("rule_exists", { rule: RULE }))).toEqual({ code: "rule_exists", rule: RULE });
    expect(ruleConflictOf(conflict("rule_conflict", { rule: RULE }))).toEqual({ code: "rule_conflict", rule: RULE });
  });

  it("reads a rule_conflict that names no rule, or one that isn't a rule, as a conflict with none", () => {
    expect(ruleConflictOf(conflict("rule_conflict"))).toEqual({ code: "rule_conflict", rule: null });
    expect(ruleConflictOf(conflict("rule_conflict", { rule: { id: RULE.id } }))).toEqual({ code: "rule_conflict", rule: null });
  });

  it("is null without a rule that has its value and targets, for another refusal or another status", () => {
    expect(ruleConflictOf(conflict("rule_exists"))).toBeNull();
    expect(ruleConflictOf(conflict("rule_exists", { rule: { id: RULE.id, kind: "requires" } }))).toBeNull();
    expect(ruleConflictOf(conflict("rule_exists", { rule: { ...RULE, kind: "sometimes" } }))).toBeNull();
    expect(ruleConflictOf(conflict("in_use", { rule: RULE }))).toBeNull();
    expect(ruleConflictOf({ ...conflict("rule_exists", { rule: RULE }), status: 400 })).toBeNull();
    expect(ruleConflictOf(new TypeError("Failed to fetch"))).toBeNull();
  });
});

describe("blockingRulesOf", () => {
  it("reads the rules that stop a retirement, an empty list when only products do", () => {
    expect(blockingRulesOf(conflict("in_use", { used_by: { products: [] }, rules: [RULE] }))).toEqual([RULE]);
    expect(blockingRulesOf(conflict("in_use", { used_by: { products: [] }, rules: [] }))).toEqual([]);
  });

  it("is null without rules, for another refusal or when it isn't a problem", () => {
    expect(blockingRulesOf(conflict("in_use", { used_by: { products: [] } }))).toBeNull();
    expect(blockingRulesOf(conflict("rule_targets_retired", { rules: [RULE] }))).toBeNull();
    expect(blockingRulesOf("in_use")).toBeNull();
  });
});

describe("brokenRulesOf", () => {
  it("reads the rules that can't work once something comes back", () => {
    expect(brokenRulesOf(conflict("rule_targets_retired", { rules: [RULE] }))).toEqual([RULE]);
  });

  it("is null for another refusal", () => {
    expect(brokenRulesOf(conflict("in_use", { rules: [RULE] }))).toBeNull();
    expect(brokenRulesOf(conflict("rule_targets_retired"))).toBeNull();
  });
});

describe("fileRefusalOf", () => {
  it("reads the code of a refused design file", () => {
    for (const code of ["file_not_design", "file_not_measured", "file_measure_missing", "file_other_customer", "product_not_ready_made"]) {
      expect(fileRefusalOf(conflict(code))).toBe(code);
    }
  });

  it("is null for another code, a 409 with none, another status or something that isn't a problem", () => {
    expect(fileRefusalOf(conflict("in_use"))).toBeNull();
    expect(fileRefusalOf({ type: "about:blank", title: "Conflict", status: 409 })).toBeNull();
    expect(fileRefusalOf({ ...conflict("file_not_design"), status: 400 })).toBeNull();
    expect(fileRefusalOf(new TypeError("Failed to fetch"))).toBeNull();
  });
});

describe("fileStatusOf", () => {
  it("reads how far measuring got", () => {
    expect(fileStatusOf(conflict("file_not_measured", { file_status: "failed" }))).toBe("failed");
  });

  it("is null without it, or for another refusal", () => {
    expect(fileStatusOf(conflict("file_not_measured"))).toBeNull();
    expect(fileStatusOf(conflict("file_not_design", { file_status: "failed" }))).toBeNull();
  });
});

describe("fileMeasuresMissingOf", () => {
  it("reads the missing measures and the category", () => {
    const error = conflict("file_measure_missing", { measures: ["page_count"], category: { id: ID, name: "Printed parts" } });
    expect(fileMeasuresMissingOf(error)).toEqual({ measures: ["page_count"], category: { id: ID, name: "Printed parts" } });
  });

  it("is null for another refusal or when a member is missing", () => {
    expect(fileMeasuresMissingOf(conflict("file_not_design", { measures: ["page_count"], category: { id: ID, name: "x" } }))).toBeNull();
    expect(fileMeasuresMissingOf(conflict("file_measure_missing", { category: { id: ID, name: "x" } }))).toBeNull();
    expect(fileMeasuresMissingOf(conflict("file_measure_missing", { measures: ["page_count"] }))).toBeNull();
    expect(fileMeasuresMissingOf(conflict("file_measure_missing", { measures: [1], category: { id: ID, name: "x" } }))).toBeNull();
  });
});

describe("inUseAssembliesOf", () => {
  it("reads the assemblies that use the product", () => {
    const error = conflict("in_use", { used_by: { assemblies: [{ id: ID, name: "Gift set", active: true }] } });
    expect(inUseAssembliesOf(error)).toEqual([{ id: ID, name: "Gift set" }]);
  });

  it("is null without assemblies or for another refusal", () => {
    expect(inUseAssembliesOf(conflict("in_use", { used_by: { products: 2 } }))).toBeNull();
    expect(inUseAssembliesOf(conflict("name_taken"))).toBeNull();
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
