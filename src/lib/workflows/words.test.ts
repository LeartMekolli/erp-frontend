import { describe, expect, it } from "vitest";

import type { StepTypeUsage, WorkflowSkill, WorkflowStep } from "@/lib/api/schema-types";

import type { DraftStep } from "./draft";
import { EMPTY_RULES } from "./rules";
import {
  cancelledWords,
  changesText,
  checkKindText,
  checkText,
  customerText,
  defectOutcomeText,
  defectText,
  defectUsedIn,
  droppedWords,
  evidenceText,
  inUseText,
  minutesText,
  overWords,
  pickedUpWords,
  pricingRefusalText,
  runsText,
  samplingText,
  sectionTitle,
  skillText,
  stepLine,
  stepUsedIn,
  usedByText,
  versionText,
} from "./words";

type Check = WorkflowStep["checklist"][number];
type Defect = WorkflowStep["defects"][number];

const step = (doneBy: DraftStep["doneBy"], priced: boolean): DraftStep => ({
  key: "casting",
  name: "Casting",
  stepType: { id: "t1", key: "casting", name: "Casting", description: null, priced },
  doneBy,
  runs: { when: "always" },
  rules: structuredClone(EMPTY_RULES),
  notes: [],
  saved: null,
});

describe("usedByText", () => {
  it("joins categories, then adds own products", () => {
    expect(usedByText({ categories: [{ name: "Printed parts" }], own_products_count: 0 })).toBe("Printed parts");
    expect(usedByText({ categories: [{ name: "A" }, { name: "B" }], own_products_count: 2 })).toBe("A, B and 2 products");
    expect(usedByText({ categories: [], own_products_count: 1 })).toBe("1 product");
    expect(usedByText({ categories: [], own_products_count: 0 })).toBeNull();
  });
});

describe("versionText", () => {
  it("says the version and the day, or that it isn't saved", () => {
    expect(versionText(4, "2026-11-30T10:00:00Z", "UTC")).toBe("4 · saved 30 Nov");
    expect(versionText(null, null, "UTC")).toBe("Not saved yet");
  });
});

describe("stepLine", () => {
  it("joins who, when and the tags", () => {
    expect(stepLine(step("partner", true), { paid: false, moved: true })).toBe("Partner · Always · Moved");
    expect(stepLine(step("workspace", false), { paid: false, moved: false })).toBe("In-house · Always");
    expect(stepLine({ ...step("partner", true), runs: { when: "chosen", values: [{ id: "v1", name: "Polished" }] } }, { paid: true, moved: true })).toBe(
      "Partner · Only when Polished is picked · Partner paid here · Moved",
    );
  });
});

describe("runsText", () => {
  const silver = { id: "v1", name: "Silver 925" };
  const gold = { id: "v2", name: "Gold 18k" };
  const polished = { id: "v3", name: "Polished" };

  it("says always, only when and unless, with the values joined by or", () => {
    expect(runsText({ when: "always" })).toBe("Always");
    expect(runsText({ when: "chosen", values: [silver, gold] })).toBe("Only when Silver 925 or Gold 18k is picked");
    expect(runsText({ when: "not_chosen", values: [polished] })).toBe("Unless Polished is picked");
    expect(runsText({ when: "chosen", values: [silver, gold, polished] })).toBe("Only when Silver 925, Gold 18k or Polished is picked");
  });
});

describe("pricingRefusalText", () => {
  const named = (key: string, name: string): DraftStep => ({ ...step("workspace", true), key, name });
  const steps = [named("casting", "Casting"), named("polish", "Polishing"), named("plate", "Plating")];

  it("names the steps by their names in the draft, joined with and", () => {
    const tail = "which needs permission to edit pricing.";
    expect(pricingRefusalText(["casting"], steps)).toBe(`Saving this changes what customers are charged for Casting, ${tail}`);
    expect(pricingRefusalText(["casting", "polish"], steps)).toBe(`Saving this changes what customers are charged for Casting and Polishing, ${tail}`);
    expect(pricingRefusalText(["casting", "polish", "plate"], steps)).toBe(`Saving this changes what customers are charged for Casting, Polishing and Plating, ${tail}`);
  });

  it("falls back to the key for a step that is not in the draft", () => {
    expect(pricingRefusalText(["gone"], steps)).toContain("charged for gone,");
  });
});

describe("checkText", () => {
  it("words each kind of check", () => {
    const yesNo: Check = { key: "a", label: "A", required: true, kind: "yes_no", passing_answer: true };
    expect(checkText(yesNo)).toBe("Yes/No: Yes passes · Required");
    expect(checkText({ ...yesNo, passing_answer: false })).toBe("Yes/No: No passes · Required");

    const choice: Check = {
      key: "s",
      label: "Surface",
      required: true,
      kind: "choice",
      options: [
        { key: "smooth", label: "Smooth", passing: true },
        { key: "pitted", label: "Pitted", passing: false },
      ],
    };
    expect(checkText(choice)).toBe("Pick one: Smooth ✓ · Pitted · Required");

    const three: Check = {
      ...choice,
      required: false,
      options: [
        { key: "a", label: "Fine", passing: true },
        { key: "b", label: "Rough", passing: false },
        { key: "c", label: "Polished", passing: true },
      ],
    };
    expect(checkText(three)).toBe("Pick one: Fine ✓ · Rough · Polished ✓ · Optional");

    expect(checkText({ key: "n", label: "N", required: false, kind: "text" })).toBe("Text · Optional");
  });

  it("words the range of a number", () => {
    const number: Check = { key: "n", label: "Size", required: false, kind: "number", unit: "mm", min: "2", max: "3" };
    expect(checkText(number)).toBe("A number: 2 to 3 mm · Optional");
    expect(checkText({ ...number, max: null })).toBe("A number: at least 2 mm · Optional");
    expect(checkText({ ...number, min: null })).toBe("A number: at most 3 mm · Optional");
    expect(checkText({ ...number, min: null, max: null })).toBe("A number: in mm · Optional");
    expect(checkText({ ...number, min: null, max: null, unit: null, required: true })).toBe("A number · Required");
  });
});

describe("defectText", () => {
  const names = new Map([
    ["casting", "Casting"],
    ["polishing", "Polishing"],
  ]);
  const defect = (outcome: Defect["outcome"], rework_to: string | null): Defect => ({
    defect_id: "d1",
    key: "porosity",
    name: "Porosity",
    description: null,
    outcome,
    rework_to,
  });

  it("says what happens to the piece", () => {
    expect(defectText(defect("rework", "casting"), "polishing", names)).toBe("Rework: back to Casting");
    expect(defectText(defect("rework", "polishing"), "polishing", names)).toBe("Rework: back to Polishing");
    expect(defectText(defect("scrap", null), "polishing", names)).toBe("Scrap");
    expect(defectText(defect("continue", null), "polishing", names)).toBe("Continue");
  });
});

describe("evidenceText", () => {
  it("words photos and comments", () => {
    expect(evidenceText({ min_photos: 0, comment_required: false })).toBe("Nothing extra");
    expect(evidenceText({ min_photos: 1, comment_required: false })).toBe("1 photo");
    expect(evidenceText({ min_photos: 2, comment_required: true })).toBe("2 photos and a comment");
    expect(evidenceText({ min_photos: 0, comment_required: true })).toBe("A comment");
  });
});

describe("samplingText", () => {
  it("words the sample, or nothing", () => {
    expect(samplingText({ inspect: 1, of_every: 10 })).toBe("1 of every 10 pieces");
    expect(samplingText(null)).toBeNull();
  });
});

describe("customerText", () => {
  it("says whether the customer sees the step", () => {
    expect(customerText({ visible: false })).toBe("Nothing");
    expect(customerText({ visible: true, name: "Casting", email: true })).toBe("“Casting”, with an email when it’s done");
    expect(customerText({ visible: true, name: "Casting", email: false })).toBe("“Casting”");
  });
});

describe("minutesText", () => {
  it("says the minutes a piece, or that none are set", () => {
    expect(minutesText("45")).toBe("45 minutes a piece");
    expect(minutesText("1")).toBe("1 minute a piece");
    expect(minutesText(null)).toBe("Not set");
  });
});

describe("drag words", () => {
  it("name the step and its place, never its key", () => {
    expect(pickedUpWords("Final QC", 2, 4)).toBe("Picked up Final QC, step 3 of 4.");
    expect(overWords("Final QC", "Packing", 3)).toBe("Final QC is over Packing, step 4.");
    expect(overWords("Final QC", null, 0)).toBe("Final QC is not over a step.");
    expect(droppedWords("Final QC", 3)).toBe("Final QC moved to step 4.");
    expect(droppedWords("Final QC", null)).toBe("Final QC put back.");
    expect(cancelledWords("Final QC")).toBe("Final QC put back.");
  });
});

describe("changesText", () => {
  it("counts the changes", () => {
    expect(changesText(1)).toBe("1 unsaved change");
    expect(changesText(2)).toBe("2 unsaved changes");
  });
});

const use = (workflow: string, stepName: string) => ({
  workflow: { id: `w-${workflow}`, name: workflow },
  step: { key: stepName.toLowerCase().replace(/ /g, "_"), name: stepName },
});

const usage = (over: Partial<StepTypeUsage> = {}): StepTypeUsage => ({
  workflows: [],
  step_types: [],
  defects: [],
  ...over,
});

describe("stepUsedIn", () => {
  it("lists the workflows and says where a workflow calls the step something else", () => {
    const result = stepUsedIn(usage({ workflows: [use("Cast metal parts", "Final QC"), use("Printed parts", "Inspection")] }), "Final QC");
    expect(result.line).toBe("Cast metal parts, Printed parts");
    expect(result.renamed).toEqual(["Called “Inspection” in Printed parts"]);
  });

  it("lists each workflow once", () => {
    const result = stepUsedIn(usage({ workflows: [use("Cast metal parts", "Plating"), use("Cast metal parts", "Plating")] }), "Plating");
    expect(result.line).toBe("Cast metal parts");
    expect(result.renamed).toEqual([]);
  });

  it("is null when no workflow uses the step, even if a default sends a rework to it", () => {
    expect(stepUsedIn(usage({ step_types: [{ id: "t1", key: "casting", name: "Casting" }] }), "Print").line).toBeNull();
    expect(stepUsedIn(usage(), "Engraving")).toEqual({ line: null, renamed: [] });
  });

  it("matches the step's name to the list's name exactly, case and all", () => {
    expect(stepUsedIn(usage({ workflows: [use("Printed parts", "final qc")] }), "Final QC").renamed).toEqual([
      "Called “final qc” in Printed parts",
    ]);
  });
});

describe("defectUsedIn", () => {
  it("groups a defect's steps by workflow", () => {
    expect(defectUsedIn({ workflows: [use("Cast metal parts", "Casting"), use("Cast metal parts", "Final QC")], step_types: [] })).toBe(
      "Casting and Final QC in Cast metal parts",
    );
    expect(defectUsedIn({ workflows: [use("Cast metal parts", "Final QC"), use("Printed parts", "Polishing")], step_types: [] })).toBe(
      "Final QC in Cast metal parts, Polishing in Printed parts",
    );
  });

  it("adds the step types that have it as a usual defect, after the workflow parts", () => {
    expect(
      defectUsedIn({ workflows: [use("Cast metal parts", "Final QC")], step_types: [{ id: "t1", key: "casting", name: "Casting" }] }),
    ).toBe("Final QC in Cast metal parts, Casting (usual)");
    expect(defectUsedIn({ workflows: [], step_types: [{ id: "t1", key: "casting", name: "Casting" }] })).toBe("Casting (usual)");
  });

  it("is null when no step has it", () => {
    expect(defectUsedIn({ workflows: [], step_types: [] })).toBeNull();
  });
});

describe("inUseText", () => {
  it("names the workflows, then what to do", () => {
    const tail = " Change those first, then turn it off.";
    expect(inUseText(usage({ workflows: [use("Cast metal parts", "Casting")] }))).toBe(`Used in Cast metal parts.${tail}`);
    expect(inUseText(usage({ workflows: [use("Cast metal parts", "Casting"), use("Printed parts", "Print")] }))).toBe(
      `Used in Cast metal parts and Printed parts.${tail}`,
    );
  });
});

describe("skillText", () => {
  const skills = new Map<string, WorkflowSkill>([
    ["s1", { id: "s1", name: "Casting certified", archived: false, used_by: { step_types: [] } }],
    ["s2", { id: "s2", name: "Hand polishing", archived: true, used_by: { step_types: [] } }],
  ]);

  it("says Anyone, or what the step requires", () => {
    expect(skillText(null, skills)).toBe("Anyone");
    expect(skillText("s1", skills)).toBe("Requires Casting certified");
  });

  it("says when the skill is archived", () => {
    expect(skillText("s2", skills)).toBe("Requires Hand polishing, which is archived: only the owner can pass pieces here.");
  });

  it("says when the skill isn't listed at all", () => {
    expect(skillText("gone", skills)).toBe("Requires a skill that’s no longer listed");
  });
});

describe("defectOutcomeText", () => {
  it("words a rework, a scrap and a continue", () => {
    expect(defectOutcomeText({ outcome: "rework", rework_to_step_type: null })).toBe("Rework at this step");
    expect(defectOutcomeText({ outcome: "rework", rework_to_step_type: { name: "Casting", active: true } })).toBe("Rework at Casting");
    expect(defectOutcomeText({ outcome: "scrap", rework_to_step_type: null })).toBe("Scrap");
    expect(defectOutcomeText({ outcome: "continue", rework_to_step_type: null })).toBe("Continue");
  });

  it("marks a turned-off rework step with (off)", () => {
    expect(defectOutcomeText({ outcome: "rework", rework_to_step_type: { name: "Casting", active: false } })).toBe("Rework at Casting (off)");
  });
});

describe("sectionTitle and checkKindText", () => {
  it("title the sections", () => {
    expect(sectionTitle("checks")).toBe("Checks");
    expect(sectionTitle("failing")).toBe("When a piece fails");
    expect(sectionTitle("evidence")).toBe("Photos, comments and sampling");
    expect(sectionTitle("skill")).toBe("Who may do it");
    expect(sectionTitle("customer")).toBe("Customer and timing");
  });

  it("name the kinds of check", () => {
    expect(checkKindText("choice")).toBe("Pick one");
    expect(checkKindText("yes_no")).toBe("Yes/No");
    expect(checkKindText("number")).toBe("A number");
    expect(checkKindText("text")).toBe("Text");
  });
});
