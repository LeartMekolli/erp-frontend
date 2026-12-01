/**
 * The fake erp-api's workflows: the list, creating and renaming one, the step types a step can be, and
 * saving a workflow's steps as its next version. It keeps the rules the Workflows screens depend on
 * (erp-api PR #44, `src/modules/workflow/workflows.service.ts`, `workflow-config.ts`,
 * `src/modules/pricing/key-from-name.ts`): a key made from the name and numbered when taken, a step type
 * name that is taken in any case answers the one to use instead, and a save is refused when it was edited
 * from a version that is no longer the current one, when a rework target is missing or after its step, when
 * a partner step needs a skill, or when the payout step isn't a partner step.
 *
 * Production keeps serving `/workflow/workflows/{id}/versions/{number}` and its pieces stay on version 1 of
 * "Standard production", the version this store starts with.
 */

import type { SetStepsBody, StepInput, WorkflowDetail, WorkflowStep, WorkflowStepType, WorkflowSummary, WorkflowVersion } from "../../src/lib/api/schema-types";

import type { Answer, FieldError } from "./orders";
import { uuid } from "./orders-seed";
import { DEFECTS, SOP, STEPS, UNSAVED_WORKFLOW_ID, WORKFLOW, WORKFLOW_KEY } from "./production";
import {
  ASSEMBLY_SKILL_ID,
  CASTING_SKILL_ID,
  FINAL_QC_SKILL_ID,
  PLATING_SKILL_ID,
  POLISHING_SKILL_ID,
  PRINTING_SKILL_ID,
  RESIN_SKILL_ID,
} from "./seed";

type DoneBy = WorkflowStep["done_by"];
type CreateBody = { name: unknown; key?: unknown };

interface StepTypeRecord {
  id: string;
  key: string;
  name: string;
  priced: boolean;
}

interface WorkflowRecord {
  id: string;
  key: string;
  name: string;
  categories: { id: string; name: string }[];
  ownProducts: number;
  versions: WorkflowVersion[];
}

const DAY_MS = 86_400_000;
/** A key as erp-api's `keySchema` has it (`pricing/decimals.ts:31`). */
const KEY = /^[a-z][a-z0-9_]{0,63}$/;
const KEY_MESSAGE = "Invalid string: must match pattern /^[a-z][a-z0-9_]{0,63}$/";
/** An amount as `amountSchema` has it (`pricing/decimals.ts:5`). */
const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Room left under the 64 characters of a key for a `_<n>` suffix (`key-from-name.ts:4`). */
const BASE_LENGTH = 58;
const OUTCOMES: readonly string[] = ["rework", "scrap", "continue"];
const NO_EVIDENCE = { min_photos: 0, comment_required: false };

/** The skills the seed's workspace has that aren't archived: what a step may require when no one says otherwise. */
const SEEDED_SKILLS: ReadonlySet<string> = new Set([
  CASTING_SKILL_ID,
  FINAL_QC_SKILL_ID,
  POLISHING_SKILL_ID,
  PLATING_SKILL_ID,
  PRINTING_SKILL_ID,
  ASSEMBLY_SKILL_ID,
  RESIN_SKILL_ID,
]);

/** The categories the seed sets to a workflow: the same ones the people settings name. */
const PRINTED_PARTS = { id: uuid("3c111111", 2), name: "Printed parts" };

/** The seed's step types that something prices: the print and the finish. Final QC and packing run in every piece's path. */
const PRICED_STEPS: ReadonlySet<string> = new Set(["print", "finish"]);

const invalid = (errors: FieldError[]): Answer<never> => ({ ok: false, status: 400, errors });

const failure = (status: 403 | 404 | 409, detail: string, code?: string, extensions?: Record<string, unknown>): Answer<never> => ({
  ok: false,
  status,
  detail,
  ...(code ? { code } : {}),
  ...(extensions ? { extensions } : {}),
});

/**
 * A key made from a name, as `keyFromName` makes it (`key-from-name.ts:11-20`): accents dropped, lowercase,
 * anything else between letters and digits made one `_`, starting with a letter (`fallback` when the name gives none).
 */
function keyFromName(name: string, fallback: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const key = /^[a-z]/.test(words) ? words : words ? `${fallback}_${words}` : fallback;
  return key.slice(0, BASE_LENGTH).replace(/_+$/, "");
}

/** `base` if it is free, else the first of `base_2`, `base_3`… that is (`key-from-name.ts:23-28`). */
function firstFreeKey(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

/** The body's `name`: a string, trimmed, 1 to 200 characters (`workflows.service.ts:25`). */
function readName(value: unknown, path: string, errors: FieldError[]): string {
  if (typeof value !== "string") {
    errors.push({ path, message: "Invalid input: expected string" });
    return "";
  }
  const name = value.trim();
  if (name.length < 1) errors.push({ path, message: "Too small: expected string to have >=1 characters" });
  if (name.length > 200) errors.push({ path, message: "Too big: expected string to have <=200 characters" });
  return name;
}

/** An optional uuid: left out or null is fine. */
const badOptionalUuid = (value: unknown) => value !== undefined && value !== null && (typeof value !== "string" || !UUID.test(value));

/** What `workflowStepInputSchema` checks of one step on its own (`workflow-config.ts:71-110`). */
function checkStep(step: StepInput, at: string, add: (path: string, message: string) => void): void {
  if (typeof step !== "object" || step === null) {
    add(at, "Invalid input: expected object");
    return;
  }
  if (typeof step.key !== "string" || !KEY.test(step.key)) add(`${at}.key`, KEY_MESSAGE);
  const named: FieldError[] = [];
  readName(step.name, `${at}.name`, named);
  for (const error of named) add(error.path, error.message);
  if (typeof step.step_type_id !== "string" || !UUID.test(step.step_type_id)) add(`${at}.step_type_id`, "Invalid UUID");
  if (step.done_by !== undefined && step.done_by !== "partner" && step.done_by !== "workspace") {
    add(`${at}.done_by`, 'Invalid option: expected one of "partner"|"workspace"');
  }
  if (badOptionalUuid(step.required_skill_id)) add(`${at}.required_skill_id`, "Invalid UUID");
  if (badOptionalUuid(step.sop_file_version_id)) add(`${at}.sop_file_version_id`, "Invalid UUID");
  if (step.expected_minutes !== undefined && step.expected_minutes !== null && (typeof step.expected_minutes !== "string" || !AMOUNT.test(step.expected_minutes))) {
    add(`${at}.expected_minutes`, "must be a decimal with at most 6 places, such as 0.85");
  }
  if (step.checklist !== undefined && (!Array.isArray(step.checklist) || step.checklist.length > 50)) {
    add(`${at}.checklist`, Array.isArray(step.checklist) ? "Too big: expected array to have <=50 items" : "Invalid input: expected array");
  }
  if (step.rework_targets !== undefined) {
    if (!Array.isArray(step.rework_targets)) add(`${at}.rework_targets`, "Invalid input: expected array");
    else {
      if (step.rework_targets.length > 100) add(`${at}.rework_targets`, "Too big: expected array to have <=100 items");
      step.rework_targets.forEach((target, index) => {
        if (typeof target !== "string" || !KEY.test(target)) add(`${at}.rework_targets.${index}`, KEY_MESSAGE);
      });
      if (new Set(step.rework_targets).size !== step.rework_targets.length) add(`${at}.rework_targets`, "a rework target must not repeat");
    }
  }
  if (step.defects !== undefined) {
    if (!Array.isArray(step.defects)) add(`${at}.defects`, "Invalid input: expected array");
    else {
      if (step.defects.length > 50) add(`${at}.defects`, "Too big: expected array to have <=50 items");
      step.defects.forEach((defect, index) => {
        const where = `${at}.defects.${index}`;
        if (typeof defect?.defect_id !== "string" || !UUID.test(defect.defect_id)) add(`${where}.defect_id`, "Invalid UUID");
        if (!OUTCOMES.includes(defect?.outcome)) add(`${where}.outcome`, 'Invalid option: expected one of "rework"|"scrap"|"continue"');
        else if ((defect.outcome === "rework") !== (defect.rework_to !== undefined)) {
          add(`${where}.rework_to`, "a rework names the step to go back to, and only a rework does");
        }
      });
      if (new Set(step.defects.map((defect) => defect?.defect_id)).size !== step.defects.length) add(`${at}.defects`, "a defect must not repeat");
    }
  }
  for (const side of ["pass", "fail"] as const) {
    const evidence = step[side];
    if (evidence === undefined) continue;
    if (!Number.isInteger(evidence?.min_photos) || evidence.min_photos < 0 || evidence.min_photos > 20) add(`${at}.${side}.min_photos`, "must be 0 to 20");
    if (typeof evidence?.comment_required !== "boolean") add(`${at}.${side}.comment_required`, "Invalid input: expected boolean");
  }
  if (step.sampling !== undefined && step.sampling !== null) {
    const { inspect, of_every } = step.sampling;
    if (!Number.isInteger(inspect) || inspect < 1) add(`${at}.sampling.inspect`, "Too small: expected number to be >=1");
    if (!Number.isInteger(of_every) || of_every < 1 || of_every > 100_000) add(`${at}.sampling.of_every`, "must be 1 to 100000");
    if (Number.isInteger(inspect) && Number.isInteger(of_every) && inspect > of_every) add(`${at}.sampling.inspect`, "inspect must not be above of_every");
  }
  if (step.customer !== undefined) {
    if (step.customer?.visible === true) {
      const shown: FieldError[] = [];
      readName(step.customer.name, `${at}.customer.name`, shown);
      for (const error of shown) add(error.path, error.message);
    } else if (step.customer?.visible !== false) add(`${at}.customer.visible`, "Invalid input: expected boolean");
  }
}

/**
 * Everything `workflowStepsSchema` refuses on its own, before the service runs (`workflow-config.ts:113-157`): the
 * steps' own fields, a payout step that isn't one of them or is the workspace's, a key used twice, a rework target
 * that is missing or after its step, and a defect that goes back to a step the step doesn't list.
 */
function checkBody(body: SetStepsBody): FieldError[] {
  const errors: FieldError[] = [];
  const add = (path: string, message: string) => errors.push({ path, message });
  if (!Array.isArray(body?.steps)) return [{ path: "steps", message: "Invalid input: expected array" }];
  const { steps } = body;
  if (steps.length < 1) {
    add("steps", "Too small: expected array to have >=1 items");
    return errors;
  }
  if (steps.length > 100) add("steps", "Too big: expected array to have <=100 items");
  if (body.payout_step !== undefined && (typeof body.payout_step !== "string" || !KEY.test(body.payout_step))) add("payout_step", KEY_MESSAGE);
  if (body.based_on_version !== undefined && body.based_on_version !== null && (!Number.isInteger(body.based_on_version) || body.based_on_version < 1)) {
    add("based_on_version", "Too small: expected number to be >=1");
  }
  steps.forEach((step, index) => checkStep(step, `steps.${index}`, add));
  if (errors.length > 0) return errors;

  if (body.payout_step !== undefined && !steps.some((step) => step.key === body.payout_step && step.done_by !== "workspace")) {
    add("payout_step", `${body.payout_step} is not a partner step of the workflow`);
  }
  // As erp-api does: a repeated key is named where it repeats, and the later position is the one a target finds.
  const seen = new Map<string, number>();
  steps.forEach((step, index) => {
    if (seen.has(step.key)) add(`steps.${index}.key`, `${step.key} is already a step`);
    seen.set(step.key, index);
  });
  steps.forEach((step, index) => {
    (step.rework_targets ?? []).forEach((target, at) => {
      const position = seen.get(target);
      if (position === undefined || position > index) add(`steps.${index}.rework_targets.${at}`, `${target} is not this step or an earlier one`);
    });
    (step.defects ?? []).forEach((defect, at) => {
      if (defect.rework_to !== undefined && !(step.rework_targets ?? []).includes(defect.rework_to)) {
        add(`steps.${index}.defects.${at}.rework_to`, `${defect.rework_to} is not one of the step's rework targets`);
      }
    });
  });
  return errors;
}

/** A decimal as erp-api writes it back (`Decimal.toFixed()`): no leading zeros, no trailing zeros after the point. */
function plainDecimal(value: string): string {
  const trimmed = value.replace(/^0+(?=\d)/, "");
  return trimmed.includes(".") ? trimmed.replace(/\.?0+$/, "") : trimmed;
}

/** A step as the version answers it (`workflows.service.ts` `toStep`), from what was saved. */
function stepFrom(input: StepInput, position: number, type: StepTypeRecord, doneBy: DoneBy): WorkflowStep {
  return {
    id: crypto.randomUUID(),
    position,
    key: input.key,
    name: input.name.trim(),
    step_type: { id: type.id, key: type.key, name: type.name, priced: type.priced },
    checklist: (input.checklist ?? []).map((item) =>
      item.kind === "number" ? { ...item, unit: item.unit ?? null, min: item.min ?? null, max: item.max ?? null } : structuredClone(item),
    ),
    defects: (input.defects ?? []).map((defect) => {
      const known = DEFECTS.find((one) => one.defect_id === defect.defect_id)!;
      return { defect_id: defect.defect_id, key: known.key, name: known.name, outcome: defect.outcome, rework_to: defect.rework_to ?? null };
    }),
    rework_targets: [...(input.rework_targets ?? [])],
    pass: { ...(input.pass ?? NO_EVIDENCE) },
    fail: { ...(input.fail ?? NO_EVIDENCE) },
    sop_file_version_id: input.sop_file_version_id ?? null,
    expected_minutes: input.expected_minutes === undefined || input.expected_minutes === null ? null : plainDecimal(input.expected_minutes),
    customer: input.customer?.visible === true ? { visible: true, name: input.customer.name.trim(), email: input.customer.email ?? false } : { visible: false },
    done_by: doneBy,
    required_skill_id: input.required_skill_id ?? null,
    sampling: input.sampling ? { ...input.sampling } : null,
  };
}

type Keyed<T> = Map<string, { input: string; body: T }>;

/** A POST or PUT with erp-api's one-time `Idempotency-Key`: the same key and body replays the first answer, another body is a 409. */
function once<T>(keys: Keyed<T>, key: string | null, input: string, run: () => Answer<T>): Answer<T> {
  const seen = key ? keys.get(key) : undefined;
  if (seen) {
    return seen.input === input
      ? { ok: true, body: structuredClone(seen.body) }
      : failure(409, "Idempotency key reused with a different request", "idempotency_key_reused");
  }
  const answer = run();
  if (answer.ok && key) keys.set(key, { input, body: structuredClone(answer.body) });
  return answer;
}

/**
 * The fake workspace's workflows. "Standard production" starts at version 1 with production's steps, used by the
 * category "Printed parts"; "Cast metal parts" has no version yet and nothing uses it. `isUsableSkill` says whether
 * a skill is in the catalogue and not archived: the seed's by default, the people store's once wired in.
 */
export function createWorkflowsStore(now: () => number | Date, isUsableSkill: (id: string) => boolean = (id) => SEEDED_SKILLS.has(id)) {
  const stamp = (ms: number) => new Date(ms).toISOString();
  const started = new Date(now()).getTime();

  const stepTypes: StepTypeRecord[] = [
    ...STEPS.map((step) => ({ id: step.step_type.id, key: step.step_type.key, name: step.step_type.name, priced: PRICED_STEPS.has(step.key) })),
    { id: uuid("b1b1b1b1", 5), key: "polishing", name: "Polishing", priced: true },
  ];

  const records: WorkflowRecord[] = [
    {
      id: WORKFLOW.id,
      key: WORKFLOW_KEY,
      name: WORKFLOW.name,
      categories: [{ ...PRINTED_PARTS }],
      ownProducts: 0,
      versions: [
        {
          workflow_id: WORKFLOW.id,
          number: WORKFLOW.version,
          created_at: stamp(started - 14 * DAY_MS),
          // `priced` is as the step type has it: the fake's production leaves it off every step.
          steps: STEPS.map((step) => ({
            ...structuredClone(step),
            step_type: { ...step.step_type, priced: PRICED_STEPS.has(step.key) },
          })),
          payout_step: "finish",
        },
      ],
    },
    { id: UNSAVED_WORKFLOW_ID, key: "cast_metal_parts", name: "Cast metal parts", categories: [], ownProducts: 0, versions: [] },
  ];

  const createKeys: Keyed<WorkflowSummary> = new Map();
  const stepTypeKeys: Keyed<WorkflowStepType> = new Map();

  const find = (id: string) => records.find((record) => record.id === id);

  /** What the list and one workflow both carry (`usageOf`): the current version's size, and what uses the workflow, by name. */
  const usageOf = (record: WorkflowRecord) => {
    const current = record.versions.at(-1);
    return {
      steps_count: current?.steps.length ?? 0,
      changed_at: current?.created_at ?? null,
      categories: [...record.categories].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map((category) => ({ ...category })),
      own_products_count: record.ownProducts,
    };
  };

  const summaryOf = (record: WorkflowRecord): WorkflowSummary => ({
    id: record.id,
    key: record.key,
    name: record.name,
    version: record.versions.at(-1)?.number ?? null,
    ...usageOf(record),
  });

  const stepTypeView = (type: StepTypeRecord): WorkflowStepType => ({ id: type.id, key: type.key, name: type.name, priced: type.priced });

  /** A path id as `z.uuid()` reads it: anything else is a 400 on `id`. */
  const badId = (id: string): Answer<never> | null => (UUID.test(id) ? null : invalid([{ path: "id", message: "Invalid UUID" }]));

  return {
    /** `GET /workflow/workflows` (`workflows.service.ts:92-97`): every workflow by key, with its current version's size and what uses it. */
    list(): Answer<{ data: WorkflowSummary[] }> {
      const data = [...records].sort((a, b) => a.key.localeCompare(b.key)).map(summaryOf);
      return { ok: true, body: { data } };
    },

    /** `GET /workflow/workflows/{id}` (`workflows.service.ts:99-118`): the workflow and the steps of its current version. */
    get(id: string): Answer<WorkflowDetail> {
      const bad = badId(id);
      if (bad) return bad;
      const record = find(id);
      if (!record) return failure(404, "Workflow not found");
      const current = record.versions.at(-1);
      return {
        ok: true,
        body: { id: record.id, key: record.key, name: record.name, current_version: current ? structuredClone(current) : null, ...usageOf(record) },
      };
    },

    /**
     * `POST /workflow/workflows` (`workflows.service.ts:62-78`): a workflow with no steps yet. Without a `key`, one is
     * made from the name and numbered when taken (`cast_rings`, `cast_rings_2`); a `key` that is taken is a 409.
     */
    /** `GET /workflow/workflows/{id}/versions/{number}`: one saved version, so a version saved here is there for the board too. */
    version(id: string, number: number): Answer<WorkflowVersion> {
      const bad = badId(id);
      if (bad) return bad;
      const record = find(id);
      if (!record) return failure(404, "Workflow not found");
      const version = record.versions.find((one) => one.number === number);
      return version ? { ok: true, body: structuredClone(version) } : failure(404, "Workflow version not found");
    },

    create(body: CreateBody, key: string | null = null): Answer<WorkflowSummary> {
      return once(createKeys, key, JSON.stringify(body), () => {
        const errors: FieldError[] = [];
        const name = readName(body?.name, "name", errors);
        const given = body?.key;
        if (given !== undefined && (typeof given !== "string" || !KEY.test(given))) errors.push({ path: "key", message: KEY_MESSAGE });
        if (errors.length > 0) return invalid(errors);

        const taken = new Set(records.map((record) => record.key));
        if (typeof given === "string" && taken.has(given)) return failure(409, `A workflow with key ${given} already exists`);
        const record: WorkflowRecord = {
          id: crypto.randomUUID(),
          key: typeof given === "string" ? given : firstFreeKey(keyFromName(name, "workflow"), taken),
          name,
          categories: [],
          ownProducts: 0,
          versions: [],
        };
        records.push(record);
        return { ok: true, body: summaryOf(record) };
      });
    },

    /** `PATCH /workflow/workflows/{id}` (`workflows.service.ts:81-90`): only the name changes; the key stays. */
    rename(id: string, body: { name: unknown }): Answer<WorkflowSummary> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      const name = readName(body?.name, "name", errors);
      if (errors.length > 0) return invalid(errors);
      const record = find(id);
      if (!record) return failure(404, "Workflow not found");
      record.name = name;
      return { ok: true, body: summaryOf(record) };
    },

    /** `GET /workflow/step-types` (`workflows.service.ts:121-126`): every step type by name, then key, without pricing. */
    stepTypes(): Answer<{ data: WorkflowStepType[] }> {
      const data = [...stepTypes].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)).map(stepTypeView);
      return { ok: true, body: { data } };
    },

    /**
     * `POST /workflow/step-types` (`workflows.service.ts:133-156`): a step type by name only, not priced. A name any step
     * type has, in any case, is a 409 `name_taken` carrying that `step_type` to use instead.
     */
    createStepType(body: { name: unknown }, key: string | null = null): Answer<WorkflowStepType> {
      return once(stepTypeKeys, key, JSON.stringify(body), () => {
        const errors: FieldError[] = [];
        const name = readName(body?.name, "name", errors);
        if (errors.length > 0) return invalid(errors);

        const same = stepTypes.find((type) => type.name.toLowerCase() === name.toLowerCase());
        if (same) return failure(409, "A step with this name already exists", "name_taken", { step_type: stepTypeView(same) });
        const type: StepTypeRecord = {
          id: crypto.randomUUID(),
          key: firstFreeKey(keyFromName(name, "step"), new Set(stepTypes.map((one) => one.key))),
          name,
          priced: false,
        };
        stepTypes.push(type);
        return { ok: true, body: stepTypeView(type) };
      });
    },

    /**
     * `PUT /workflow/workflows/{id}/steps` (`workflows.service.ts:170-257`): the steps as the workflow's next version.
     * What the body's schema refuses is a 400 first; then the workflow (404), the version it was edited from (409
     * `version_changed`, naming the current one), the step types, defects and SOP file (404), the payout step and the
     * skills (400, each under its path). A step sent without `done_by` keeps who does it now; a new one is the partner's.
     */
    setSteps(id: string, body: SetStepsBody): Answer<WorkflowVersion> {
      // erp-api's idempotency interceptor only covers POST (`idempotency.interceptor.ts:40`), so a PUT is never replayed:
      // a save sent again after the first one landed answers 409 `version_changed`, naming the version it just made.
      const run = (): Answer<WorkflowVersion> => {
        const errors = [...(UUID.test(id) ? [] : [{ path: "id", message: "Invalid UUID" }]), ...checkBody(body)];
        if (errors.length > 0) return invalid(errors);
        const record = find(id);
        if (!record) return failure(404, "Workflow not found");

        const latest = record.versions.at(-1);
        if (body.based_on_version !== undefined) {
          const current = latest?.number ?? null;
          if (current !== body.based_on_version) return failure(409, "Someone else saved this workflow meanwhile", "version_changed", { current_version: current });
        }

        const types = new Map<string, StepTypeRecord>(stepTypes.map((type) => [type.id, type]));
        if (body.steps.some((step) => !types.has(step.step_type_id))) return failure(404, "Step type not found");
        const defectIds = body.steps.flatMap((step) => (step.defects ?? []).map((defect) => defect.defect_id));
        if (defectIds.some((defectId) => !DEFECTS.some((defect) => defect.defect_id === defectId))) return failure(404, "Defect not found, or not active");
        if (body.steps.some((step) => step.sop_file_version_id && step.sop_file_version_id !== SOP.file_version_id)) {
          return failure(404, "SOP file version not found");
        }

        const before = new Map<string, DoneBy>((latest?.steps ?? []).map((step) => [step.key, step.done_by]));
        const doneBy = new Map<string, DoneBy>(body.steps.map((step) => [step.key, step.done_by ?? before.get(step.key) ?? "partner"]));
        if (body.payout_step !== undefined && doneBy.get(body.payout_step) !== "partner") {
          const message = `${body.payout_step} is not a partner step of the workflow`;
          return { ok: false, status: 400, detail: "The payout step must be a partner step", errors: [{ path: "payout_step", message }] };
        }

        const skillProblems = body.steps.flatMap((step, index) => {
          if (step.required_skill_id === undefined || step.required_skill_id === null) return [];
          const path = `steps.${index}.required_skill_id`;
          if (doneBy.get(step.key) !== "workspace") return [{ path, message: `${step.name} is a partner step; only in-house steps can require a skill` }];
          if (!isUsableSkill(step.required_skill_id)) return [{ path, message: `${step.name} requires a skill that is not in the catalogue, or is archived` }];
          return [];
        });
        if (skillProblems.length > 0) {
          return { ok: false, status: 400, detail: skillProblems.map((problem) => problem.message).join("; "), errors: skillProblems };
        }

        const steps = body.steps.map((step, position) => stepFrom(step, position, types.get(step.step_type_id)!, doneBy.get(step.key)!));
        const version: WorkflowVersion = {
          workflow_id: record.id,
          number: (latest?.number ?? 0) + 1,
          created_at: stamp(new Date(now()).getTime()),
          steps,
          // Not named: the last partner step, as erp-api's `payoutStepId` picks it.
          payout_step: body.payout_step ?? steps.filter((step) => step.done_by === "partner").at(-1)?.key ?? null,
        };
        record.versions.push(version);
        return { ok: true, body: structuredClone(version) };
      };
      return run();
    },
  };
}

export type WorkflowsStore = ReturnType<typeof createWorkflowsStore>;
