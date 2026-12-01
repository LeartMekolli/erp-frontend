import { describe, expect, it } from "vitest";

import type { SetStepsBody, StepInput, WorkflowStep, WorkflowVersion } from "../../src/lib/api/schema-types";

import type { Answer } from "./orders";
import { uuid } from "./orders-seed";
import { CASTING_SKILL_ID, ENGRAVING_SKILL_ID } from "./seed";
import { createWorkflowsStore } from "./workflows";

/** Saturday 28 November 2026, 10:00 UTC. */
const NOW = Date.parse("2026-11-28T10:00:00Z");
const STANDARD_ID = uuid("b2b2b2b2", 1);
const CAST_ID = uuid("b2b2b2b2", 2);
const UNKNOWN_ID = uuid("b2b2b2b2", 99);

type Store = ReturnType<typeof store>;

function store() {
  return createWorkflowsStore(() => NOW);
}

function ok<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`expected a body, got ${answer.status}`);
  return answer.body;
}

/** A refusal's status and the paths it names. */
function refusal(answer: Answer<unknown>) {
  if (answer.ok) throw new Error("expected a refusal");
  return { status: answer.status, paths: (answer.errors ?? []).map((error) => error.path) };
}

/** A saved step as `PUT .../steps` takes it back: what a screen sends when it changes nothing. */
const inputOf = (step: WorkflowStep): StepInput => ({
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
  sop_file_version_id: step.sop_file_version_id,
  expected_minutes: step.expected_minutes,
  customer: step.customer,
  done_by: step.done_by,
  required_skill_id: step.required_skill_id,
  sampling: step.sampling,
});

const currentOf = (s: Store, id = STANDARD_ID): WorkflowVersion => ok(s.get(id)).current_version!;

/** Saves Standard's steps, edited from version 1 unless `extra` says otherwise. */
const save = (s: Store, steps: StepInput[], extra: Partial<SetStepsBody> = {}) =>
  s.setSteps(STANDARD_ID, { steps, payout_step: "finish", based_on_version: 1, ...extra });

/** Saves Cast metal parts' steps edited from `based`. */
const saveCast = (s: Store, steps: StepInput[], based: number | null) => s.setSteps(CAST_ID, { steps, based_on_version: based });

/** A step without the id erp-api gives it again with each version (`toEqual` leaves out what is undefined). */
const withoutId = (step: WorkflowStep) => ({ ...step, id: undefined });

describe("fake erp-api workflows", () => {
  it("lists both workflows by key with the size of their current version and what uses them", () => {
    const { data } = ok(store().list());
    expect(data.map((workflow) => workflow.key)).toEqual(["cast_metal_parts", "standard"]);

    const standard = data.find((workflow) => workflow.key === "standard")!;
    expect(standard).toMatchObject({ id: STANDARD_ID, name: "Standard production", version: 1, steps_count: 4, own_products_count: 0 });
    expect(standard.changed_at).not.toBeNull();
    expect(standard.categories).toMatchObject([{ name: "Printed parts" }]);

    expect(data.find((workflow) => workflow.key === "cast_metal_parts")).toEqual({
      id: CAST_ID,
      key: "cast_metal_parts",
      name: "Cast metal parts",
      version: null,
      steps_count: 0,
      changed_at: null,
      categories: [],
      own_products_count: 0,
    });
  });

  it("answers one workflow with the steps of its current version, or none before the first save", () => {
    const s = store();
    const standard = ok(s.get(STANDARD_ID));
    expect(standard).toMatchObject({ key: "standard", steps_count: 4, categories: [{ name: "Printed parts" }] });
    expect(standard.current_version).toMatchObject({ workflow_id: STANDARD_ID, number: 1, payout_step: "finish" });
    expect(standard.current_version!.steps.map((step) => step.key)).toEqual(["print", "finish", "final_qc", "packing"]);
    // The step types are the ones the list of step types answers, with their pricing as they have it now.
    const types = new Map(ok(s.stepTypes()).data.map((type) => [type.id, type]));
    for (const step of standard.current_version!.steps) expect(step.step_type).toEqual(types.get(step.step_type.id));

    expect(ok(s.get(CAST_ID))).toMatchObject({ current_version: null, steps_count: 0, changed_at: null });
    expect(refusal(s.get(UNKNOWN_ID))).toEqual({ status: 404, paths: [] });
    expect(refusal(s.get("not-a-uuid"))).toEqual({ status: 400, paths: ["id"] });
  });

  it("makes a key from the name and numbers it when it is taken", () => {
    const s = store();
    const first = ok(s.create({ name: "Engraved rings" }));
    expect(first).toMatchObject({ key: "engraved_rings", name: "Engraved rings", version: null, steps_count: 0, changed_at: null, categories: [], own_products_count: 0 });
    expect(ok(s.create({ name: "Engraved rings" })).key).toBe("engraved_rings_2");
    expect(ok(s.create({ name: "  Éclat & Co.  " }))).toMatchObject({ key: "eclat_co", name: "Éclat & Co." });
    expect(ok(s.list()).data.map((workflow) => workflow.name)).toContain("Engraved rings");
  });

  it("refuses a name that is empty or over 200 characters, and a key that is taken", () => {
    const s = store();
    expect(refusal(s.create({ name: "x".repeat(201) }))).toEqual({ status: 400, paths: ["name"] });
    expect(refusal(s.create({ name: "   " }))).toEqual({ status: 400, paths: ["name"] });
    expect(ok(s.create({ name: "x".repeat(200) })).name).toHaveLength(200);
    expect(refusal(s.create({ name: "Another", key: "standard" }))).toEqual({ status: 409, paths: [] });
    expect(ok(s.create({ name: "Another", key: "another_one" })).key).toBe("another_one");
  });

  it("replays a create made again with the same key and refuses the key with another body", () => {
    const s = store();
    const made = ok(s.create({ name: "Engraved rings" }, "k1"));
    expect(ok(s.create({ name: "Engraved rings" }, "k1"))).toEqual(made);
    expect(ok(s.list()).data).toHaveLength(3);
    expect(s.create({ name: "Engraved bands" }, "k1")).toMatchObject({ ok: false, status: 409, code: "idempotency_key_reused" });
  });

  it("renames a workflow and keeps its key", () => {
    const s = store();
    const renamed = ok(s.rename(STANDARD_ID, { name: "Printing" }));
    expect(renamed).toMatchObject({ id: STANDARD_ID, key: "standard", name: "Printing", version: 1 });
    expect(ok(s.get(STANDARD_ID)).name).toBe("Printing");
    expect(refusal(s.rename(UNKNOWN_ID, { name: "Printing" }))).toEqual({ status: 404, paths: [] });
    expect(refusal(s.rename(STANDARD_ID, { name: "" }))).toEqual({ status: 400, paths: ["name"] });
  });

  it("lists the step types by name, priced as they are", () => {
    const { data } = ok(store().stepTypes());
    expect(data.map((type) => [type.name, type.priced])).toEqual([
      ["Final QC", false],
      ["Finish", true],
      ["Packing", false],
      ["Polishing", true],
      ["Print", true],
    ]);
    // Production's steps carry these ids, so a saved body round-trips.
    expect(data.find((type) => type.key === "finish")!.id).toBe(currentOf(store()).steps[1]!.step_type.id);
  });

  it("makes a step type that is not priced, and names the one to use when a name is taken in any case", () => {
    const s = store();
    const made = ok(s.createStepType({ name: "Engraving" }));
    expect(made).toEqual({ id: expect.any(String) as string, key: "engraving", name: "Engraving", priced: false });
    expect(ok(s.stepTypes()).data.map((type) => type.name)).toContain("Engraving");

    const answer = s.createStepType({ name: "polishing" });
    expect(answer).toMatchObject({ ok: false, status: 409, code: "name_taken", extensions: { step_type: { name: "Polishing", priced: true } } });
    expect(refusal(s.createStepType({ name: "ENGRAVING" })).status).toBe(409);
    expect(refusal(s.createStepType({ name: "x".repeat(201) }))).toEqual({ status: 400, paths: ["name"] });
  });

  it("numbers a step type key when the name makes a taken one", () => {
    const s = store();
    expect(ok(s.createStepType({ name: "Fin-ish" })).key).toBe("fin_ish");
    expect(ok(s.createStepType({ name: "Fin ish" })).key).toBe("fin_ish_2");
  });

  it("saves the steps as the next version, which is then the current one", () => {
    const s = store();
    const v1 = currentOf(s);
    const saved = ok(save(s, v1.steps.map(inputOf)));
    expect(saved).toMatchObject({ workflow_id: STANDARD_ID, number: 2, payout_step: "finish" });
    expect(saved.steps.map(withoutId)).toEqual(v1.steps.map(withoutId));
    expect(ok(s.get(STANDARD_ID)).current_version!.number).toBe(2);
    expect(ok(s.list()).data.find((workflow) => workflow.key === "standard")).toMatchObject({ version: 2, steps_count: 4 });
  });

  it("refuses a save edited from a version that is no longer the current one", () => {
    const s = store();
    const steps = currentOf(s).steps.map(inputOf);
    ok(save(s, steps));
    expect(save(s, steps)).toMatchObject({ ok: false, status: 409, code: "version_changed", extensions: { current_version: 2 } });
    expect(currentOf(s).number).toBe(2);
    expect(ok(save(s, steps, { based_on_version: 2 })).number).toBe(3);
  });

  it("takes the first version of a workflow with none, edited from null", () => {
    const s = store();
    const print = currentOf(s).steps[0]!;
    const steps = [inputOf(print)];
    expect(saveCast(s, steps, 1)).toMatchObject({ ok: false, status: 409, code: "version_changed", extensions: { current_version: null } });
    const first = ok(saveCast(s, steps, null));
    expect(first).toMatchObject({ workflow_id: CAST_ID, number: 1 });
    expect(ok(s.get(CAST_ID))).toMatchObject({ steps_count: 1, current_version: { number: 1 } });
    // Nothing named a payout step, and the only step is the workspace's: nobody is owed.
    expect(first.payout_step).toBeNull();
  });

  it("reads back a saved version by its number, and refuses one that doesn't exist", () => {
    const s = store();
    ok(s.setSteps(STANDARD_ID, { steps: currentOf(s).steps.map(inputOf), payout_step: "finish", based_on_version: 1 }));
    expect(ok(s.version(STANDARD_ID, 2))).toMatchObject({ workflow_id: STANDARD_ID, number: 2 });
    expect(ok(s.version(STANDARD_ID, 1))).toMatchObject({ number: 1 });
    expect(s.version(STANDARD_ID, 3)).toMatchObject({ ok: false, status: 404 });
  });

  it("does not replay a save made again, as erp-api only replays POSTs: it answers version_changed", () => {
    const s = store();
    const body: SetStepsBody = { steps: currentOf(s).steps.map(inputOf), payout_step: "finish", based_on_version: 1 };
    ok(s.setSteps(STANDARD_ID, body));
    expect(s.setSteps(STANDARD_ID, body)).toMatchObject({ ok: false, status: 409, code: "version_changed", extensions: { current_version: 2 } });
    expect(currentOf(s).number).toBe(2);
  });

  it("refuses a rework target that is after its step, naming it under that step", () => {
    const s = store();
    const [print, finish, finalQc, packing] = currentOf(s).steps.map(inputOf) as [StepInput, StepInput, StepInput, StepInput];
    // Final QC now comes before Finish, which it sends failed pieces back to.
    expect(refusal(save(s, [print, finalQc, finish, packing]))).toEqual({ status: 400, paths: ["steps.1.rework_targets.0"] });
    expect(refusal(save(s, [print, { ...finish, rework_targets: ["packing"] }, finalQc, packing])).paths).toEqual([
      "steps.1.rework_targets.0",
      "steps.1.defects.0.rework_to",
    ]);
    expect(refusal(save(s, [print, { ...finish, rework_targets: ["gone"] }, finalQc, packing])).paths[0]).toBe("steps.1.rework_targets.0");
    expect(currentOf(s).number).toBe(1);
  });

  it("refuses a step key used twice, naming where it repeats", () => {
    const s = store();
    const [print, finish] = currentOf(s).steps.map(inputOf) as [StepInput, StepInput];
    // Finish stays, so the payout step `save` names is still a partner step and only the repeat is refused.
    expect(refusal(save(s, [print, finish, print]))).toEqual({ status: 400, paths: ["steps.2.key"] });
  });

  it("refuses a required skill on a partner step, and one that is archived, each under its step", () => {
    const s = store();
    const [print, finish, finalQc, packing] = currentOf(s).steps.map(inputOf) as [StepInput, StepInput, StepInput, StepInput];
    expect(refusal(save(s, [print, { ...finish, required_skill_id: CASTING_SKILL_ID }, finalQc, packing]))).toEqual({
      status: 400,
      paths: ["steps.1.required_skill_id"],
    });
    expect(refusal(save(s, [{ ...print, required_skill_id: ENGRAVING_SKILL_ID }, finish, finalQc, packing]))).toEqual({
      status: 400,
      paths: ["steps.0.required_skill_id"],
    });
    const saved = ok(save(s, [{ ...print, required_skill_id: CASTING_SKILL_ID }, finish, finalQc, packing]));
    expect(saved.steps[0]!.required_skill_id).toBe(CASTING_SKILL_ID);
  });

  it("asks whoever holds the catalogue whether a skill can still be required", () => {
    const s = createWorkflowsStore(() => NOW, () => false);
    const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
    expect(refusal(save(s, [{ ...print, required_skill_id: CASTING_SKILL_ID }, ...rest])).paths).toEqual(["steps.0.required_skill_id"]);
  });

  it("refuses a payout step that is not a partner step", () => {
    const s = store();
    const steps = currentOf(s).steps.map(inputOf);
    // Said so in the body: the schema refuses it.
    expect(refusal(save(s, steps, { payout_step: "final_qc" }))).toEqual({ status: 400, paths: ["payout_step"] });
    // Left to what Final QC is now: the service refuses it.
    const unsaid = steps.map((step) => (step.key === "final_qc" ? { ...step, done_by: undefined } : step));
    expect(refusal(save(s, unsaid, { payout_step: "final_qc" }))).toEqual({ status: 400, paths: ["payout_step"] });
    expect(refusal(save(s, steps, { payout_step: "gone" }))).toEqual({ status: 400, paths: ["payout_step"] });
    expect(currentOf(s).number).toBe(1);
  });

  it("makes the last partner step the payout step when none is named", () => {
    const s = store();
    const steps = currentOf(s).steps.map(inputOf);
    expect(ok(save(s, steps, { payout_step: undefined })).payout_step).toBe("finish");
  });

  it("refuses an unknown step type, defect or SOP file with a 404, and an empty list of steps with a 400", () => {
    const s = store();
    const [print, finish, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, StepInput, ...StepInput[]];
    expect(refusal(save(s, [{ ...print, step_type_id: uuid("b1b1b1b1", 99) }, finish, ...rest])).status).toBe(404);
    expect(refusal(save(s, [print, { ...finish, defects: [{ defect_id: uuid("b3b3b3b3", 99), outcome: "scrap" }] }, ...rest])).status).toBe(404);
    expect(refusal(save(s, [{ ...print, sop_file_version_id: uuid("c4c4c4c4", 99) }, finish, ...rest])).status).toBe(404);
    expect(refusal(save(s, []))).toEqual({ status: 400, paths: ["steps"] });
    expect(refusal(s.setSteps(UNKNOWN_ID, { steps: [print], based_on_version: 1 })).status).toBe(404);
    expect(currentOf(s).number).toBe(1);
  });

  it("refuses a step whose own fields are wrong, each under its path", () => {
    const s = store();
    const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
    const bad: StepInput = {
      ...print,
      key: "Print Step",
      name: "x".repeat(201),
      expected_minutes: "ten",
      defects: [{ defect_id: uuid("b3b3b3b3", 1), outcome: "scrap", rework_to: "print" }],
    };
    expect(refusal(save(s, [bad, ...rest])).paths).toEqual([
      "steps.0.key",
      "steps.0.name",
      "steps.0.expected_minutes",
      "steps.0.defects.0.rework_to",
    ]);
  });

  it("keeps who does a step when the body leaves it out, and gives a new step to the partner", () => {
    const s = store();
    const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
    const engraving = ok(s.createStepType({ name: "Engraving" }));
    const added: StepInput = { key: "engraving", name: "Engraving", step_type_id: engraving.id };
    const saved = ok(save(s, [{ ...print, done_by: undefined }, ...rest, added]));
    expect(saved.steps.map((step) => [step.key, step.done_by])).toEqual([
      ["print", "workspace"],
      ["finish", "partner"],
      ["final_qc", "workspace"],
      ["packing", "workspace"],
      ["engraving", "partner"],
    ]);
    // A step type nobody prices yet, and a step with nothing asked of it.
    expect(saved.steps[4]).toMatchObject({
      position: 4,
      step_type: { key: "engraving", priced: false },
      checklist: [],
      defects: [],
      rework_targets: [],
      pass: { min_photos: 0, comment_required: false },
      fail: { min_photos: 0, comment_required: false },
      sop_file_version_id: null,
      expected_minutes: null,
      customer: { visible: false },
      required_skill_id: null,
      sampling: null,
    });
    expect(saved.steps.map((step) => step.position)).toEqual([0, 1, 2, 3, 4]);
  });

  it("writes a shown customer step with its email setting, and an expected time as erp-api does", () => {
    const s = store();
    const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
    const saved = ok(save(s, [{ ...print, customer: { visible: true, name: " Printing " }, expected_minutes: "012.50" }, ...rest]));
    expect(saved.steps[0]).toMatchObject({ customer: { visible: true, name: "Printing", email: false }, expected_minutes: "12.5" });
  });
});
