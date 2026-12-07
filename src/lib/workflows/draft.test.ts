import { describe, expect, it } from "vitest";

import type { StepTypeRef, WorkflowDetail } from "@/lib/api/schema-types";

import { GOLD_ID, POLISHED_ID, SILVER_ID } from "../../../test/fake-erp-api/catalog";
import { STEPS, WORKFLOW } from "../../../test/fake-erp-api/production";
import { EMPTY_RULES, rulesOf } from "./rules";
import type { StepRules } from "./rules";
import {
  added,
  changeText,
  draftFrom,
  moved,
  newStepKey,
  payoutKey,
  problems,
  stepsBody,
  stepsOf,
  undoLast,
  withChange,
  without,
} from "./draft";
import type { Change, Draft } from "./draft";

function detail(steps = STEPS, payout: string | null = "finish"): WorkflowDetail {
  return {
    id: WORKFLOW.id,
    key: "standard",
    name: WORKFLOW.name,
    current_version: { workflow_id: WORKFLOW.id, number: 1, created_at: "2026-11-01T09:00:00.000Z", steps, payout_step: payout },
  } as WorkflowDetail;
}

const ENGRAVING: StepTypeRef = { id: "11111111-1111-4111-8111-111111111111", key: "engraving", name: "Engraving", description: null, priced: false };

const add: Change = { kind: "add", key: "engraving", stepType: ENGRAVING, doneBy: "workspace", rules: structuredClone(EMPTY_RULES), notes: [] };

const keys = (draft: Draft) => stepsOf(draft).map((step) => step.key);

function edited(...changes: Change[]): Draft {
  return changes.reduce(withChange, draftFrom(detail()));
}

describe("draftFrom and stepsOf", () => {
  it("starts with the saved steps, the payout step and the version", () => {
    const draft = draftFrom(detail());
    expect(keys(draft)).toEqual(["print", "finish", "final_qc", "packing"]);
    expect(draft.payoutStep).toBe("finish");
    expect(draft.basedOn).toBe(1);
    expect(draft.changes).toEqual([]);
  });

  it("is empty for a workflow with no version", () => {
    const draft = draftFrom({ id: WORKFLOW.id, key: "x", name: "X", current_version: null } as WorkflowDetail);
    expect(draft).toMatchObject({ base: [], payoutStep: null, basedOn: null });
  });

  it("clamps a move past either end", () => {
    expect(keys(edited({ kind: "move", key: "print", to: 99 }))).toEqual(["finish", "final_qc", "packing", "print"]);
    expect(keys(edited({ kind: "move", key: "packing", to: -3 }))).toEqual(["packing", "print", "finish", "final_qc"]);
  });
});

describe("problems", () => {
  it("names the rework that now points forward", () => {
    const draft = edited({ kind: "move", key: "finish", to: 2 });
    expect(keys(draft)).toEqual(["print", "final_qc", "finish", "packing"]);
    expect(moved(draft)).toEqual(new Set(["finish", "final_qc"]));
    expect(problems(draft)).toEqual([
      { stepKey: "final_qc", kind: "rework_later", text: "Porosity goes back to Finish, which now comes after it.", section: "failing", cause: 0 },
    ]);
  });

  it("never counts a step that sends pieces back to itself", () => {
    expect(problems(edited({ kind: "rename", key: "finish", name: "Finishing" }))).toEqual([]);
  });

  it("explains a removed rework target and a removed payout step", () => {
    const list = problems(edited({ kind: "remove", key: "finish" }));
    expect(list).toContainEqual({
      stepKey: "final_qc",
      kind: "rework_gone",
      text: "Porosity goes back to Finish, which isn't in the workflow anymore.",
      section: "failing",
      cause: 0,
    });
    expect(list).toContainEqual({
      stepKey: null,
      kind: "payout_gone",
      text: "Partners were paid when Finish passed, and it’s gone from the workflow.",
      section: null,
      cause: 0,
    });
  });

  it("says Failed pieces when no defect sends them back", () => {
    const steps = STEPS.map((step) => (step.key === "final_qc" ? { ...step, defects: [] } : step));
    const draft = withChange(draftFrom(detail(steps)), { kind: "move", key: "finish", to: 2 });
    expect(problems(draft).map((p) => p.text)).toEqual(["Failed pieces go back to Finish, which now comes after it."]);
  });

  it("stops a payout step from becoming in-house", () => {
    expect(problems(edited({ kind: "who", key: "finish", doneBy: "workspace" }))).toEqual([
      { stepKey: "finish", kind: "payout_in_house", text: "Partners are paid when Finish passes, so it has to stay a partner step.", section: null, cause: 0 },
    ]);
  });

  it("stops a step that requires a skill from becoming a partner step", () => {
    const steps = STEPS.map((step) => (step.key === "final_qc" ? { ...step, required_skill_id: "22222222-2222-4222-8222-222222222222" } : step));
    const draft = withChange(draftFrom(detail(steps)), { kind: "who", key: "final_qc", doneBy: "partner" });
    expect(problems(draft)).toEqual([
      { stepKey: "final_qc", kind: "skill_on_partner", text: "Only in-house steps can require a skill, and this one does.", section: "skill", cause: 0 },
    ]);
  });

  it("names the change that caused it, and undoing that one keeps the others", () => {
    const draft = edited(add, { kind: "move", key: "finish", to: 2 });
    expect(problems(draft)[0]?.cause).toBe(1);

    const withoutMove = without(draft, 1);
    expect(keys(withoutMove)).toContain("engraving");
    expect(problems(withoutMove)).toEqual([]);

    const withoutAdd = without(draft, 0);
    expect(keys(withoutAdd)).not.toContain("engraving");
    expect(withoutAdd.changes).toHaveLength(1);
    expect(keys(withoutAdd)).toEqual(["print", "final_qc", "finish", "packing"]);
  });

  it("points at the change that brought a problem back, so undoing it clears it", () => {
    const down: Change = { kind: "move", key: "finish", to: 2 };
    const up: Change = { kind: "move", key: "finish", to: 1 };
    // The added step keeps Move down then Move up from adding up to nothing, so those two changes stay.
    const draft = edited(add, down, up, down);
    expect(problems(draft)).toHaveLength(1);
    expect(problems(draft)[0]?.cause).toBe(3);

    const undone = without(draft, 3);
    expect(undone.changes).toHaveLength(3);
    expect(problems(undone)).toEqual([]);
  });

  it("points at the first change when the problem stayed through later ones", () => {
    const draft = edited({ kind: "move", key: "finish", to: 2 }, { kind: "rename", key: "packing", name: "Pack" });
    expect(problems(draft)[0]?.cause).toBe(0);
  });
});

describe("undoing a change a later one depends on", () => {
  it("drops the dependent change silently", () => {
    const draft = edited(add, { kind: "rename", key: "engraving", name: "Hand engraving" });
    expect(stepsOf(draft).find((s) => s.key === "engraving")?.name).toBe("Hand engraving");

    const withoutAdd = without(draft, 0);
    expect(keys(withoutAdd)).toEqual(["print", "finish", "final_qc", "packing"]);
    expect(withoutAdd.changes).toHaveLength(0);
  });

  it("undoLast twice returns to the base", () => {
    const draft = undoLast(undoLast(edited(add, { kind: "rename", key: "engraving", name: "Hand engraving" })));
    expect(draft.changes).toEqual([]);
    expect(stepsOf(draft)).toEqual(draft.base);
  });
});

describe("changes that add up to nothing", () => {
  const down: Change = { kind: "move", key: "finish", to: 2 };
  const up: Change = { kind: "move", key: "finish", to: 1 };

  it("drops Move down then Move up, so nothing is left to save", () => {
    const draft = edited(down, up);
    expect(draft.changes).toEqual([]);
    expect(stepsOf(draft)).toEqual(draft.base);
  });

  it("drops a step added then removed, and a rename back to the saved name", () => {
    expect(edited(add, { kind: "remove", key: "engraving" }).changes).toEqual([]);
    expect(edited({ kind: "rename", key: "print", name: "Printing" }, { kind: "rename", key: "print", name: "Print" }).changes).toEqual([]);
  });

  it("keeps changes that still differ from the saved version", () => {
    expect(edited(down, { kind: "rename", key: "packing", name: "Pack" }, up).changes).toHaveLength(3);
  });

  it("drops what's left when undoing one change leaves nothing different", () => {
    const draft = edited(down, { kind: "rename", key: "packing", name: "Pack" }, up);
    expect(without(draft, 1).changes).toEqual([]);
    expect(undoLast(edited(down, up, { kind: "rename", key: "packing", name: "Pack" })).changes).toEqual([]);
  });

  it("doesn't call a removed step brought back under its key unchanged: its saved rules are gone", () => {
    const packing = draftFrom(detail()).base.find((step) => step.key === "packing")!;
    const back: Change = { kind: "add", key: "packing", stepType: packing.stepType, doneBy: packing.doneBy, rules: structuredClone(EMPTY_RULES), notes: [] };
    expect(edited({ kind: "remove", key: "packing" }, back).changes).toHaveLength(2);
  });
});

describe("moved, added and payoutKey", () => {
  it("lists an added step as added, not moved", () => {
    const draft = edited(add);
    expect(added(draft)).toEqual(new Set(["engraving"]));
    expect(moved(draft)).toEqual(new Set());
  });

  it("does not call the steps after a removed one moved", () => {
    expect(moved(edited({ kind: "remove", key: "print" }))).toEqual(new Set());
  });

  it("gives the payout step only while it is a partner step", () => {
    expect(payoutKey(edited())).toBe("finish");
    expect(payoutKey(edited({ kind: "who", key: "finish", doneBy: "workspace" }))).toBeNull();
    expect(payoutKey(edited({ kind: "remove", key: "finish" }))).toBeNull();
  });
});

describe("stepsBody", () => {
  it("sends every saved field back for an unchanged draft", () => {
    const body = stepsBody(edited());
    expect(body.payout_step).toBe("finish");
    expect(body.based_on_version).toBe(1);
    expect(body.steps.map((s) => s.done_by)).toEqual(["workspace", "partner", "workspace", "workspace"]);

    const finish = STEPS[1]!;
    expect(body.steps[1]).toEqual({
      key: "finish",
      name: "Finish",
      step_type_id: finish.step_type.id,
      runs: { when: "always" },
      checklist: finish.checklist,
      defects: [{ defect_id: finish.defects[0]!.defect_id, outcome: "rework", rework_to: "finish" }],
      rework_targets: ["finish"],
      pass: finish.pass,
      fail: finish.fail,
      // A step's SOP is read from `sop`, which the fake only gains in Task 3; until then it counts as none.
      sop_file_version_id: finish.sop?.file_version_id ?? null,
      expected_minutes: null,
      customer: { visible: false },
      done_by: "partner",
      required_skill_id: null,
      sampling: null,
    });
  });

  it("leaves rework_to out when a defect has none", () => {
    const steps = STEPS.map((step) =>
      step.key === "finish" ? { ...step, defects: [{ ...step.defects[0]!, outcome: "continue" as const, rework_to: null }] } : step,
    );
    const body = stepsBody(withChange(draftFrom(detail(steps)), { kind: "rename", key: "print", name: "Printing" }));
    expect(body.steps[1]!.defects).toEqual([{ defect_id: steps[1]!.defects[0]!.defect_id, outcome: "continue" }]);
  });

  it("takes the name and who from the draft, not the saved step", () => {
    const body = stepsBody(edited({ kind: "rename", key: "print", name: "Printing" }, { kind: "who", key: "print", doneBy: "partner" }));
    expect(body.steps[0]).toMatchObject({ key: "print", name: "Printing", done_by: "partner" });
  });

  it("sends a new step with its name, type and who, and empty rules", () => {
    const body = stepsBody(edited(add));
    expect(body.steps).toHaveLength(5);
    expect(body.steps[4]).toEqual({
      key: "engraving",
      name: "Engraving",
      step_type_id: ENGRAVING.id,
      runs: { when: "always" },
      checklist: [],
      defects: [],
      rework_targets: [],
      pass: { min_photos: 0, comment_required: false },
      fail: { min_photos: 0, comment_required: false },
      sop_file_version_id: null,
      expected_minutes: null,
      customer: { visible: false },
      done_by: "workspace",
      required_skill_id: null,
      sampling: null,
    });
  });

  it("sends no payout step and a null version for a workflow with none", () => {
    const draft = withChange(draftFrom({ id: WORKFLOW.id, key: "x", name: "X", current_version: null } as WorkflowDetail), add);
    const body = stepsBody(draft);
    expect(body.based_on_version).toBeNull();
    expect("payout_step" in body).toBe(false);
  });
});

describe("when a step runs", () => {
  const SILVER = { id: SILVER_ID, name: "Silver 925" };
  const GOLD = { id: GOLD_ID, name: "Gold 18k" };
  const only = (...values: { id: string; name: string }[]): Change => ({ kind: "runs", key: "finish", runs: { when: "chosen", values } });
  const finish = (draft: Draft) => stepsOf(draft).find((step) => step.key === "finish")!;

  it("starts from the saved rule, and a new step runs always", () => {
    expect(finish(edited()).runs).toEqual({ when: "always" });
    const saved = STEPS.map((step) =>
      step.key === "finish" ? { ...step, runs: { when: "not_chosen" as const, option_values: [{ id: POLISHED_ID, key: "polished", name: "Polished", option: { id: "g", key: "finish", name: "Finish" } }] } } : step,
    );
    expect(finish(draftFrom(detail(saved))).runs).toEqual({ when: "not_chosen", values: [{ id: POLISHED_ID, name: "Polished" }] });
    expect(stepsOf(edited(add)).find((step) => step.key === "engraving")!.runs).toEqual({ when: "always" });
  });

  it("counts a change, words it, and leaves 0 changes when it is set back", () => {
    const draft = edited(only(SILVER));
    expect(draft.changes).toHaveLength(1);
    expect(finish(draft).runs).toEqual({ when: "chosen", values: [SILVER] });
    expect(changeText(draft.changes[0]!, stepsOf(draft))).toBe("Finish: when it runs changed");

    const back = withChange(draft, { kind: "runs", key: "finish", runs: { when: "always" } });
    expect(back.changes).toEqual([]);
    expect(undoLast(draft).changes).toEqual([]);
  });

  it("takes the same values in another order as the same rule", () => {
    const saved = STEPS.map((step) =>
      step.key === "finish"
        ? {
            ...step,
            runs: {
              when: "chosen" as const,
              option_values: [SILVER, GOLD].map((value) => ({ ...value, key: value.id, option: { id: "g", key: "metal", name: "Material" } })),
            },
          }
        : step,
    );
    const draft = withChange(draftFrom(detail(saved)), only(GOLD, SILVER));
    expect(draft.changes).toEqual([]);
  });

  it("sends the rule with the option value ids, and Always as it is", () => {
    const body = stepsBody(edited(only(SILVER, GOLD)));
    expect(body.steps[1]!.runs).toEqual({ when: "chosen", option_value_ids: [SILVER_ID, GOLD_ID] });
    expect(body.steps[0]!.runs).toEqual({ when: "always" });
  });
});

const SURFACE = { key: "surface", label: "Surface", kind: "yes_no", required: true, passing_answer: true } as const;

const finalQc = (draft: Draft) => stepsOf(draft).find((step) => step.key === "final_qc")!;

describe("a step's rules", () => {
  it("replaces only the checklist in a checks change, names it, and undoes to nothing", () => {
    const draft = edited({ kind: "section", key: "final_qc", section: "checks", value: { checklist: [SURFACE] } });
    const saved = STEPS[2]!;
    expect(finalQc(draft).rules.checklist).toEqual([SURFACE]);
    expect(finalQc(draft).rules.defects).toEqual(saved.defects.map(({ defect_id, name, outcome, rework_to }) => ({ defect_id, name, outcome, rework_to })));
    expect(finalQc(draft).rules.fail).toEqual(saved.fail);
    expect(draft.changes).toHaveLength(1);
    expect(changeText(draft.changes[0]!, stepsOf(draft))).toBe("Final QC: checks changed");

    const undone = undoLast(draft);
    expect(undone.changes).toEqual([]);
    expect(finalQc(undone).rules).toEqual(rulesOf(saved));
  });

  it("settles a section changed and changed back to 0 changes", () => {
    const draft = edited(
      { kind: "section", key: "final_qc", section: "checks", value: { checklist: [SURFACE] } },
      { kind: "section", key: "final_qc", section: "checks", value: { checklist: [] } },
    );
    expect(draft.changes).toEqual([]);
  });

  it("leaves 0 changes when a section is saved exactly as it was", () => {
    const saved = STEPS[1]!;
    const draft = edited({ kind: "section", key: "finish", section: "checks", value: { checklist: saved.checklist.map((item) => ({ ...item })) } });
    expect(draft.changes).toEqual([]);
  });

  it("words each section's change after its title", () => {
    const steps = stepsOf(edited());
    expect(changeText({ kind: "section", key: "packing", section: "skill", value: { required_skill_id: null } }, steps)).toBe("Packing: who may do it changed");
    expect(changeText({ kind: "payout", key: "finish" }, steps)).toBe("Finish: partners paid here");
  });

  it("flags a defect sent back to a step after it, in When a piece fails", () => {
    const porosity = STEPS[2]!.defects[0]!;
    const draft = edited({
      kind: "section",
      key: "final_qc",
      section: "failing",
      value: {
        defects: [{ defect_id: porosity.defect_id, name: porosity.name, outcome: "rework", rework_to: "packing" }],
        rework_targets: ["finish", "packing"],
      },
    });
    expect(problems(draft)).toEqual([
      { stepKey: "final_qc", kind: "rework_later", text: "Porosity goes back to Packing, which now comes after it.", section: "failing", cause: 0 },
    ]);
  });

  it("flags a defect whose rework step the step doesn't allow", () => {
    const steps = STEPS.map((step) => (step.key === "final_qc" ? { ...step, rework_targets: [] } : step));
    expect(problems(draftFrom(detail(steps)))).toEqual([
      { stepKey: "final_qc", kind: "rework_target_missing", text: "Porosity goes back to Finish, which this step doesn't allow.", section: "failing", cause: 0 },
    ]);
  });

  it("moves who is paid to the chosen step, and flags it when that step turns in-house", () => {
    const toPrint = edited({ kind: "who", key: "print", doneBy: "partner" }, { kind: "payout", key: "print" });
    expect(payoutKey(toPrint)).toBe("print");
    expect(stepsBody(toPrint).payout_step).toBe("print");
    expect(problems(toPrint)).toEqual([]);

    const inHouse = withChange(toPrint, { kind: "who", key: "print", doneBy: "workspace" });
    expect(payoutKey(inHouse)).toBeNull();
    expect(problems(inHouse)).toEqual([
      { stepKey: "print", kind: "payout_in_house", text: "Partners are paid when Print passes, so it has to stay a partner step.", section: null, cause: 2 },
    ]);
  });

  it("settles choosing the saved payout step again to 0 changes", () => {
    expect(edited({ kind: "payout", key: "print" }, { kind: "payout", key: "finish" }).changes).toEqual([]);
  });

  it("settles choosing the default payout step of a version that names none", () => {
    // The version names no payout step, so erp-api pays at the last partner step: Finish.
    const saved = draftFrom(detail(STEPS, null));
    expect(withChange(saved, { kind: "payout", key: "finish" }).changes).toEqual([]);

    // Another step is a real change, and choosing the default again settles back to 0.
    expect(withChange(saved, { kind: "payout", key: "print" }).changes).toHaveLength(1);
    expect(withChange(withChange(saved, { kind: "payout", key: "print" }), { kind: "payout", key: "finish" }).changes).toEqual([]);
  });

  it("gives an added step its own empty rules, and sends a section change on it", () => {
    const draft = edited(add);
    const engraving = stepsOf(draft).find((step) => step.key === "engraving")!;
    expect(engraving.rules).toEqual(EMPTY_RULES);
    expect(engraving.rules.checklist).not.toBe(EMPTY_RULES.checklist);

    const evidence = { pass: { min_photos: 2, comment_required: true }, fail: { min_photos: 0, comment_required: false }, sampling: { inspect: 1, of_every: 10 } };
    const body = stepsBody(withChange(draft, { kind: "section", key: "engraving", section: "evidence", value: evidence }));
    expect(body.steps[4]).toMatchObject(evidence);
    expect(EMPTY_RULES.pass.min_photos).toBe(0);
    expect(EMPTY_RULES.sampling).toBeNull();
  });

  it("keeps a turned-off defect and an archived skill through an unrelated edit, and brings them back on Undo", () => {
    const archivedSkill = "33333333-3333-4333-8333-333333333333";
    const oldCrack = { ...STEPS[2]!.defects[0]!, defect_id: "44444444-4444-4444-8444-444444444444", key: "old_crack", name: "Old crack", outcome: "continue" as const, rework_to: null };
    const steps = STEPS.map((step) => (step.key === "final_qc" ? { ...step, defects: [...step.defects, oldCrack], required_skill_id: archivedSkill } : step));
    const draft = withChange(draftFrom(detail(steps)), { kind: "section", key: "final_qc", section: "checks", value: { checklist: [SURFACE] } });

    const sent = stepsBody(draft).steps[2]!;
    expect(sent.required_skill_id).toBe(archivedSkill);
    expect(sent.defects).toContainEqual({ defect_id: oldCrack.defect_id, outcome: "continue" });

    const porosity = steps[2]!.defects[0]!;
    const removed = withChange(draft, {
      kind: "section",
      key: "final_qc",
      section: "failing",
      value: {
        defects: [{ defect_id: porosity.defect_id, name: porosity.name, outcome: porosity.outcome, rework_to: porosity.rework_to }],
        rework_targets: ["finish"],
      },
    });
    expect(stepsBody(removed).steps[2]!.defects).toEqual([{ defect_id: porosity.defect_id, outcome: "rework", rework_to: "finish" }]);
    expect(stepsBody(undoLast(removed)).steps[2]!.defects).toContainEqual({ defect_id: oldCrack.defect_id, outcome: "continue" });
  });

  it("sends an unchanged draft as the saved steps, plus each step's SOP version", () => {
    const body = stepsBody(edited());
    expect(body.steps).toEqual(
      STEPS.map((step) => ({
        key: step.key,
        name: step.name,
        step_type_id: step.step_type.id,
        checklist: step.checklist,
        defects: step.defects.map((defect) => ({
          defect_id: defect.defect_id,
          outcome: defect.outcome,
          ...(defect.rework_to === null ? {} : { rework_to: defect.rework_to }),
        })),
        rework_targets: step.rework_targets,
        pass: step.pass,
        fail: step.fail,
        sop_file_version_id: step.sop?.file_version_id ?? null,
        expected_minutes: step.expected_minutes,
        customer: step.customer,
        done_by: step.done_by,
        required_skill_id: step.required_skill_id,
        sampling: step.sampling,
        // Every save sends each step's rule (plan decision 2); the fixture's steps all run always.
        runs: { when: "always" },
      })),
    );
  });
});

describe("an add that carries the step type's usual settings", () => {
  const copied: StepRules = {
    ...structuredClone(EMPTY_RULES),
    checklist: [SURFACE],
    defects: [{ defect_id: "55555555-5555-4555-8555-555555555555", name: "Scratch", outcome: "rework", rework_to: "engraving" }],
    rework_targets: ["engraving"],
    pass: { min_photos: 1, comment_required: true },
    sop: { file_id: "f1", file_version_id: "66666666-6666-4666-8666-666666666666", name: "How to engrave", unsaved: true },
  };
  const withCopy: Change = { kind: "add", key: "engraving", stepType: ENGRAVING, doneBy: "workspace", rules: copied, notes: ["Porosity is turned off, so it wasn't added."] };
  const engraving = (draft: Draft) => stepsOf(draft).find((step) => step.key === "engraving")!;

  it("shows the copied rules and notes on the step", () => {
    const step = engraving(edited(withCopy));
    expect(step.rules).toEqual(copied);
    expect(step.notes).toEqual(["Porosity is turned off, so it wasn't added."]);
  });

  it("sends the copied checklist, defects, rework targets and SOP version", () => {
    const sent = stepsBody(edited(withCopy)).steps[4]!;
    expect(sent).toMatchObject({
      key: "engraving",
      checklist: [SURFACE],
      defects: [{ defect_id: "55555555-5555-4555-8555-555555555555", outcome: "rework", rework_to: "engraving" }],
      rework_targets: ["engraving"],
      pass: { min_photos: 1, comment_required: true },
      sop_file_version_id: "66666666-6666-4666-8666-666666666666",
    });
    // A new step runs always, and every save sends each step's rule (plan decision 2).
    expect(sent.runs).toEqual({ when: "always" });
  });

  it("is one change, and Undo takes the step, its rules and its notes away", () => {
    const draft = edited(withCopy);
    expect(draft.changes).toHaveLength(1);
    const undone = undoLast(draft);
    expect(undone.changes).toEqual([]);
    expect(keys(undone)).toEqual(["print", "finish", "final_qc", "packing"]);
    expect(stepsOf(undone).every((step) => step.notes.length === 0)).toBe(true);
    expect(stepsBody(undone).steps.some((step) => step.key === "engraving")).toBe(false);
  });

  it("gives two adds of the same step type their own rules", () => {
    const second: Change = { ...withCopy, key: "engraving_2" };
    const draft = edited(withCopy, second, { kind: "section", key: "engraving", section: "checks", value: { checklist: [] } });
    const steps = stepsOf(draft);
    expect(steps.find((step) => step.key === "engraving")!.rules.checklist).toEqual([]);
    expect(steps.find((step) => step.key === "engraving_2")!.rules.checklist).toEqual([SURFACE]);
    expect(copied.checklist).toEqual([SURFACE]);
    expect(steps.find((step) => step.key === "engraving_2")!.rules).not.toBe(copied);
  });

  it("gives a saved step no notes", () => {
    expect(stepsOf(edited()).every((step) => step.notes.length === 0)).toBe(true);
  });
});

describe("newStepKey", () => {
  it("uses the type's key, then numbers it", () => {
    expect(newStepKey("polishing", new Set())).toBe("polishing");
    expect(newStepKey("polishing", new Set(["polishing"]))).toBe("polishing_2");
    expect(newStepKey("polishing", new Set(["polishing", "polishing_2"]))).toBe("polishing_3");
  });

  it("stays within 64 characters when a long key clashes", () => {
    const long = `a${"b".repeat(63)}`;
    const key = newStepKey(long, new Set([long]));
    expect(key.length).toBeLessThanOrEqual(64);
    expect(key).toMatch(/_2$/);
  });
});
