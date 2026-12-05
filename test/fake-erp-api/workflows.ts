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

import type {
  DefectDetail,
  DefectListItem,
  NameTakenDefect,
  NameTakenStepType,
  paths,
  SetStepsBody,
  SopRef,
  StepInput,
  StepTypeDetail,
  StepTypeListItem,
  WorkflowDetail,
  WorkflowSkill,
  WorkflowStep,
  WorkflowSummary,
  WorkflowVersion,
} from "../../src/lib/api/schema-types";

import type { Answer, FieldError } from "./orders";
import { uuid } from "./orders-seed";
import { DEFECTS, SOP, SOP_NAME, STEPS, UNSAVED_WORKFLOW_ID, WORKFLOW, WORKFLOW_KEY } from "./production";
import {
  ASSEMBLY_SKILL_ID,
  CASTING_SKILL_ID,
  ENGRAVING_SKILL_ID,
  FINAL_QC_SKILL_ID,
  PLATING_SKILL_ID,
  POLISHING_SKILL_ID,
  PRINTING_SKILL_ID,
  RESIN_SKILL_ID,
} from "./seed";

type DoneBy = WorkflowStep["done_by"];
type CreateBody = { name: unknown; key?: unknown };
type Outcome = DefectDetail["outcome"];
/** A skill without its usage: the part the people store knows. The workflows store adds `used_by`. */
type SkillBase = Omit<WorkflowSkill, "used_by">;
type StartSop = paths["/workflow/workflows/{id}/sop-uploads"]["post"]["responses"][201]["content"]["application/json"];
type SopVersion = StartSop["version"];

/** One uploaded SOP document as the fake's file store knows it. */
export interface SopFile {
  fileId: string;
  name: string;
  kind: string;
  /** The workflow that owns the file, or null when something else does. */
  workflowId: string | null;
  status: SopVersion["status"];
}

/**
 * What the workflows store asks of the fake's file store: start and complete an upload that a workflow owns, find a
 * version by id, and sign a download link. `createFakeState` wires it to the same files `/files` uses, so the bytes go
 * to the same `__storage` route.
 */
export interface SopFiles {
  start(workflowId: string, body: { name: string; content_type: string; size: number }, origin: string): StartSop;
  complete(workflowId: string, fileId: string, versionId: string): SopVersion | { status: 404 | 409 };
  version(versionId: string): SopFile | null;
  downloadUrl(versionId: string): { url: string; expires_at: string };
}

/** What a step type fills a new workflow step with, apart from its description, who does it and its skill and duration. */
interface StepTypeConfig {
  checklist: StepTypeDetail["checklist"];
  defects: { defectId: string; outcome: Outcome; reworkToStepTypeId: string | null }[];
  pass: StepTypeDetail["pass"];
  fail: StepTypeDetail["fail"];
  customer: StepTypeDetail["customer"];
  sampling: StepTypeDetail["sampling"];
}

interface StepTypeRecord {
  id: string;
  key: string;
  name: string;
  priced: boolean;
  active: boolean;
  description: string | null;
  doneBy: DoneBy;
  requiredSkillId: string | null;
  expectedMinutes: string | null;
  sopFileVersionId: string | null;
  config: StepTypeConfig;
}

interface DefectRecord {
  id: string;
  key: string;
  name: string;
  active: boolean;
  description: string | null;
  outcome: Outcome;
  reworkToStepTypeId: string | null;
}

/** A step type with nothing set: done by a partner, no description, skill, duration, checks, defects, evidence, customer view or sampling. */
function emptyConfig(): StepTypeConfig {
  return { checklist: [], defects: [], pass: { ...NO_EVIDENCE }, fail: { ...NO_EVIDENCE }, customer: { visible: false }, sampling: null };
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

/** The workspace's skills as `GET /workflow/skills` lists them when nothing else says: the seed's, Engraving archived. */
const DEFAULT_SKILLS: readonly SkillBase[] = [
  { id: ASSEMBLY_SKILL_ID, name: "Assembly", archived: false },
  { id: CASTING_SKILL_ID, name: "Casting", archived: false },
  { id: ENGRAVING_SKILL_ID, name: "Engraving", archived: true },
  { id: FINAL_QC_SKILL_ID, name: "Final QC", archived: false },
  { id: PLATING_SKILL_ID, name: "Plating", archived: false },
  { id: POLISHING_SKILL_ID, name: "Polishing", archived: false },
  { id: PRINTING_SKILL_ID, name: "Printing", archived: false },
  { id: RESIN_SKILL_ID, name: "Resin handling", archived: false },
];

/** An upload's content type as erp-api reads it (`files.controller.ts:21-26`): `type/subtype`. */
const RESTRICTED_NAME = "[a-z0-9][a-z0-9!#$&^_.+-]{0,126}";
const CONTENT_TYPE = new RegExp(`^${RESTRICTED_NAME}/${RESTRICTED_NAME}$`);
/** `FILE_MAX_BYTES`' default (`config/env.ts:94-99`). */
const FILE_MAX_BYTES = 104_857_600;
/**
 * A SOP upload that has finished: its bytes are in and the version no longer waits (`sop.controller.ts`).
 * The fake is deliberately ahead of erp-api here: on save, erp-api accepts a new SOP only while its version is
 * `uploaded` (`workflows.service.ts:467`), so one that has been measured is refused. That's a flaw in erp-api,
 * listed in `backend-todos.md` ("A new SOP is refused on save once erp-api has measured it"). Once it's fixed the
 * fake and erp-api agree; until then a new SOP's save can pass here and fail against the real API.
 */
const FINISHED: readonly SopVersion["status"][] = ["uploaded", "measuring", "measured"];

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
    .replace(/ß/g, "ss")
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
  } else if (typeof step.expected_minutes === "string" && Number(step.expected_minutes) === 0) {
    // As erp-api's positiveAmountSchema (PR #47): the format is checked first, then above 0. The format allows no sign.
    add(`${at}.expected_minutes`, "must be greater than 0");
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
function stepFrom(
  input: StepInput,
  position: number,
  type: StepTypeRecord,
  doneBy: DoneBy,
  defects: ReadonlyMap<string, DefectRecord>,
  sopOf: (versionId: string) => SopRef | null,
): WorkflowStep {
  return {
    id: crypto.randomUUID(),
    position,
    key: input.key,
    name: input.name.trim(),
    step_type: { id: type.id, key: type.key, name: type.name, description: type.description, priced: type.priced },
    // The panel never sends `runs`, so a saved step runs always; erp-api keeps the current one only when it was set another way.
    runs: { when: "always" },
    checklist: (input.checklist ?? []).map((item) =>
      item.kind === "number" ? { ...item, unit: item.unit ?? null, min: item.min ?? null, max: item.max ?? null } : structuredClone(item),
    ),
    defects: (input.defects ?? []).map((defect) => {
      const known = defects.get(defect.defect_id)!;
      return { defect_id: defect.defect_id, key: known.key, name: known.name, description: known.description, outcome: defect.outcome, rework_to: defect.rework_to ?? null };
    }),
    rework_targets: [...(input.rework_targets ?? [])],
    pass: { ...(input.pass ?? NO_EVIDENCE) },
    fail: { ...(input.fail ?? NO_EVIDENCE) },
    sop_file_version_id: input.sop_file_version_id ?? null,
    sop: input.sop_file_version_id ? sopOf(input.sop_file_version_id) : null,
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

/** The file store of a workflows store made on its own: it has no uploads, and signs a link for the one seeded SOP. */
function noFiles(now: () => number | Date): SopFiles {
  const refused = (): never => {
    throw new Error("This workflows store was made without a file store; use fakeState().workflows to upload a SOP.");
  };
  return {
    start: refused,
    complete: refused,
    version: () => null,
    downloadUrl: (versionId) => ({ url: `https://storage.example.test/${versionId}`, expires_at: new Date(new Date(now()).getTime() + 15 * 60_000).toISOString() }),
  };
}

const byName = <T extends { name: string; id: string }>(a: T, b: T) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/**
 * The fake workspace's workflows. "Standard production" starts at version 1 with production's steps, used by the
 * category "Printed parts"; "Cast metal parts" has no version yet and nothing uses it. `isUsableSkill` says whether
 * a skill is in the catalogue and not archived: the seed's by default, the people store's once wired in.
 */
export function createWorkflowsStore(
  now: () => number | Date,
  isUsableSkill: (id: string) => boolean = (id) => SEEDED_SKILLS.has(id),
  listSkills: () => readonly SkillBase[] = () => DEFAULT_SKILLS,
  files: SopFiles = noFiles(now),
) {
  const stamp = (ms: number) => new Date(ms).toISOString();
  const started = new Date(now()).getTime();

  const newStepType = (id: string, key: string, name: string, priced: boolean): StepTypeRecord => ({
    id,
    key,
    name,
    priced,
    active: true,
    description: null,
    doneBy: "partner",
    requiredSkillId: null,
    expectedMinutes: null,
    sopFileVersionId: null,
    config: emptyConfig(),
  });

  const stepTypes: StepTypeRecord[] = [
    ...STEPS.map((step) => newStepType(step.step_type.id, step.step_type.key, step.step_type.name, PRICED_STEPS.has(step.key))),
    newStepType(uuid("b1b1b1b1", 5), "polishing", "Polishing", true),
  ];

  const defects: DefectRecord[] = DEFECTS.map(({ defect_id, key, name, active }) => ({
    id: defect_id,
    key,
    name,
    active,
    description: null,
    outcome: "rework" as const,
    reworkToStepTypeId: null,
  }));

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
  const stepTypeKeys: Keyed<StepTypeDetail> = new Map();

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

  /** A step type as the 409 `name_taken` of a step type's `POST` and `PATCH` carries it: no defaults, no usage. */
  const takenStepType = (type: StepTypeRecord): NameTakenStepType => ({ id: type.id, key: type.key, name: type.name, priced: type.priced, active: type.active });

  /** A defect as the 409 `name_taken` of a defect's `POST` and `PATCH` carries it: no defaults. */
  const takenDefect = (defect: DefectRecord): NameTakenDefect => ({ id: defect.id, key: defect.key, name: defect.name, active: defect.active });

  const stepTypeRef = (id: string | null): DefectDetail["rework_to_step_type"] => {
    const type = id === null ? undefined : stepTypes.find((one) => one.id === id);
    return type ? { id: type.id, key: type.key, name: type.name, active: type.active } : null;
  };

  /** A defect as `GET`, `POST`, `PUT` and `PATCH /workflow/defects` answer it: its defaults, without its usage. */
  const defectView = (defect: DefectRecord): DefectDetail => ({
    id: defect.id,
    key: defect.key,
    name: defect.name,
    active: defect.active,
    description: defect.description,
    outcome: defect.outcome,
    rework_to_step_type: stepTypeRef(defect.reworkToStepTypeId),
  });

  /** One entry per step of each workflow's current version that `has`, workflows by name then the steps in order (`step-type-usage.ts:25-45`). */
  const workflowUse = (has: (step: WorkflowStep) => boolean) =>
    [...records].sort(byName).flatMap((record) =>
      (record.versions.at(-1)?.steps ?? [])
        .filter(has)
        .map((step) => ({ workflow: { id: record.id, name: record.name }, step: { key: step.key, name: step.name } })),
    );

  /**
   * Where a step type is used: the steps of workflows' current versions, then the step types and defects whose defaults send
   * a rework to it. Only the workflows block turning it off.
   */
  const stepTypeUse = (type: StepTypeRecord): StepTypeListItem["used_by"] => ({
    workflows: workflowUse((step) => step.step_type.id === type.id),
    step_types: stepTypes
      .filter((one) => one.config.defects.some((entry) => entry.reworkToStepTypeId === type.id))
      .map(({ id, key, name }) => ({ id, key, name }))
      .sort(byName),
    defects: defects
      .filter((one) => one.reworkToStepTypeId === type.id)
      .map(({ id, key, name }) => ({ id, key, name }))
      .sort(byName),
  });

  /** What the SOP of a saved step says of its file: the one production seeds, or an upload of this store's files. */
  const sopOf = (versionId: string): SopRef | null => {
    if (versionId === SOP.file_version_id) return { ...SOP, name: SOP_NAME };
    const file = files.version(versionId);
    return file ? { file_id: file.fileId, file_version_id: versionId, name: file.name } : null;
  };

  /** A step type with every default, as `GET`, `POST`, `PUT` and `PATCH /workflow/step-types` answer it. */
  const stepTypeDetail = (type: StepTypeRecord): StepTypeDetail => {
    const skill = type.requiredSkillId === null ? undefined : listSkills().find((one) => one.id === type.requiredSkillId);
    return {
      id: type.id,
      key: type.key,
      name: type.name,
      priced: type.priced,
      active: type.active,
      description: type.description,
      done_by: type.doneBy,
      required_skill: skill ? { id: skill.id, name: skill.name, archived: skill.archived } : null,
      expected_minutes: type.expectedMinutes,
      checklist: structuredClone(type.config.checklist),
      defects: type.config.defects.map((entry) => {
        const defect = defects.find((one) => one.id === entry.defectId)!;
        return {
          defect: { id: defect.id, key: defect.key, name: defect.name, active: defect.active, description: defect.description },
          outcome: entry.outcome,
          rework_to_step_type: stepTypeRef(entry.reworkToStepTypeId),
        };
      }),
      pass: { ...type.config.pass },
      fail: { ...type.config.fail },
      customer: { ...type.config.customer },
      sampling: type.config.sampling ? { ...type.config.sampling } : null,
      sop_file_version_id: type.sopFileVersionId,
      sop: type.sopFileVersionId ? sopOf(type.sopFileVersionId) : null,
      used_by: stepTypeUse(type),
    };
  };

  /** A step type as the list carries it: its defaults in short, and where it is used. */
  const stepTypeItem = (type: StepTypeRecord): StepTypeListItem => ({
    id: type.id,
    key: type.key,
    name: type.name,
    priced: type.priced,
    active: type.active,
    description: type.description,
    done_by: type.doneBy,
    checks_count: type.config.checklist.length,
    defects_count: type.config.defects.length,
    has_sop: type.sopFileVersionId !== null,
    used_by: stepTypeUse(type),
  });

  /** The step with this key in the workflow's current version: what a kept skill, defect or SOP is judged against. */
  const currentStep = (record: WorkflowRecord, key: string) => record.versions.at(-1)?.steps.find((step) => step.key === key);

  const updateStepTypeKeys: Keyed<StepTypeDetail> = new Map();
  const defectKeys: Keyed<DefectDetail> = new Map();
  const updateDefectKeys: Keyed<DefectDetail> = new Map();
  const setStepsKeys: Keyed<WorkflowVersion> = new Map();
  const startSopKeys: Keyed<StartSop> = new Map();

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

    /**
     * `GET /workflow/step-types` (`workflows.controller.ts:98-116`, `workflows.service.ts:156-167`): every step type by name,
     * then key, without pricing, each with whether it is on and where it is used. Turned-off ones are left out unless asked for.
     */
    stepTypes(includeInactive = false): Answer<{ data: StepTypeListItem[] }> {
      const data = stepTypes
        .filter((type) => includeInactive || type.active)
        .toSorted((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
        .map(stepTypeItem);
      return { ok: true, body: { data } };
    },

    /**
     * `PATCH /workflow/step-types/{id}` (`workflows.service.ts:187-215`): a new name, or on or off, at least one. A name
     * another step type has, in any case, is a 409 `name_taken` (the same step type may change its own case); turning one
     * off while a workflow's current version uses it is a 409 `in_use` with `used_by.workflows`; defaults that send a
     * rework to it never block it. It answers the step type with every default.
     */
    updateStepType(id: string, body: { name?: unknown; active?: unknown }, key: string | null = null): Answer<StepTypeDetail> {
      return once(updateStepTypeKeys, key, JSON.stringify({ id, body }), () => {
        const errors: FieldError[] = [];
        if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
        const name = body?.name === undefined ? undefined : readName(body.name, "name", errors);
        if (body?.active !== undefined && typeof body.active !== "boolean") errors.push({ path: "active", message: "Invalid input: expected boolean" });
        if (body?.name === undefined && body?.active === undefined) errors.push({ path: "", message: "Send a name or active" });
        if (errors.length > 0) return invalid(errors);

        const type = stepTypes.find((one) => one.id === id);
        if (!type) return failure(404, "Step type not found");
        if (name !== undefined) {
          const same = stepTypes.find((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase());
          if (same) return failure(409, "A step with this name already exists", "name_taken", { step_type: takenStepType(same) });
        }
        if (body.active === false && type.active) {
          const { workflows } = stepTypeUse(type);
          if (workflows.length > 0) {
            return failure(409, `${type.name} is used by a workflow, so it can't be turned off`, "in_use", { used_by: { workflows } });
          }
        }
        if (name !== undefined) type.name = name;
        if (typeof body.active === "boolean") type.active = body.active;
        return { ok: true, body: stepTypeDetail(type) };
      });
    },

    /**
     * `GET /workflow/skills` (`workflows.controller.ts:118-129`): every skill by name, archived ones included, each with the
     * step types whose defaults require it (`used_by.step_types`, by name).
     */
    skills(): Answer<{ data: WorkflowSkill[] }> {
      const data = listSkills()
        .map((skill) => ({
          ...skill,
          used_by: {
            step_types: stepTypes
              .filter((type) => type.requiredSkillId === skill.id)
              .map(({ id, key, name }) => ({ id, key, name }))
              .sort(byName),
          },
        }))
        .toSorted(byName);
      return { ok: true, body: { data } };
    },

    /** `GET /workflow/defects` (`defects.controller.ts:38-47`): every defect by key, active or not, with the steps of current versions that have it. */
    defects(): Answer<{ data: DefectListItem[] }> {
      const data = defects
        .toSorted((a, b) => a.key.localeCompare(b.key))
        .map((defect) => ({
          ...defectView(defect),
          used_by: {
            workflows: workflowUse((step) => step.defects.some((one) => one.defect_id === defect.id)),
            step_types: stepTypes
              .filter((type) => type.config.defects.some((entry) => entry.defectId === defect.id))
              .map(({ id, key, name }) => ({ id, key, name }))
              .sort(byName),
          },
        }));
      return { ok: true, body: { data } };
    },

    /**
     * `POST /workflow/defects` (`defects.controller.ts:19-36`, `defects.service.ts:24-45`): the key is made from the name
     * unless one is sent. A name another defect has, in any case, is a 409 `name_taken` with that `defect`.
     */
    createDefect(body: { name: unknown; key?: unknown }, key: string | null = null): Answer<DefectDetail> {
      return once(defectKeys, key, JSON.stringify(body), () => {
        const errors: FieldError[] = [];
        const name = readName(body?.name, "name", errors);
        const given = body?.key;
        if (given !== undefined && (typeof given !== "string" || !KEY.test(given))) errors.push({ path: "key", message: KEY_MESSAGE });
        if (errors.length > 0) return invalid(errors);

        const same = defects.find((defect) => defect.name.toLowerCase() === name.toLowerCase());
        if (same) return failure(409, "A defect with this name already exists", "name_taken", { defect: takenDefect(same) });
        const taken = new Set(defects.map((defect) => defect.key));
        if (typeof given === "string" && taken.has(given)) return failure(409, `A defect with key ${given} already exists`);
        const defect: DefectRecord = {
          id: crypto.randomUUID(),
          key: typeof given === "string" ? given : firstFreeKey(keyFromName(name, "defect"), taken),
          name,
          active: true,
          description: null,
          outcome: "rework",
          reworkToStepTypeId: null,
        };
        defects.push(defect);
        return { ok: true, body: defectView(defect) };
      });
    },

    /**
     * `PATCH /workflow/defects/{id}` (`defects.controller.ts:49-63`, `defects.service.ts:57-72`): a new name, or on or off.
     * Turning a used defect off is allowed: the steps that have it keep it.
     */
    updateDefect(id: string, body: { name?: unknown; active?: unknown }, key: string | null = null): Answer<DefectDetail> {
      return once(updateDefectKeys, key, JSON.stringify({ id, body }), () => {
        const errors: FieldError[] = [];
        if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
        const name = body?.name === undefined ? undefined : readName(body.name, "name", errors);
        if (body?.active !== undefined && typeof body.active !== "boolean") errors.push({ path: "active", message: "Invalid input: expected boolean" });
        if (errors.length > 0) return invalid(errors);

        const defect = defects.find((one) => one.id === id);
        if (!defect) return failure(404, "Defect not found");
        if (name !== undefined) {
          const same = defects.find((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase());
          if (same) return failure(409, "A defect with this name already exists", "name_taken", { defect: takenDefect(same) });
          defect.name = name;
        }
        if (typeof body.active === "boolean") defect.active = body.active;
        return { ok: true, body: defectView(defect) };
      });
    },

    /**
     * `POST /workflow/workflows/{id}/sop-uploads` (`sop.controller.ts:37-58`): a name (1 to 255), a `type/subtype` and a size
     * (1 to `FILE_MAX_BYTES`), answered with the file, its first version and a signed link to PUT the bytes to.
     */
    startSop(id: string, body: { name: unknown; content_type: unknown; size: unknown }, origin: string, key: string | null = null): Answer<StartSop> {
      return once(startSopKeys, key, JSON.stringify({ id, body }), () => {
        const errors: FieldError[] = [];
        if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
        const name = typeof body?.name === "string" ? body.name.trim() : null;
        if (name === null) errors.push({ path: "name", message: "Invalid input: expected string" });
        else if (name.length < 1) errors.push({ path: "name", message: "Too small: expected string to have >=1 characters" });
        else if (name.length > 255) errors.push({ path: "name", message: "Too big: expected string to have <=255 characters" });
        const contentType = typeof body?.content_type === "string" ? body.content_type.trim().toLowerCase() : null;
        if (contentType === null) errors.push({ path: "content_type", message: "Invalid input: expected string" });
        else if (!CONTENT_TYPE.test(contentType)) errors.push({ path: "content_type", message: "must be a type/subtype" });
        const size = body?.size;
        if (typeof size !== "number" || !Number.isInteger(size)) errors.push({ path: "size", message: "Invalid input: expected int" });
        else if (size < 1) errors.push({ path: "size", message: "Too small: expected number to be >=1" });
        else if (size > FILE_MAX_BYTES) errors.push({ path: "size", message: `Too big: expected number to be <=${FILE_MAX_BYTES}` });
        if (errors.length > 0) return invalid(errors);

        if (!find(id)) return failure(404, "Workflow not found");
        return { ok: true, body: files.start(id, { name: name!, content_type: contentType!, size: size as number }, origin) };
      });
    },

    /**
     * `POST /workflow/workflows/{id}/sop-uploads/{fileId}/versions/{versionId}/complete` (`sop.controller.ts:60-79`): checks
     * what reached storage against what was declared. A file or version this workflow doesn't have is a 404, bytes that are
     * missing or don't match are a 409; completing again answers the version as it is.
     */
    completeSop(id: string, fileId: string, versionId: string): Answer<SopVersion> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      if (!UUID.test(fileId)) errors.push({ path: "fileId", message: "Invalid UUID" });
      if (!UUID.test(versionId)) errors.push({ path: "versionId", message: "Invalid UUID" });
      if (errors.length > 0) return invalid(errors);
      if (!find(id)) return failure(404, "Workflow not found");
      const done = files.complete(id, fileId, versionId);
      if (!("id" in done)) return done.status === 409 ? failure(409, "Upload not found") : failure(404, "File version not found");
      return { ok: true, body: done };
    },

    /**
     * `GET /workflow/workflows/{id}/steps/{key}/sop` (`sop.controller.ts:81-98`, `workflows.service.ts:81-95`): a link to the
     * instructions of the current version's step. 404 for a step without them or one the version doesn't have, 409 while
     * the upload isn't finished.
     */
    sopLink(id: string, stepKey: string): Answer<{ url: string; expires_at: string }> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      if (!KEY.test(stepKey)) errors.push({ path: "key", message: KEY_MESSAGE });
      if (errors.length > 0) return invalid(errors);
      const record = find(id);
      if (!record) return failure(404, "Workflow not found");
      const versionId = currentStep(record, stepKey)?.sop_file_version_id;
      if (!versionId) return failure(404, "Step instructions not found");
      if (versionId !== SOP.file_version_id) {
        const file = files.version(versionId);
        if (!file || !FINISHED.includes(file.status)) return failure(409, "The file is not uploaded yet");
      }
      return { ok: true, body: files.downloadUrl(versionId) };
    },

    /**
     * For tests only: adds a version holding exactly these steps, without the checks a save makes, as erp-api's data can
     * hold what a save would refuse today (a defect turned off, a skill archived, since the version was saved).
     */
    writeVersionAsIs(id: string, steps: WorkflowStep[]): WorkflowVersion {
      const record = find(id);
      if (!record) throw new Error(`No workflow ${id}`);
      const version: WorkflowVersion = {
        workflow_id: record.id,
        number: (record.versions.at(-1)?.number ?? 0) + 1,
        created_at: stamp(new Date(now()).getTime()),
        steps: structuredClone(steps),
        payout_step: steps.filter((step) => step.done_by === "partner").at(-1)?.key ?? null,
      };
      record.versions.push(version);
      return structuredClone(version);
    },

    /**
     * `POST /workflow/step-types` (`workflows.service.ts:133-156`): a step type by name only, not priced. A name any step
     * type has, in any case, is a 409 `name_taken` carrying that `step_type` to use instead.
     */
    createStepType(body: { name: unknown }, key: string | null = null): Answer<StepTypeDetail> {
      return once(stepTypeKeys, key, JSON.stringify(body), () => {
        const errors: FieldError[] = [];
        const name = readName(body?.name, "name", errors);
        if (errors.length > 0) return invalid(errors);

        const same = stepTypes.find((type) => type.name.toLowerCase() === name.toLowerCase());
        if (same) return failure(409, "A step with this name already exists", "name_taken", { step_type: takenStepType(same) });
        const type = newStepType(crypto.randomUUID(), firstFreeKey(keyFromName(name, "step"), new Set(stepTypes.map((one) => one.key))), name, false);
        stepTypes.push(type);
        return { ok: true, body: stepTypeDetail(type) };
      });
    },

    /**
     * `PUT /workflow/workflows/{id}/steps` (`workflows.service.ts:170-257`): the steps as the workflow's next version.
     * What the body's schema refuses is a 400 first; then the workflow (404), the version it was edited from (409
     * `version_changed`, naming the current one), the step types, defects and SOP files (404; a turned-off step type, a
     * turned-off defect the step's current version doesn't have and a SOP that isn't a finished upload of this workflow
     * are 400, each under its path), the payout step and the skills (400, each under its path). A step sent without
     * `done_by` keeps who does it now; a new one is the partner's. The same `Idempotency-Key` and body replays the first
     * answer (PR #45), so a save sent again after it landed makes no second version.
     */
    setSteps(id: string, body: SetStepsBody, key: string | null = null): Answer<WorkflowVersion> {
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
        const refused = (problems: FieldError[]): Answer<never> => ({
          ok: false,
          status: 400,
          detail: problems.map((problem) => problem.message).join("; "),
          errors: problems,
        });

        if (body.steps.some((step) => !types.has(step.step_type_id))) return failure(404, "Step type not found");
        // A step type is only turned off once no current version has it, so a turned-off one is never kept.
        const turnedOff = body.steps.flatMap((step, at) => {
          const type = types.get(step.step_type_id)!;
          return type.active ? [] : [{ path: `steps.${at}.step_type_id`, message: `${step.name} can't use ${type.name}: it is turned off` }];
        });
        if (turnedOff.length > 0) return refused(turnedOff);

        const known = new Map<string, DefectRecord>(defects.map((defect) => [defect.id, defect]));
        const defectIds = body.steps.flatMap((step) => (step.defects ?? []).map((defect) => defect.defect_id));
        if (defectIds.some((defectId) => !known.has(defectId))) return failure(404, "Defect not found");
        const offDefects = body.steps.flatMap((step, at) => {
          const had = new Set((currentStep(record, step.key)?.defects ?? []).map((defect) => defect.defect_id));
          return (step.defects ?? []).flatMap(({ defect_id }, index) => {
            const defect = known.get(defect_id)!;
            if (defect.active || had.has(defect_id)) return [];
            return [{ path: `steps.${at}.defects.${index}.defect_id`, message: `${step.name} can't take ${defect.name}: it is turned off` }];
          });
        });
        if (offDefects.length > 0) return refused(offDefects);

        const sopIds = [...new Set(body.steps.flatMap((step) => (step.sop_file_version_id ? [step.sop_file_version_id] : [])))];
        if (sopIds.some((versionId) => versionId !== SOP.file_version_id && files.version(versionId) === null)) {
          return failure(404, "SOP file version not found");
        }
        // Instructions must be a finished upload of this workflow, unless the step has them in the current version.
        const unfit = body.steps.flatMap((step, at) => {
          const versionId = step.sop_file_version_id;
          if (!versionId || currentStep(record, step.key)?.sop_file_version_id === versionId) return [];
          const file = files.version(versionId);
          if (file && file.kind === "document" && file.workflowId === record.id && FINISHED.includes(file.status)) return [];
          return [{ path: `steps.${at}.sop_file_version_id`, message: `${step.name}'s instructions must be a finished upload for this workflow` }];
        });
        if (unfit.length > 0) return refused(unfit);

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
          // An archived skill stays on the step that has it in the current version; one that isn't in the catalogue never does.
          const kept = currentStep(record, step.key)?.required_skill_id === step.required_skill_id;
          const listed = listSkills().some((skill) => skill.id === step.required_skill_id);
          if (!listed || (!kept && !isUsableSkill(step.required_skill_id))) {
            return [{ path, message: `${step.name} requires a skill that is not in the catalogue, or is archived` }];
          }
          return [];
        });
        if (skillProblems.length > 0) {
          return { ok: false, status: 400, detail: skillProblems.map((problem) => problem.message).join("; "), errors: skillProblems };
        }

        const steps = body.steps.map((step, position) => stepFrom(step, position, types.get(step.step_type_id)!, doneBy.get(step.key)!, known, sopOf));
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
      return once(setStepsKeys, key, JSON.stringify({ id, body }), run);
    },
  };
}

export type WorkflowsStore = ReturnType<typeof createWorkflowsStore>;
