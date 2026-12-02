import { describe, expect, it } from "vitest";

import type { ChecklistItem } from "@/lib/api/schema-types";

import { STEPS } from "../../../test/fake-erp-api/production";
import { EMPTY_RULES, checkChecks, checkCustomer, checkEvidence, checkFailing, decimalOrNull, keyFor, rulesOf, sectionOf } from "./rules";
import type { StepRules } from "./rules";

const finalQc = STEPS.find((step) => step.key === "final_qc")!;

const yesNo: ChecklistItem = { key: "smooth", label: "Smooth", kind: "yes_no", required: true, passing_answer: true };
const choice = (options: { key: string; label: string; passing: boolean }[]): ChecklistItem => ({ key: "grade", label: "Grade", kind: "choice", required: true, options });
const num = (min: string | null, max: string | null): ChecklistItem => ({ key: "width", label: "Width", kind: "number", required: false, unit: "mm", min, max });

const none = new Set<string>();
const names = new Map([
  ["print", "Print"],
  ["finish", "Finish"],
  ["final_qc", "Final QC"],
]);
const order = ["print", "finish", "final_qc"];

describe("rulesOf", () => {
  it("keeps every field of a saved step and gives each defect its name", () => {
    const rules = rulesOf(finalQc);
    expect(rules).toEqual({
      checklist: finalQc.checklist,
      defects: [{ defect_id: finalQc.defects[0]!.defect_id, name: "Porosity", outcome: "rework", rework_to: "finish" }],
      rework_targets: ["finish"],
      pass: finalQc.pass,
      fail: { min_photos: 0, comment_required: true },
      sampling: finalQc.sampling,
      required_skill_id: finalQc.required_skill_id,
      customer: { visible: false },
      expected_minutes: finalQc.expected_minutes,
      sop: finalQc.sop,
    });
  });

  it("copies the lists, so editing the rules never reaches the saved step", () => {
    const rules = rulesOf(finalQc);
    rules.rework_targets.push("print");
    expect(finalQc.rework_targets).toEqual(["finish"]);
  });

  it("starts empty with a hidden customer", () => {
    expect(EMPTY_RULES.customer).toEqual({ visible: false });
    expect(EMPTY_RULES.checklist).toEqual([]);
    expect(EMPTY_RULES.sop).toBeNull();
  });
});

describe("sectionOf", () => {
  it.each([
    ["steps.3.checklist.2.options", "checks"],
    ["checklist", "checks"],
    ["steps.1.defects.0.defect_id", "failing"],
    ["steps.1.rework_targets.0", "failing"],
    ["pass", "evidence"],
    ["steps.0.fail.min_photos", "evidence"],
    ["sampling", "evidence"],
    ["required_skill_id", "skill"],
    ["steps.2.required_skill_id", "skill"],
    ["customer", "customer"],
    ["steps.2.expected_minutes", "customer"],
    ["sop_file_version_id", "customer"],
  ])("%s belongs to %s", (path, section) => {
    expect(sectionOf(path)).toBe(section);
  });

  it("leaves a path no section owns", () => {
    expect(sectionOf("payout_step")).toBeNull();
    expect(sectionOf("steps.0.key")).toBeNull();
  });
});

describe("keyFor", () => {
  it("makes a key from the label and numbers it when taken", () => {
    expect(keyFor("Surface", none, "check")).toBe("surface");
    expect(keyFor("Surface", new Set(["surface"]), "check")).toBe("surface_2");
    expect(keyFor("Surface", new Set(["surface", "surface_2"]), "check")).toBe("surface_3");
  });

  it("never hands out a removed check's key again", () => {
    // `surface_2` was saved, then removed from the form: it's still in `taken`.
    expect(keyFor("Surface", new Set(["surface", "surface_2"]), "check")).toBe("surface_3");
  });

  it("drops accents and anything that isn't a letter or digit", () => {
    expect(keyFor("Größe ✓", none, "check")).toBe("grosse");
    expect(keyFor("Café  Crème", none, "check")).toBe("cafe_creme");
  });

  it("starts with a letter, using the fallback when the label doesn't", () => {
    expect(keyFor("52 mm", none, "answer")).toBe("answer_52_mm");
    expect(keyFor("✓", none, "check")).toBe("check");
  });

  it("stays within 64 characters, suffix included", () => {
    const long = "a".repeat(200);
    const key = keyFor(long, new Set([keyFor(long, none, "check")]), "check");
    expect(keyFor(long, none, "check").length).toBeLessThanOrEqual(64);
    expect(key.length).toBeLessThanOrEqual(64);
    expect(key).toMatch(/_2$/);
  });
});

describe("decimalOrNull", () => {
  it("reads nothing as none", () => {
    expect(decimalOrNull("")).toEqual({ ok: true, value: null });
    expect(decimalOrNull("   ")).toEqual({ ok: true, value: null });
  });

  it("keeps a decimal as typed, trimmed", () => {
    expect(decimalOrNull("2.50")).toEqual({ ok: true, value: "2.50" });
    expect(decimalOrNull(" 12 ")).toEqual({ ok: true, value: "12" });
  });

  it.each(["2,5", "abc", "1e3", "-1", "1234567890123", "1.1234567", "."])("refuses %s", (text) => {
    expect(decimalOrNull(text)).toEqual({ ok: false });
  });
});

describe("checkChecks", () => {
  const at = (items: ChecklistItem[]) => checkChecks({ checklist: items });

  it("accepts good checks", () => {
    expect(at([yesNo, choice([{ key: "a", label: "A", passing: true }, { key: "b", label: "B", passing: false }]), num("1", "2.5")])).toEqual([]);
  });

  it("refuses an empty label", () => {
    expect(at([{ ...yesNo, label: "  " }])).toEqual([{ at: "0.label", text: "Enter a label" }]);
  });

  it("refuses a label over 200 characters", () => {
    expect(at([{ ...yesNo, label: "x".repeat(201) }])).toEqual([{ at: "0.label", text: "Up to 200 characters" }]);
  });

  it("refuses a pick-one with fewer than 2 answers", () => {
    expect(at([choice([{ key: "a", label: "A", passing: true }])])).toEqual([{ at: "0.options", text: "Add at least 2 answers" }]);
  });

  it("refuses a pick-one with more than 20 answers", () => {
    const options = Array.from({ length: 21 }, (_, n) => ({ key: `a${n}`, label: `A${n}`, passing: n === 0 }));
    expect(at([choice(options)])).toEqual([{ at: "0.options", text: "Up to 20 answers" }]);
  });

  it("refuses a pick-one where no answer passes", () => {
    const options = [{ key: "a", label: "A", passing: false }, { key: "b", label: "B", passing: false }];
    expect(at([yesNo, choice(options)])).toEqual([{ at: "1.options", text: "Mark at least one answer as passing" }]);
  });

  it("refuses an empty answer label under that answer", () => {
    const options = [{ key: "a", label: "A", passing: true }, { key: "b", label: "", passing: false }];
    expect(at([choice(options)])).toEqual([{ at: "0.options.1.label", text: "Enter a label" }]);
  });

  it("refuses a lowest or highest that isn't a number", () => {
    expect(at([num("2,5", "abc")])).toEqual([
      { at: "0.min", text: "Enter a number, such as 2.5" },
      { at: "0.max", text: "Enter a number, such as 2.5" },
    ]);
  });

  it("refuses a lowest above the highest, comparing decimals exactly", () => {
    expect(at([num("10", "9.5")])).toEqual([{ at: "0.min", text: "The lowest can’t be above the highest" }]);
    expect(at([num("2.50", "2.5")])).toEqual([]);
    expect(at([num(null, "1")])).toEqual([]);
  });

  it("refuses more than 50 checks", () => {
    const many = Array.from({ length: 51 }, () => yesNo);
    expect(at(many)).toEqual([{ at: "checklist", text: "Up to 50 checks" }]);
  });
});

describe("checkFailing", () => {
  const defect = (outcome: "rework" | "scrap" | "continue", rework_to: string | null) => ({ defect_id: "d1", name: "Porosity", outcome, rework_to });
  const check = (value: Pick<StepRules, "defects" | "rework_targets">, at = 1) => checkFailing(value, order, at, names);

  it("accepts a rework to this step or an earlier one", () => {
    expect(check({ defects: [defect("rework", "finish"), defect("rework", "print")], rework_targets: ["finish", "print"] })).toEqual([]);
  });

  it("refuses a rework with no step", () => {
    expect(check({ defects: [defect("rework", null)], rework_targets: [] })).toEqual([{ at: "defects.0.rework_to", text: "Pick where it goes back to" }]);
  });

  it("leaves a scrap or continue without a step alone", () => {
    expect(check({ defects: [defect("scrap", null), defect("continue", null)], rework_targets: [] })).toEqual([]);
  });

  it("refuses a rework to a later step", () => {
    expect(check({ defects: [defect("rework", "final_qc")], rework_targets: ["final_qc"] })).toEqual([
      { at: "defects.0.rework_to", text: "Porosity can only go back to this step or an earlier one." },
      { at: "rework_targets.final_qc", text: "Final QC can only be this step or an earlier one." },
    ]);
  });

  it("refuses an extra pick after this step", () => {
    expect(check({ defects: [], rework_targets: ["final_qc"] })).toEqual([
      { at: "rework_targets.final_qc", text: "Final QC can only be this step or an earlier one." },
    ]);
  });
});

describe("checkEvidence", () => {
  const ok = { min_photos: 0, comment_required: false };

  it("accepts the empty rules and a sensible sampling", () => {
    expect(checkEvidence({ pass: ok, fail: ok, sampling: null })).toEqual([]);
    expect(checkEvidence({ pass: { min_photos: 20, comment_required: true }, fail: ok, sampling: { inspect: 1, of_every: 10 } })).toEqual([]);
  });

  it("refuses 21 photos on either side", () => {
    expect(checkEvidence({ pass: { min_photos: 21, comment_required: false }, fail: { min_photos: 21, comment_required: false }, sampling: null })).toEqual([
      { at: "pass.min_photos", text: "Up to 20 photos" },
      { at: "fail.min_photos", text: "Up to 20 photos" },
    ]);
  });

  it("refuses checking 0 pieces", () => {
    expect(checkEvidence({ pass: ok, fail: ok, sampling: { inspect: 0, of_every: 10 } })).toEqual([{ at: "sampling.inspect", text: "Check at least 1 piece" }]);
  });

  it("refuses checking more pieces than the group", () => {
    expect(checkEvidence({ pass: ok, fail: ok, sampling: { inspect: 11, of_every: 10 } })).toEqual([
      { at: "sampling.inspect", text: "The first number can’t be above the second" },
    ]);
  });

  it("refuses a group over 100,000 pieces", () => {
    expect(checkEvidence({ pass: ok, fail: ok, sampling: { inspect: 1, of_every: 100_001 } })).toEqual([{ at: "sampling.of_every", text: "Up to 100,000 pieces" }]);
  });
});

describe("checkCustomer", () => {
  const sop = null;

  it("accepts a hidden step and a shown one", () => {
    expect(checkCustomer({ customer: { visible: false }, expected_minutes: null, sop })).toEqual([]);
    expect(checkCustomer({ customer: { visible: true, name: "Casting", email: true }, expected_minutes: "2.50", sop })).toEqual([]);
  });

  it("refuses a shown step with an empty name", () => {
    expect(checkCustomer({ customer: { visible: true, name: "  ", email: false }, expected_minutes: null, sop })).toEqual([
      { at: "customer.name", text: "Enter what customers see" },
    ]);
  });

  it("refuses a name over 200 characters", () => {
    expect(checkCustomer({ customer: { visible: true, name: "x".repeat(201), email: false }, expected_minutes: null, sop })).toEqual([
      { at: "customer.name", text: "Up to 200 characters" },
    ]);
  });

  it("refuses zero minutes, however it is written", () => {
    for (const text of ["0", "0.0", "00.000"]) {
      expect(checkCustomer({ customer: { visible: false }, expected_minutes: text, sop })).toEqual([{ at: "expected_minutes", text: "Enter a number above 0" }]);
    }
    expect(checkCustomer({ customer: { visible: false }, expected_minutes: "0.5", sop })).toEqual([]);
  });

  it("refuses minutes typed with a comma or as words", () => {
    for (const text of ["2,5", "abc", "1e3"]) {
      expect(checkCustomer({ customer: { visible: false }, expected_minutes: text, sop })).toEqual([{ at: "expected_minutes", text: "Enter a number, such as 2.5" }]);
    }
  });
});
