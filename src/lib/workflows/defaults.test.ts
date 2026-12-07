import { describe, expect, it } from "vitest";

import type { DefectDetail, StepTypeDetail } from "@/lib/api/schema-types";

import {
  NOTE,
  copyDefect,
  copyStep,
  createStepBody,
  defectBody,
  defectDefaultsOf,
  reworkKeyFor,
  stepDefaultsBody,
  stepDefaultsOf,
} from "./defaults";

const POLISHER = "aaaaaaaa-0000-4000-8000-000000000001";
const SCRATCH = "dddddddd-0000-4000-8000-000000000001";
const POROSITY = "dddddddd-0000-4000-8000-000000000002";
const CASTING = "cccccccc-0000-4000-8000-000000000001";
const POLISHING = "cccccccc-0000-4000-8000-000000000002";
const FILE = "ffffffff-0000-4000-8000-000000000001";
const VERSION = "ffffffff-0000-4000-8000-000000000002";

const CHECKLIST: StepTypeDetail["checklist"] = [
  { key: "surface", label: "Surface smooth", required: true, kind: "yes_no", passing_answer: true },
  { key: "width", label: "Width", required: false, kind: "number", unit: "mm", min: "1", max: "2.5" },
];

function polishing(over: Partial<StepTypeDetail> = {}): StepTypeDetail {
  return {
    id: POLISHING,
    key: "polishing",
    name: "Polishing",
    priced: true,
    active: true,
    description: "Bring the surface to a shine",
    done_by: "workspace",
    required_skill: { id: POLISHER, name: "Polisher", archived: false },
    expected_minutes: "12",
    checklist: CHECKLIST,
    defects: [
      {
        defect: { id: SCRATCH, key: "scratch", name: "Scratch", active: true, description: null },
        outcome: "rework",
        rework_to_step_type: null,
      },
    ],
    pass: { min_photos: 1, comment_required: false },
    fail: { min_photos: 2, comment_required: true },
    customer: { visible: true, name: "Polished", email: true },
    sampling: { inspect: 1, of_every: 5 },
    sop_file_version_id: VERSION,
    sop: { file_id: FILE, file_version_id: VERSION, name: "polishing.pdf" },
    used_by: { workflows: [], partners: [] },
    ...over,
  } as StepTypeDetail;
}

function withPorosity(target: { active: boolean } | null, defectActive = true): StepTypeDetail {
  return polishing({
    defects: [
      {
        defect: { id: POROSITY, key: "porosity", name: "Porosity", active: defectActive, description: null },
        outcome: "rework",
        rework_to_step_type: target === null ? null : { id: CASTING, key: "casting", name: "Casting", active: target.active },
      },
    ],
  });
}

const HERE = "polishing";

describe("reworkKeyFor", () => {
  const casting = { id: CASTING, name: "Casting", active: true };

  it("is this step when no step is named", () => {
    expect(reworkKeyFor(null, { key: HERE, index: 0 }, [{ key: HERE, stepTypeId: POLISHING }])).toEqual({ key: HERE, fellBack: null });
  });

  it("is the closest step of that type at or before this one", () => {
    const steps = [
      { key: "casting", stepTypeId: CASTING },
      { key: "print", stepTypeId: "x" },
      { key: "casting_2", stepTypeId: CASTING },
      { key: HERE, stepTypeId: POLISHING },
      { key: "casting_3", stepTypeId: CASTING },
    ];
    expect(reworkKeyFor(casting, { key: HERE, index: 3 }, steps)).toEqual({ key: "casting_2", fellBack: null });
  });

  it("falls back to this step when the type isn't earlier, or is off", () => {
    const steps = [
      { key: HERE, stepTypeId: POLISHING },
      { key: "casting", stepTypeId: CASTING },
    ];
    expect(reworkKeyFor(casting, { key: HERE, index: 0 }, steps)).toEqual({ key: HERE, fellBack: "later" });
    expect(reworkKeyFor({ ...casting, active: false }, { key: HERE, index: 1 }, steps)).toEqual({ key: HERE, fellBack: "off" });
  });
});

describe("copyDefect", () => {
  it("keeps a scrap or continue as it is, with no target", () => {
    const defect = { id: SCRATCH, name: "Scratch", active: true, outcome: "scrap" as const, rework_to_step_type: null };
    expect(copyDefect(defect, { key: HERE, index: 0 }, [])).toEqual({
      row: { defect_id: SCRATCH, name: "Scratch", outcome: "scrap", rework_to: null },
      target: null,
      note: null,
    });
  });

  it("sends a rework to this step with the note when its step isn't earlier", () => {
    const defect = {
      id: POROSITY,
      name: "Porosity",
      active: true,
      outcome: "rework" as const,
      rework_to_step_type: { id: CASTING, key: "casting", name: "Casting", active: true },
    } satisfies Pick<DefectDetail, "id" | "name" | "active" | "outcome" | "rework_to_step_type">;
    const result = copyDefect(defect, { key: HERE, index: 0 }, [{ key: HERE, stepTypeId: POLISHING }]);
    expect(result.row.rework_to).toBe(HERE);
    expect(result.target).toBe(HERE);
    expect(result.note).toBe(NOTE.reworkNotEarlier("Porosity", "Casting"));
  });
});

describe("copyStep", () => {
  const own = { key: HERE, doneBy: "workspace" as const, before: [] };

  it("copies an in-house step's rules", () => {
    const detail = polishing();
    const copy = copyStep(detail, own);
    expect(copy.doneBy).toBe("workspace");
    expect(copy.rules.checklist).toEqual(CHECKLIST);
    expect(copy.rules.expected_minutes).toBe("12");
    expect(copy.rules.sop).toEqual(detail.sop);
    expect(copy.rules.required_skill_id).toBe(POLISHER);
    expect(copy.rules.defects).toEqual([{ defect_id: SCRATCH, name: "Scratch", outcome: "rework", rework_to: HERE }]);
    expect(copy.rules.rework_targets).toEqual([HERE]);
    expect(copy.rules.pass).toEqual({ min_photos: 1, comment_required: false });
    expect(copy.rules.fail).toEqual({ min_photos: 2, comment_required: true });
    expect(copy.rules.sampling).toEqual({ inspect: 1, of_every: 5 });
    expect(copy.notes).toEqual([]);
  });

  it("copies the customer view as it is", () => {
    expect(copyStep(polishing(), own).rules.customer).toEqual({ visible: true, name: "Polished", email: true });
  });

  it("shares nothing with the detail", () => {
    const detail = polishing();
    const copy = copyStep(detail, own);
    expect(copy.rules.checklist).not.toBe(detail.checklist);
    expect(copy.rules.checklist[0]).not.toBe(detail.checklist[0]);
    expect(copy.rules.pass).not.toBe(detail.pass);
    expect(copy.rules.sop).not.toBe(detail.sop);
  });

  it("leaves the skill out of a partner step, with a note", () => {
    const copy = copyStep(polishing(), { ...own, doneBy: "partner" });
    expect(copy.rules.required_skill_id).toBeNull();
    expect(copy.notes).toEqual(["Polisher wasn't added: partner steps have no skill."]);
  });

  it("leaves an archived skill out, with a note", () => {
    const copy = copyStep(polishing({ required_skill: { id: POLISHER, name: "Polisher", archived: true } }), own);
    expect(copy.rules.required_skill_id).toBeNull();
    expect(copy.notes).toEqual(["The skill Polisher is archived, so it wasn't added."]);
  });

  it("leaves a turned-off defect out, with a note", () => {
    const copy = copyStep(withPorosity(null, false), own);
    expect(copy.rules.defects).toEqual([]);
    expect(copy.rules.rework_targets).toEqual([]);
    expect(copy.notes).toEqual(["Porosity is turned off, so it wasn't added."]);
  });

  it("sends a rework to the closest earlier step of the named type and allows it", () => {
    const before = [
      { key: "casting", stepTypeId: CASTING },
      { key: "print", stepTypeId: "x" },
      { key: "casting_2", stepTypeId: CASTING },
    ];
    const copy = copyStep(withPorosity({ active: true }), { ...own, before });
    expect(copy.rules.defects).toEqual([{ defect_id: POROSITY, name: "Porosity", outcome: "rework", rework_to: "casting_2" }]);
    expect(copy.rules.rework_targets).toEqual(["casting_2"]);
    expect(copy.notes).toEqual([]);
  });

  it("falls back to this step when the named type isn't earlier", () => {
    const copy = copyStep(withPorosity({ active: true }), { ...own, before: [{ key: "print", stepTypeId: "x" }] });
    expect(copy.rules.defects[0]!.rework_to).toBe(HERE);
    expect(copy.rules.rework_targets).toEqual([HERE]);
    expect(copy.notes).toEqual(["Porosity goes back to this step: Casting isn't earlier in this workflow."]);
  });

  it("falls back to this step when the named type is turned off", () => {
    const copy = copyStep(withPorosity({ active: false }), { ...own, before: [{ key: "casting", stepTypeId: CASTING }] });
    expect(copy.rules.defects[0]!.rework_to).toBe(HERE);
    expect(copy.notes).toEqual(["Porosity goes back to this step: Casting is turned off."]);
  });
});

describe("step defaults", () => {
  it("gives the empty new step", () => {
    const state = stepDefaultsOf(null);
    expect(state).toMatchObject({ name: "", description: "", doneBy: "partner", defects: [] });
    expect(state.rules).toMatchObject({ checklist: [], sampling: null, required_skill_id: null, customer: { visible: false }, sop: null });
  });

  it("round-trips every field of a saved step type", () => {
    const detail = polishing();
    expect(stepDefaultsBody(stepDefaultsOf(detail))).toEqual({
      name: "Polishing",
      description: "Bring the surface to a shine",
      done_by: "workspace",
      required_skill_id: POLISHER,
      expected_minutes: "12",
      sop_file_version_id: VERSION,
      checklist: CHECKLIST,
      defects: [{ defect_id: SCRATCH, outcome: "rework", rework_to_step_type_id: null }],
      pass: { min_photos: 1, comment_required: false },
      fail: { min_photos: 2, comment_required: true },
      customer: { visible: true, name: "Polished", email: true },
      sampling: { inspect: 1, of_every: 5 },
    });
  });

  it("keeps a named rework step type", () => {
    const body = stepDefaultsBody(stepDefaultsOf(withPorosity({ active: true })));
    expect(body.defects).toEqual([{ defect_id: POROSITY, outcome: "rework", rework_to_step_type_id: CASTING }]);
  });

  it("trims the name and sends an empty description as null", () => {
    const state = { ...stepDefaultsOf(polishing()), name: "  Polishing  ", description: "   " };
    expect(stepDefaultsBody(state)).toMatchObject({ name: "Polishing", description: null });
  });

  it("sends no SOP for a new step and none when the step has none", () => {
    expect(createStepBody(stepDefaultsOf(polishing()))).not.toHaveProperty("sop_file_version_id");
    expect(stepDefaultsBody(stepDefaultsOf(polishing({ sop: null, sop_file_version_id: null }))).sop_file_version_id).toBeNull();
  });

  it("sends no step to go back to for a scrap", () => {
    const state = stepDefaultsOf(withPorosity({ active: true }));
    state.defects[0]!.outcome = "scrap";
    expect(stepDefaultsBody(state).defects).toEqual([{ defect_id: POROSITY, outcome: "scrap", rework_to_step_type_id: null }]);
  });
});

describe("defect defaults", () => {
  const detail: DefectDetail = {
    id: POROSITY,
    key: "porosity",
    name: "Porosity",
    active: true,
    description: null,
    outcome: "rework",
    rework_to_step_type: { id: CASTING, key: "casting", name: "Casting", active: true },
  };

  it("gives the empty new defect", () => {
    expect(defectDefaultsOf(null)).toEqual({ name: "", description: "", outcome: "rework", reworkToStepTypeId: null });
  });

  it("round-trips a saved defect", () => {
    expect(defectBody(defectDefaultsOf(detail))).toEqual({
      name: "Porosity",
      description: null,
      outcome: "rework",
      rework_to_step_type_id: CASTING,
    });
  });

  it("trims the name and the description", () => {
    expect(defectBody({ name: " Crack ", description: " Hairline ", outcome: "continue", reworkToStepTypeId: null })).toMatchObject({
      name: "Crack",
      description: "Hairline",
    });
  });

  it("always sends no step to go back to for a scrap", () => {
    expect(defectBody({ name: "Crack", description: "", outcome: "scrap", reworkToStepTypeId: CASTING }).rework_to_step_type_id).toBeNull();
  });
});
