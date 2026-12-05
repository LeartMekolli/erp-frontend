import { describe, expect, it } from "vitest";

import type { SetStepsBody, StepInput, WorkflowStep, WorkflowVersion } from "../../src/lib/api/schema-types";

import type { Answer } from "./orders";
import { uuid } from "./orders-seed";
import { CASTING_SKILL_ID, ENGRAVING_SKILL_ID } from "./seed";
import { fakeState } from "./state";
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
    // A saved step carries the type without `active` or `used_by`.
    for (const step of standard.current_version!.steps) {
      const { id, key, name, description, priced } = types.get(step.step_type.id)!;
      expect(step.step_type).toEqual({ id, key, name, description, priced });
    }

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
    // The detail: a name alone gives empty defaults, and the step type is used nowhere yet.
    expect(made).toEqual({
      id: expect.any(String) as string,
      key: "engraving",
      name: "Engraving",
      priced: false,
      active: true,
      description: null,
      done_by: "partner",
      required_skill: null,
      expected_minutes: null,
      checklist: [],
      defects: [],
      pass: { min_photos: 0, comment_required: false },
      fail: { min_photos: 0, comment_required: false },
      customer: { visible: false },
      sampling: null,
      sop_file_version_id: null,
      sop: null,
      used_by: { workflows: [], step_types: [], defects: [] },
    });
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

  it("refuses expected minutes of 0, as erp-api does", () => {
    const s = store();
    const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
    for (const expected_minutes of ["0", "0.000"]) {
      expect(refusal(save(s, [{ ...print, expected_minutes }, ...rest])).paths).toEqual(["steps.0.expected_minutes"]);
    }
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

  it("makes a key from a name the way AMI does, ß as ss", () => {
    expect(ok(store().createStepType({ name: "Straße" })).key).toBe("strasse");
  });

  it("answers the same body and key twice with the same version, and makes one version", () => {
    const s = store();
    const body: SetStepsBody = { steps: currentOf(s).steps.map(inputOf), payout_step: "finish", based_on_version: 1 };
    const first = ok(s.setSteps(STANDARD_ID, body, "k1"));
    expect(first.number).toBe(2);
    expect(ok(s.setSteps(STANDARD_ID, body, "k1"))).toEqual(first);
    expect(currentOf(s).number).toBe(2);
    // The same key with another body is erp-api's 409, not a second save.
    expect(s.setSteps(STANDARD_ID, { ...body, payout_step: undefined }, "k1")).toMatchObject({ ok: false, status: 409, code: "idempotency_key_reused" });
    expect(currentOf(s).number).toBe(2);
  });

  describe("step types", () => {
    const typeId = (s: Store, key: string) => ok(s.stepTypes(true)).data.find((type) => type.key === key)!.id;

    it("leaves turned-off step types out unless asked, and says where each one is used", () => {
      const s = store();
      ok(s.updateStepType(typeId(s, "polishing"), { active: false }));
      expect(ok(s.stepTypes(false)).data.map((type) => type.key)).not.toContain("polishing");
      expect(ok(s.stepTypes(true)).data.find((type) => type.key === "polishing")).toMatchObject({ active: false });

      const finalQc = ok(s.stepTypes(false)).data.find((type) => type.key === "final_qc")!;
      expect(finalQc.used_by).toEqual({
        workflows: [{ workflow: { id: STANDARD_ID, name: "Standard production" }, step: { key: "final_qc", name: "Final QC" } }],
        step_types: [],
        defects: [],
      });
      const finish = ok(s.stepTypes(false)).data.find((type) => type.key === "finish")!;
      expect(finish.used_by.workflows).toHaveLength(1);
    });

    it("lets a step type change its own case, names the one that has a name, and refuses turning off one in use", () => {
      const s = store();
      expect(ok(s.updateStepType(typeId(s, "final_qc"), { name: "final qc" }))).toMatchObject({ name: "final qc", active: true });
      expect(s.updateStepType(typeId(s, "final_qc"), { name: "Print" })).toMatchObject({
        ok: false,
        status: 409,
        code: "name_taken",
        extensions: { step_type: { name: "Print" } },
      });

      expect(s.updateStepType(typeId(s, "finish"), { active: false })).toMatchObject({
        ok: false,
        status: 409,
        code: "in_use",
        extensions: {
          used_by: {
            workflows: [{ workflow: { name: "Standard production" }, step: { key: "finish" } }],
          },
        },
      });
      expect(ok(s.stepTypes(false)).data.map((type) => type.key)).toContain("finish");

      const off = ok(s.updateStepType(typeId(s, "polishing"), { active: false }));
      expect(off).toMatchObject({ key: "polishing", active: false });
      expect(ok(s.stepTypes(false)).data.map((type) => type.key)).not.toContain("polishing");
      expect(ok(s.updateStepType(typeId(s, "polishing"), { active: true })).active).toBe(true);

      expect(refusal(s.updateStepType(typeId(s, "print"), {}))).toEqual({ status: 400, paths: [""] });
      expect(refusal(s.updateStepType(uuid("b1b1b1b1", 99), { name: "Other" }))).toEqual({ status: 404, paths: [] });
    });

    it("refuses a save that adds a step of a turned-off step type", () => {
      const s = store();
      const polishing = typeId(s, "polishing");
      ok(s.updateStepType(polishing, { active: false }));
      const steps = currentOf(s).steps.map(inputOf);
      const added: StepInput = { key: "polishing", name: "Polishing", step_type_id: polishing };
      expect(refusal(save(s, [...steps, added]))).toEqual({ status: 400, paths: ["steps.4.step_type_id"] });
    });
  });

  describe("defects", () => {
    it("lists every defect by key, active or not, with the steps that have it", () => {
      const { data } = ok(store().defects());
      expect(data.map((defect) => [defect.key, defect.active])).toEqual([
        ["crack", true],
        ["old_crack", false],
        ["porosity", true],
        ["scratch", true],
      ]);
      expect(data.find((defect) => defect.key === "scratch")!.used_by).toEqual({
        workflows: [{ workflow: { id: STANDARD_ID, name: "Standard production" }, step: { key: "finish", name: "Finish" } }],
        step_types: [],
      });
      expect(data.find((defect) => defect.key === "crack")!.used_by).toEqual({ workflows: [], step_types: [] });
    });

    it("makes a defect with a key from its name, and names the one to use when a name is taken", () => {
      const s = store();
      expect(ok(s.createDefect({ name: "Bubbles" }))).toEqual({
        id: expect.any(String) as string,
        key: "bubbles",
        name: "Bubbles",
        active: true,
        description: null,
        outcome: "rework",
        rework_to_step_type: null,
      });
      expect(ok(s.defects()).data.map((defect) => defect.key)).toEqual(["bubbles", "crack", "old_crack", "porosity", "scratch"]);
      expect(s.createDefect({ name: "porosity" })).toMatchObject({
        ok: false,
        status: 409,
        code: "name_taken",
        extensions: { defect: { key: "porosity", name: "Porosity", active: true } },
      });
      expect(refusal(s.createDefect({ name: "" }))).toEqual({ status: 400, paths: ["name"] });
    });

    it("renames a defect and turns off one that is used, which its steps keep", () => {
      const s = store();
      const scratch = ok(s.defects()).data.find((defect) => defect.key === "scratch")!;
      expect(ok(s.updateDefect(scratch.id, { active: false }))).toEqual({
        id: scratch.id,
        key: "scratch",
        name: "Scratch",
        active: false,
        description: null,
        outcome: "rework",
        rework_to_step_type: null,
      });
      expect(currentOf(s).steps[1]!.defects.map((defect) => defect.key)).toEqual(["scratch"]);
      expect(ok(s.defects()).data.find((defect) => defect.key === "scratch")!.used_by.workflows).toHaveLength(1);
      // The step still saves with it.
      expect(ok(save(s, currentOf(s).steps.map(inputOf))).steps[1]!.defects.map((defect) => defect.key)).toEqual(["scratch"]);

      expect(ok(s.updateDefect(scratch.id, { name: "Scuff" })).name).toBe("Scuff");
      expect(s.updateDefect(scratch.id, { name: "POROSITY" })).toMatchObject({ ok: false, status: 409, code: "name_taken", extensions: { defect: { name: "Porosity" } } });
      expect(ok(s.updateDefect(scratch.id, { name: "SCUFF" })).name).toBe("SCUFF");
      expect(refusal(s.updateDefect(uuid("b3b3b3b3", 99), { active: true }))).toEqual({ status: 404, paths: [] });
    });
  });

  it("lists the skills by name, the archived one included", () => {
    const { data } = ok(store().skills());
    expect(data.map((skill) => skill.name)).toEqual(["Assembly", "Casting", "Engraving", "Final QC", "Plating", "Polishing", "Printing", "Resin handling"]);
    expect(data.filter((skill) => skill.archived).map((skill) => skill.id)).toEqual([ENGRAVING_SKILL_ID]);
  });

  it("lets a step keep a turned-off defect and an archived skill it has, and refuses them on any other step", () => {
    const s = store();
    const oldCrack = ok(s.defects()).data.find((defect) => defect.key === "old_crack")!;
    const written = currentOf(s).steps.map((step): WorkflowStep => {
      if (step.key === "final_qc") {
        return { ...step, rework_targets: [], defects: [{ defect_id: oldCrack.id, key: oldCrack.key, name: oldCrack.name, description: null, outcome: "continue", rework_to: null }] };
      }
      return step.key === "packing" ? { ...step, required_skill_id: ENGRAVING_SKILL_ID } : step;
    });
    s.writeVersionAsIs(STANDARD_ID, written);
    expect(currentOf(s).number).toBe(2);
    const [print, finish, finalQc, packing] = currentOf(s).steps.map(inputOf) as [StepInput, StepInput, StepInput, StepInput];
    const from2 = { based_on_version: 2 };

    const onPrint = { ...print, defects: [{ defect_id: oldCrack.id, outcome: "continue" as const }] };
    expect(refusal(save(s, [onPrint, finish, finalQc, packing], from2))).toEqual({ status: 400, paths: ["steps.0.defects.0.defect_id"] });
    const skillOnPrint = { ...print, required_skill_id: ENGRAVING_SKILL_ID };
    expect(refusal(save(s, [skillOnPrint, finish, finalQc, packing], from2))).toEqual({ status: 400, paths: ["steps.0.required_skill_id"] });

    const saved = ok(save(s, [print, finish, finalQc, packing], from2));
    expect(saved.number).toBe(3);
    expect(saved.steps[2]!.defects.map((defect) => defect.key)).toEqual(["old_crack"]);
    expect(saved.steps[3]!.required_skill_id).toBe(ENGRAVING_SKILL_ID);
  });

  describe("step instructions", () => {
    const PDF = "application/pdf";
    const ORIGIN = "http://fake.test";

    /** Starts an upload for `workflowId`, and puts its bytes in storage unless told not to. */
    function startUpload(workflowId: string, put = true) {
      const state = fakeState();
      const started = ok(state.workflows.startSop(workflowId, { name: "Print.pdf", content_type: PDF, size: 12 }, ORIGIN));
      if (put) state.storeObject(started.file.id, started.version.id, { contentType: PDF, size: 12 });
      return started;
    }

    it("shows Finish's seeded instructions on its step and signs a link for them, and has none for a step without", () => {
      const s = store();
      expect(currentOf(s).steps.map((step) => step.sop)).toEqual([null, { file_id: uuid("c3c3c3c3", 1), file_version_id: uuid("c4c4c4c4", 1), name: "Finish SOP.pdf" }, null, null]);
      expect(ok(s.sopLink(STANDARD_ID, "finish")).url).toContain(uuid("c4c4c4c4", 1));
      expect(refusal(s.sopLink(STANDARD_ID, "print"))).toEqual({ status: 404, paths: [] });
      expect(refusal(s.sopLink(STANDARD_ID, "gone")).status).toBe(404);
      expect(refusal(s.sopLink(CAST_ID, "print")).status).toBe(404);
      expect(refusal(s.sopLink(UNKNOWN_ID, "print")).status).toBe(404);
      // A save that leaves it as it is keeps it.
      expect(ok(save(s, currentOf(s).steps.map(inputOf))).steps[1]!.sop).toMatchObject({ name: "Finish SOP.pdf" });
    });

    it("refuses an upload that has no name, type or size, or no workflow", () => {
      const s = store();
      expect(refusal(s.startSop(STANDARD_ID, { name: " ", content_type: "pdf", size: 0 }, ORIGIN))).toEqual({ status: 400, paths: ["name", "content_type", "size"] });
      expect(refusal(s.startSop(STANDARD_ID, { name: "a.pdf", content_type: PDF, size: 104_857_601 }, ORIGIN))).toEqual({ status: 400, paths: ["size"] });
      expect(refusal(s.startSop(UNKNOWN_ID, { name: "a.pdf", content_type: PDF, size: 1 }, ORIGIN))).toEqual({ status: 404, paths: [] });
    });

    it("takes an upload from start to complete, and a save then accepts it as a step's SOP", () => {
      const state = fakeState();
      const s = state.workflows;
      const started = startUpload(STANDARD_ID, false);
      expect(started.version.status).toBe("pending");
      expect(started.upload.url).toBe(`${ORIGIN}/__storage/uploads/${started.file.id}/${started.version.id}`);
      // Nothing has reached storage yet.
      expect(s.completeSop(STANDARD_ID, started.file.id, started.version.id)).toMatchObject({ ok: false, status: 409 });
      state.storeObject(started.file.id, started.version.id, { contentType: PDF, size: 12 });
      const done = ok(s.completeSop(STANDARD_ID, started.file.id, started.version.id));
      expect(done).toMatchObject({ id: started.version.id, status: "uploaded" });
      // Completing again answers the version as it is.
      expect(ok(s.completeSop(STANDARD_ID, started.file.id, started.version.id))).toEqual(done);

      const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
      const saved = ok(save(s, [{ ...print, sop_file_version_id: done.id }, ...rest]));
      expect(saved.steps[0]).toMatchObject({
        sop_file_version_id: done.id,
        sop: { file_id: started.file.id, file_version_id: done.id, name: "Print.pdf" },
      });
      expect(ok(s.sopLink(STANDARD_ID, "print")).url).toContain(done.id);
    });

    it("refuses a SOP that is unknown (404), unfinished or another workflow's (400 under the step)", () => {
      const s = fakeState().workflows;
      const [print, ...rest] = currentOf(s).steps.map(inputOf) as [StepInput, ...StepInput[]];
      expect(refusal(save(s, [{ ...print, sop_file_version_id: uuid("c4c4c4c4", 99) }, ...rest])).status).toBe(404);

      const pending = startUpload(STANDARD_ID, false);
      expect(refusal(save(s, [{ ...print, sop_file_version_id: pending.version.id }, ...rest]))).toEqual({ status: 400, paths: ["steps.0.sop_file_version_id"] });

      const other = startUpload(CAST_ID);
      ok(s.completeSop(CAST_ID, other.file.id, other.version.id));
      expect(refusal(save(s, [{ ...print, sop_file_version_id: other.version.id }, ...rest]))).toEqual({ status: 400, paths: ["steps.0.sop_file_version_id"] });
      // Completing a file through a workflow that doesn't own it is a 404.
      expect(refusal(s.completeSop(STANDARD_ID, other.file.id, other.version.id)).status).toBe(404);
      expect(currentOf(s).number).toBe(1);
    });

    it("answers 409 for the link of a step whose upload has not finished", () => {
      const s = fakeState().workflows;
      const pending = startUpload(STANDARD_ID, false);
      const steps = currentOf(s).steps.map((step): WorkflowStep => (step.key === "print" ? { ...step, sop_file_version_id: pending.version.id } : step));
      s.writeVersionAsIs(STANDARD_ID, steps);
      expect(refusal(s.sopLink(STANDARD_ID, "print")).status).toBe(409);
    });
  });
});
