import { describe, expect, it } from "vitest";

import type { WorkflowStep } from "@/lib/api/schema-types";

import type { DraftStep } from "./draft";
import { EMPTY_RULES } from "./rules";
import {
  cancelledWords,
  changesText,
  checkText,
  customerText,
  defectText,
  droppedWords,
  evidenceText,
  minutesText,
  overWords,
  pickedUpWords,
  samplingText,
  stepLine,
  usedByText,
  versionText,
} from "./words";

type Check = WorkflowStep["checklist"][number];
type Defect = WorkflowStep["defects"][number];

const step = (doneBy: DraftStep["doneBy"], priced: boolean): DraftStep => ({
  key: "casting",
  name: "Casting",
  stepType: { id: "t1", key: "casting", name: "Casting", priced },
  doneBy,
  rules: structuredClone(EMPTY_RULES),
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
    expect(stepLine(step("partner", true), { paid: false, moved: true })).toBe("Partner · Runs when priced · Moved");
    expect(stepLine(step("workspace", false), { paid: false, moved: false })).toBe("In-house · Always runs");
    expect(stepLine(step("partner", true), { paid: true, moved: true })).toBe(
      "Partner · Runs when priced · Partner paid here · Moved",
    );
  });
});

describe("checkText", () => {
  it("words each kind of check", () => {
    const yesNo: Check = { key: "a", label: "A", required: true, kind: "yes_no", passing_answer: true };
    expect(checkText(yesNo)).toBe("Yes or no; must be yes · Required");
    expect(checkText({ ...yesNo, passing_answer: false })).toBe("Yes or no; must be no · Required");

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
    expect(checkText(choice)).toBe("Smooth or pitted; must be smooth · Required");

    const three: Check = {
      ...choice,
      required: false,
      options: [
        { key: "a", label: "Fine", passing: true },
        { key: "b", label: "Rough", passing: false },
        { key: "c", label: "Polished", passing: true },
      ],
    };
    expect(checkText(three)).toBe("Fine, rough or polished; must be fine or polished · Optional");

    expect(checkText({ key: "n", label: "N", required: false, kind: "text" })).toBe("Text · Optional");
  });

  it("words the range of a number", () => {
    const number: Check = { key: "n", label: "Size", required: false, kind: "number", unit: "mm", min: "2", max: "3" };
    expect(checkText(number)).toBe("Number in mm, 2 to 3 · Optional");
    expect(checkText({ ...number, max: null })).toBe("Number in mm, at least 2 · Optional");
    expect(checkText({ ...number, min: null })).toBe("Number in mm, at most 3 · Optional");
    expect(checkText({ ...number, min: null, max: null, unit: null, required: true })).toBe("Number · Required");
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
    outcome,
    rework_to,
  });

  it("says what happens to the piece", () => {
    expect(defectText(defect("rework", "casting"), "polishing", names)).toBe("Goes back to Casting");
    expect(defectText(defect("rework", "polishing"), "polishing", names)).toBe("Redone at Polishing");
    expect(defectText(defect("scrap", null), "polishing", names)).toBe("Scrapped");
    expect(defectText(defect("continue", null), "polishing", names)).toBe("Carries on");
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
    expect(samplingText({ inspect: 1, of_every: 10 })).toBe("1 in every 10 pieces of a line");
    expect(samplingText(null)).toBeNull();
  });
});

describe("customerText", () => {
  it("says whether the customer sees the step", () => {
    expect(customerText({ visible: false })).toBe("Hidden from the customer");
    expect(customerText({ visible: true, name: "Casting", email: true })).toBe(
      "Shown as “Casting”, with an email when it’s done",
    );
    expect(customerText({ visible: true, name: "Casting", email: false })).toBe("Shown as “Casting”");
  });
});

describe("minutesText", () => {
  it("says the minutes a piece, or that none are set", () => {
    expect(minutesText("45")).toBe("45 min a piece");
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
