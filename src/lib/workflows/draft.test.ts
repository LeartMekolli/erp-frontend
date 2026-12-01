import { describe, expect, it } from "vitest";

import type { WorkflowDetail, WorkflowStepType } from "@/lib/api/schema-types";

import { STEPS, WORKFLOW } from "../../../test/fake-erp-api/production";
import {
  added,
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

const ENGRAVING: WorkflowStepType = { id: "11111111-1111-4111-8111-111111111111", key: "engraving", name: "Engraving", priced: false };

const add: Change = { kind: "add", key: "engraving", stepType: ENGRAVING, doneBy: "workspace" };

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
      { stepKey: "final_qc", kind: "rework_later", text: "Porosity goes back to Finish, which now comes after it.", cause: 0 },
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
      cause: 0,
    });
    expect(list).toContainEqual({
      stepKey: null,
      kind: "payout_gone",
      text: "Partners were paid when Finish passed, and it’s gone from the workflow.",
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
      { stepKey: "finish", kind: "payout_in_house", text: "Partners are paid when Finish passes, so it has to stay a partner step.", cause: 0 },
    ]);
  });

  it("stops a step that requires a skill from becoming a partner step", () => {
    const steps = STEPS.map((step) => (step.key === "final_qc" ? { ...step, required_skill_id: "22222222-2222-4222-8222-222222222222" } : step));
    const draft = withChange(draftFrom(detail(steps)), { kind: "who", key: "final_qc", doneBy: "partner" });
    expect(problems(draft)).toEqual([
      { stepKey: "final_qc", kind: "skill_on_partner", text: "Only in-house steps can require a skill, and this one does.", cause: 0 },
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
    const back: Change = { kind: "add", key: "packing", stepType: packing.stepType, doneBy: packing.doneBy };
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
      checklist: finish.checklist,
      defects: [{ defect_id: finish.defects[0]!.defect_id, outcome: "rework", rework_to: "finish" }],
      rework_targets: ["finish"],
      pass: finish.pass,
      fail: finish.fail,
      sop_file_version_id: finish.sop_file_version_id,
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

  it("sends a new step with only its name, type and who", () => {
    const body = stepsBody(edited(add));
    expect(body.steps).toHaveLength(5);
    expect(body.steps[4]).toEqual({ key: "engraving", name: "Engraving", step_type_id: ENGRAVING.id, done_by: "workspace" });
  });

  it("sends no payout step and a null version for a workflow with none", () => {
    const draft = withChange(draftFrom({ id: WORKFLOW.id, key: "x", name: "X", current_version: null } as WorkflowDetail), add);
    const body = stepsBody(draft);
    expect(body.based_on_version).toBeNull();
    expect("payout_step" in body).toBe(false);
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
