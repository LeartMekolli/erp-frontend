/**
 * The fake erp-api's workflows: the list, creating and renaming one, the step types a step can be, and
 * saving a workflow's steps as its next version. It keeps the rules the Workflows screens depend on
 * (erp-api PR #44, `src/modules/workflow/workflows.service.ts`, `workflow-config.ts`,
 * `src/modules/pricing/key-from-name.ts`): a key made from the name and numbered when taken, a step type
 * name that is taken in any case answers the one to use instead, and a save is refused when it was edited
 * from a version that is no longer the current one, when a rework target is missing or after its step, when
 * a partner step needs a skill, or when the payout step isn't a partner step.
 *
 * A step type also carries every default a workflow step is filled in with, a defect its outcome and rework step, and a
 * step type may own an uploaded SOP (`workflow-step-types.service.ts`, `defects.service.ts`, `step-type-sop.controller.ts`).
 *
 * Production keeps serving `/workflow/workflows/{id}/versions/{number}` and its pieces stay on version 1 of
 * "Standard production", the version this store starts with.
 */

import type {
  DefectDetail,
  DefectListItem,
  NameTakenDefect,
  NameTakenStepType,
  OptionGroup,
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

import { createCatalogItems } from "./catalog-items";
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

/** Who owns a SOP document: a workflow, or a step type (`sop-files.ts` `SopOwner`). */
export interface SopOwner {
  type: "workflow" | "step_type";
  id: string;
}

/** One uploaded SOP document as the fake's file store knows it. */
export interface SopFile {
  fileId: string;
  name: string;
  kind: string;
  /** The workflow that owns the file, or null when something else does. */
  workflowId: string | null;
  /** The step type that owns the file, or null when something else does. */
  stepTypeId: string | null;
  status: SopVersion["status"];
}

/**
 * What the workflows store asks of the fake's file store: start and complete an upload that a workflow or a step type
 * owns, find a version by id, and sign a download link. `createFakeState` wires it to the same files `/files` uses, so
 * the bytes go to the same `__storage` route.
 */
export interface SopFiles {
  start(owner: SopOwner, body: { name: string; content_type: string; size: number }, origin: string): StartSop;
  complete(owner: SopOwner, fileId: string, versionId: string): SopVersion | { status: 404 | 409 };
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

/** Where a priced step's cost shows in the customer's summary (`pricing-response.ts:9-10`). */
export type QuoteGroup = "material" | "making" | "finishing";

/**
 * A step type as the fake keeps it. The pricing store (`pricing.ts`) shares these records: a step type is priced when it has
 * a `summaryGroup`, so pricing one there shows on `/workflow/step-types` too.
 */
export interface StepTypeRecord {
  id: string;
  key: string;
  name: string;
  /** The quote group; null for a step nobody prices, which is what `priced: false` means (`step-types.service.ts:72`). */
  summaryGroup: QuoteGroup | null;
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
 * erp-api's save accepts the same three (`FINISHED`, `workflows.service.ts`).
 */
const FINISHED: readonly SopVersion["status"][] = ["uploaded", "measuring", "measured"];

/**
 * The seed's step types that something prices, each with its quote group: the print and the finish (and Polishing, below).
 * Final QC and packing run in every piece's path and stay unpriced.
 */
const SUMMARY_GROUPS: Readonly<Record<string, QuoteGroup>> = { print: "making", finish: "finishing", polishing: "finishing" };

const isPriced = (type: Pick<StepTypeRecord, "summaryGroup">) => type.summaryGroup !== null;

type RunRule = WorkflowStep["runs"];
/** An option value as a saved run rule names it. */
type RunValue = Extract<RunRule, { when: "chosen" | "not_chosen" }>["option_values"][number];

/** Finds an option value of the catalogue by its id, as a run rule carries it; null when there is none. */
export function optionValueLookup(catalog: { optionGroups(): Answer<{ data: OptionGroup[] }> }): (id: string) => RunValue | null {
  const listed = catalog.optionGroups();
  const values = new Map<string, RunValue>();
  if (listed.ok) {
    for (const group of listed.body.data) {
      for (const value of group.values) {
        values.set(value.id, { id: value.id, key: value.key, name: value.name, option: { id: group.id, key: group.key, name: group.name } });
      }
    }
  }
  return (id) => values.get(id) ?? null;
}

/**
 * The categories that use a workflow, read from the catalog's categories, which hold the one record of which workflow
 * a category goes through (`PUT /workflow/categories/{id}/workflow` changes it there).
 */
export function categoryReader(catalog: { categoriesOf(workflowId: string): { id: string; name: string }[] }): (workflowId: string) => { id: string; name: string }[] {
  return (workflowId) => catalog.categoriesOf(workflowId);
}

/** The products that have a workflow as their own, read from the catalog, which holds which workflow each product goes through. */
export function ownProductsReader(catalog: { ownProductsOf(workflowId: string): number }): (workflowId: string) => number {
  return (workflowId) => catalog.ownProductsOf(workflowId);
}

/** What a step is charged under, as erp-api compares it (`applicable-steps.ts` `pricingSignature`): its type, rule and who does it. */
const pricingSignature = (stepTypeId: string, rule: RunRule, by: DoneBy) =>
  `${stepTypeId}|${rule.when}|${rule.when === "always" ? "" : rule.option_values.map((value) => value.id).sort().join(",")}|${by}`;

/** The keys, sorted and once each, of priced steps whose signature has no match in the other list, as a multiset (`pricingChanges`). */
function pricingChanges(before: { key: string; sig: string }[], after: { key: string; sig: string }[]): string[] {
  const unmatched = (from: typeof before, other: typeof before) => {
    const remaining = new Map<string, number>();
    for (const entry of other) remaining.set(entry.sig, (remaining.get(entry.sig) ?? 0) + 1);
    return from.flatMap((entry) => {
      const count = remaining.get(entry.sig) ?? 0;
      if (count > 0) {
        remaining.set(entry.sig, count - 1);
        return [];
      }
      return [entry.key];
    });
  };
  return [...new Set([...unmatched(before, after), ...unmatched(after, before)])].sort();
}

/**
 * What the seed gives each defect (`seed-workflows.ts:155-157`). Porosity's rework goes back to casting in erp-api; the fake's
 * workspace has no casting step type, so it goes back to the same step. Old crack has no defaults.
 */
const DEFECT_DEFAULTS: Record<string, Pick<DefectRecord, "description" | "outcome">> = {
  porosity: { description: "Small holes or voids in a cast surface.", outcome: "rework" },
  scratch: { description: "A visible line or mark on a finished surface.", outcome: "rework" },
  crack: { description: "A split through the part; it can't be repaired.", outcome: "scrap" },
};
const SCRATCH_DEFECT_ID = DEFECTS.find((defect) => defect.key === "scratch")!.defect_id;

const invalid = (errors: FieldError[]): Answer<never> => ({ ok: false, status: 400, errors });

/** A 400 with a `detail` and the fields it names, as erp-api's `BadRequestException({ message, errors })` answers. */
const refuse = (errors: FieldError[]): Answer<never> => ({ ok: false, status: 400, detail: errors.map((error) => error.message).join("; "), errors });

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
  if (step.runs !== undefined && step.runs?.when !== "always" && step.runs?.when !== "chosen" && step.runs?.when !== "not_chosen") {
    add(`${at}.runs.when`, 'Invalid option: expected one of "always"|"chosen"|"not_chosen"');
  } else if (step.runs !== undefined && step.runs.when !== "always") {
    // As `runsInputSchema` (`workflow-config.ts:76-92`): one to 50 option values, each a uuid, none twice.
    const ids: unknown = (step.runs as { option_value_ids?: unknown }).option_value_ids;
    const where = `${at}.runs.option_value_ids`;
    if (!Array.isArray(ids)) add(where, "Invalid input: expected array");
    else {
      if (ids.length < 1) add(where, "Too small: expected array to have >=1 items");
      if (ids.length > 50) add(where, "Too big: expected array to have <=50 items");
      ids.forEach((id, index) => {
        if (typeof id !== "string" || !UUID.test(id)) add(`${where}.${index}`, "Invalid UUID");
      });
      if (new Set(ids).size !== ids.length) add(where, "an option value must not repeat");
    }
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
  checkSettings(step, `${at}.`, add);
}

/** What a pass or a fail must bring, the sampling rule and the customer view: the same on a workflow step and on a step type's defaults. */
function checkSettings(settings: Pick<StepInput, "pass" | "fail" | "sampling" | "customer">, prefix: string, add: (path: string, message: string) => void): void {
  for (const side of ["pass", "fail"] as const) {
    const evidence = settings[side];
    if (evidence === undefined) continue;
    if (!Number.isInteger(evidence?.min_photos) || evidence.min_photos < 0 || evidence.min_photos > 20) add(`${prefix}${side}.min_photos`, "must be 0 to 20");
    if (typeof evidence?.comment_required !== "boolean") add(`${prefix}${side}.comment_required`, "Invalid input: expected boolean");
  }
  if (settings.sampling !== undefined && settings.sampling !== null) {
    const { inspect, of_every } = settings.sampling;
    if (!Number.isInteger(inspect) || inspect < 1) add(`${prefix}sampling.inspect`, "Too small: expected number to be >=1");
    if (!Number.isInteger(of_every) || of_every < 1 || of_every > 100_000) add(`${prefix}sampling.of_every`, "must be 1 to 100000");
    if (Number.isInteger(inspect) && Number.isInteger(of_every) && inspect > of_every) add(`${prefix}sampling.inspect`, "inspect must not be above of_every");
  }
  if (settings.customer !== undefined) {
    if (settings.customer?.visible === true) {
      const shown: FieldError[] = [];
      readName(settings.customer.name, `${prefix}customer.name`, shown);
      for (const error of shown) add(error.path, error.message);
    } else if (settings.customer?.visible !== false) add(`${prefix}customer.visible`, "Invalid input: expected boolean");
  }
}

const KIND_MESSAGE = 'Invalid option: expected one of "yes_no"|"choice"|"number"|"text"';

/** One checklist item as `checklistItemSchema` has it (`workflow-config.ts:17-45`): its kind decides what else it needs. */
function checkChecklistItem(item: unknown, at: string, add: (path: string, message: string) => void): void {
  if (typeof item !== "object" || item === null) {
    add(at, "Invalid input: expected object");
    return;
  }
  const fields = item as Record<string, unknown>;
  if (typeof fields.key !== "string" || !KEY.test(fields.key)) add(`${at}.key`, KEY_MESSAGE);
  const label: FieldError[] = [];
  readName(fields.label, `${at}.label`, label);
  for (const error of label) add(error.path, error.message);
  if (typeof fields.required !== "boolean") add(`${at}.required`, "Invalid input: expected boolean");
  switch (fields.kind) {
    case "yes_no":
      if (typeof fields.passing_answer !== "boolean") add(`${at}.passing_answer`, "Invalid input: expected boolean");
      break;
    case "text":
      break;
    case "choice": {
      const options = fields.options;
      if (!Array.isArray(options)) add(`${at}.options`, "Invalid input: expected array");
      else {
        if (options.length < 2) add(`${at}.options`, "Too small: expected array to have >=2 items");
        if (options.length > 20) add(`${at}.options`, "Too big: expected array to have <=20 items");
        options.forEach((option: Record<string, unknown> | null, index) => {
          const where = `${at}.options.${index}`;
          if (typeof option?.key !== "string" || !KEY.test(option.key)) add(`${where}.key`, KEY_MESSAGE);
          const named: FieldError[] = [];
          readName(option?.label, `${where}.label`, named);
          for (const error of named) add(error.path, error.message);
          if (typeof option?.passing !== "boolean") add(`${where}.passing`, "Invalid input: expected boolean");
        });
        if (new Set(options.map((option: { key?: unknown } | null) => option?.key)).size !== options.length) add(`${at}.options`, "option keys must not repeat");
      }
      break;
    }
    case "number": {
      const { unit, min, max } = fields;
      if (unit !== undefined && unit !== null && (typeof unit !== "string" || unit.trim().length < 1 || unit.trim().length > 20)) add(`${at}.unit`, "must be 1 to 20 characters");
      for (const [name, value] of [["min", min], ["max", max]] as const) {
        if (value !== undefined && value !== null && (typeof value !== "string" || !AMOUNT.test(value))) add(`${at}.${name}`, "must be a decimal with at most 6 places, such as 0.85");
      }
      if (typeof min === "string" && typeof max === "string" && AMOUNT.test(min) && AMOUNT.test(max) && Number(min) > Number(max)) add(`${at}.min`, "min must not be above max");
      break;
    }
    default:
      add(`${at}.kind`, KIND_MESSAGE);
  }
}

/** A checklist item as it is stored: its label trimmed, and a number's unit and limits set. */
function checklistItemOf(item: StepTypeDetail["checklist"][number]): StepTypeDetail["checklist"][number] {
  const label = item.label.trim();
  return item.kind === "number"
    ? { ...item, label, unit: item.unit?.trim() ?? null, min: item.min ?? null, max: item.max ?? null }
    : { ...structuredClone(item), label };
}

/** What `POST` and `PUT /workflow/step-types` read from a body once it has passed (`workflow-config.ts:141-158`). */
interface StepTypeInput {
  name: string;
  description: string | null;
  doneBy: DoneBy;
  requiredSkillId: string | null;
  expectedMinutes: string | null;
  sopFileVersionId: string | null;
  config: StepTypeConfig;
}

const STEP_TYPE_FIELDS = ["name", "description", "done_by", "required_skill_id", "expected_minutes", "checklist", "defects", "pass", "fail", "customer", "sampling"];
const OUTCOME_MESSAGE = 'Invalid option: expected one of "rework"|"scrap"|"continue"';
const REWORK_ONLY = "only a rework names a step to go back to";

/** The keys a strict object doesn't have, as one issue on the object itself. */
function unknownKeys(body: Record<string, unknown>, allowed: readonly string[], errors: FieldError[]): void {
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extra.length > 0) errors.push({ path: "", message: `Unrecognized key${extra.length > 1 ? "s" : ""}: ${extra.map((key) => `"${key}"`).join(", ")}` });
}

/** A description: left out or null is none, else trimmed text of 1 to 2000 characters (`descriptionSchema`). */
function readDescription(value: unknown, errors: FieldError[]): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    errors.push({ path: "description", message: "Invalid input: expected string" });
    return null;
  }
  const text = value.trim();
  if (text.length < 1) errors.push({ path: "description", message: "Too small: expected string to have >=1 characters" });
  if (text.length > 2000) errors.push({ path: "description", message: "Too big: expected string to have <=2000 characters" });
  return text;
}

/** An outcome, `rework` when left out. */
function readOutcome(value: unknown, path: string, errors: FieldError[]): Outcome {
  if (value === undefined) return "rework";
  if (typeof value !== "string" || !OUTCOMES.includes(value)) {
    errors.push({ path, message: OUTCOME_MESSAGE });
    return "rework";
  }
  return value as Outcome;
}

/** An optional uuid field: left out or null is none (the same step, for a rework). */
function readOptionalUuid(value: unknown, path: string, errors: FieldError[]): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !UUID.test(value)) {
    errors.push({ path, message: "Invalid UUID" });
    return null;
  }
  return value;
}

/**
 * Everything the Zod schemas of `POST` and `PUT /workflow/step-types` refuse on their own (`workflow-step-types.service.ts:23-31`):
 * a strict object, then the defaults with what is left out reset, then a skill only on an in-house step. `withSop` is
 * the replace body, which may name the instructions; a new step type has none.
 */
function readStepType(raw: unknown, withSop: boolean, errors: FieldError[]): StepTypeInput {
  const empty: StepTypeInput = { name: "", description: null, doneBy: "partner", requiredSkillId: null, expectedMinutes: null, sopFileVersionId: null, config: emptyConfig() };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    errors.push({ path: "", message: "Invalid input: expected object" });
    return empty;
  }
  const body = raw as Record<string, unknown>;
  const before = errors.length;
  const add = (path: string, message: string) => errors.push({ path, message });
  unknownKeys(body, withSop ? [...STEP_TYPE_FIELDS, "sop_file_version_id"] : STEP_TYPE_FIELDS, errors);
  const name = readName(body.name, "name", errors);
  const description = readDescription(body.description, errors);

  let doneBy: DoneBy = "partner";
  if (body.done_by !== undefined) {
    if (body.done_by === "partner" || body.done_by === "workspace") doneBy = body.done_by;
    else add("done_by", 'Invalid option: expected one of "partner"|"workspace"');
  }
  const requiredSkillId = readOptionalUuid(body.required_skill_id, "required_skill_id", errors);
  let expectedMinutes: string | null = null;
  if (body.expected_minutes !== undefined && body.expected_minutes !== null) {
    if (typeof body.expected_minutes !== "string" || !AMOUNT.test(body.expected_minutes)) add("expected_minutes", "must be a decimal with at most 6 places, such as 0.85");
    else if (Number(body.expected_minutes) === 0) add("expected_minutes", "must be greater than 0");
    else expectedMinutes = plainDecimal(body.expected_minutes);
  }
  const sopFileVersionId = withSop ? readOptionalUuid(body.sop_file_version_id, "sop_file_version_id", errors) : null;

  let checklist: StepTypeDetail["checklist"] = [];
  if (body.checklist !== undefined) {
    if (!Array.isArray(body.checklist)) add("checklist", "Invalid input: expected array");
    else {
      if (body.checklist.length > 50) add("checklist", "Too big: expected array to have <=50 items");
      body.checklist.forEach((item, index) => checkChecklistItem(item, `checklist.${index}`, add));
      const keys = body.checklist.map((item: { key?: unknown } | null) => item?.key);
      if (new Set(keys).size !== keys.length) add("checklist", "checklist keys must not repeat");
      checklist = errors.length === before ? body.checklist.map(checklistItemOf) : [];
    }
  }

  const listed: StepTypeConfig["defects"] = [];
  if (body.defects !== undefined) {
    if (!Array.isArray(body.defects)) add("defects", "Invalid input: expected array");
    else {
      if (body.defects.length > 50) add("defects", "Too big: expected array to have <=50 items");
      body.defects.forEach((entry: Record<string, unknown> | null, index) => {
        const where = `defects.${index}`;
        if (typeof entry?.defect_id !== "string" || !UUID.test(entry.defect_id)) add(`${where}.defect_id`, "Invalid UUID");
        const outcome = readOutcome(entry?.outcome, `${where}.outcome`, errors);
        const reworkTo = readOptionalUuid(entry?.rework_to_step_type_id, `${where}.rework_to_step_type_id`, errors);
        if (reworkTo !== null && outcome !== "rework") add(`${where}.rework_to_step_type_id`, REWORK_ONLY);
        listed.push({ defectId: String(entry?.defect_id), outcome, reworkToStepTypeId: reworkTo });
      });
      if (new Set(listed.map((entry) => entry.defectId)).size !== listed.length) add("defects", "a defect must not repeat");
    }
  }

  checkSettings(body as unknown as Pick<StepInput, "pass" | "fail" | "sampling" | "customer">, "", add);
  if (requiredSkillId !== null && doneBy !== "workspace") add("required_skill_id", "only an in-house step can require a skill");

  const { pass, fail, sampling, customer } = body as unknown as Pick<StepInput, "pass" | "fail" | "sampling" | "customer">;
  return {
    name,
    description,
    doneBy,
    requiredSkillId,
    expectedMinutes,
    sopFileVersionId,
    config: {
      checklist,
      defects: listed,
      pass: { ...(pass ?? NO_EVIDENCE) },
      fail: { ...(fail ?? NO_EVIDENCE) },
      customer: customer?.visible === true ? { visible: true, name: String(customer.name).trim(), email: customer.email ?? false } : { visible: false },
      sampling: sampling ? { ...sampling } : null,
    },
  };
}

/** The body of `POST` and `PUT /workflow/defects` (`workflow-config.ts:176-182`); a new defect may also name its `key`. */
function readDefect(raw: unknown, withKey: boolean, errors: FieldError[]) {
  const empty = { name: "", key: undefined as string | undefined, description: null as string | null, outcome: "rework" as Outcome, reworkToStepTypeId: null as string | null };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    errors.push({ path: "", message: "Invalid input: expected object" });
    return empty;
  }
  const body = raw as Record<string, unknown>;
  unknownKeys(body, withKey ? ["key", "name", "description", "outcome", "rework_to_step_type_id"] : ["name", "description", "outcome", "rework_to_step_type_id"], errors);
  let key: string | undefined;
  if (withKey && body.key !== undefined) {
    if (typeof body.key !== "string" || !KEY.test(body.key)) errors.push({ path: "key", message: KEY_MESSAGE });
    else key = body.key;
  }
  const name = readName(body.name, "name", errors);
  const description = readDescription(body.description, errors);
  const outcome = readOutcome(body.outcome, "outcome", errors);
  const reworkToStepTypeId = readOptionalUuid(body.rework_to_step_type_id, "rework_to_step_type_id", errors);
  if (reworkToStepTypeId !== null && outcome !== "rework") errors.push({ path: "rework_to_step_type_id", message: REWORK_ONLY });
  return { name, key, description, outcome, reworkToStepTypeId };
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
  runs: WorkflowStep["runs"],
  defects: ReadonlyMap<string, DefectRecord>,
  sopOf: (versionId: string) => SopRef | null,
): WorkflowStep {
  return {
    id: crypto.randomUUID(),
    position,
    key: input.key,
    name: input.name.trim(),
    step_type: { id: type.id, key: type.key, name: type.name, description: type.description, priced: isPriced(type) },
    runs: structuredClone(runs),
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
  optionValue: (id: string) => RunValue | null = optionValueLookup(createCatalogItems()),
  categoriesOf: (workflowId: string) => { id: string; name: string }[] = categoryReader(createCatalogItems()),
  ownProductsOf: (workflowId: string) => number = ownProductsReader(createCatalogItems()),
) {
  const stamp = (ms: number) => new Date(ms).toISOString();
  const started = new Date(now()).getTime();

  const newStepType = (id: string, key: string, name: string, summaryGroup: QuoteGroup | null): StepTypeRecord => ({
    id,
    key,
    name,
    summaryGroup,
    active: true,
    description: null,
    doneBy: "partner",
    requiredSkillId: null,
    expectedMinutes: null,
    sopFileVersionId: null,
    config: emptyConfig(),
  });

  const stepTypes: StepTypeRecord[] = [
    // Each with the description its workflow step carries (Finish has one), so both fakes agree.
    ...STEPS.map((step) => ({
      ...newStepType(step.step_type.id, step.step_type.key, step.step_type.name, SUMMARY_GROUPS[step.key] ?? null),
      description: step.step_type.description,
    })),
    // Polishing's defaults, as the seed has them: in-house, one check, Scratch (a rework at the same step) and 12 minutes.
    {
      ...newStepType(uuid("b1b1b1b1", 5), "polishing", "Polishing", SUMMARY_GROUPS.polishing!),
      doneBy: "workspace",
      expectedMinutes: "12",
      config: {
        ...emptyConfig(),
        checklist: [{ key: "surface_smooth", label: "Surface smooth", kind: "yes_no", required: true, passing_answer: true }],
        defects: [{ defectId: SCRATCH_DEFECT_ID, outcome: "rework", reworkToStepTypeId: null }],
      },
    },
  ];

  const defects: DefectRecord[] = DEFECTS.map(({ defect_id, key, name, active }) => ({
    id: defect_id,
    key,
    name,
    active,
    reworkToStepTypeId: null,
    ...(DEFECT_DEFAULTS[key] ?? { description: null, outcome: "rework" as const }),
  }));

  const records: WorkflowRecord[] = [
    {
      id: WORKFLOW.id,
      key: WORKFLOW_KEY,
      name: WORKFLOW.name,
      versions: [
        {
          workflow_id: WORKFLOW.id,
          number: WORKFLOW.version,
          created_at: stamp(started - 14 * DAY_MS),
          // `priced` is as the step type has it: the fake's production leaves it off every step.
          steps: STEPS.map((step) => ({
            ...structuredClone(step),
            step_type: { ...step.step_type, priced: step.key in SUMMARY_GROUPS },
          })),
          payout_step: "finish",
        },
      ],
    },
    { id: UNSAVED_WORKFLOW_ID, key: "cast_metal_parts", name: "Cast metal parts", versions: [] },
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
      categories: categoriesOf(record.id).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map((category) => ({ ...category })),
      own_products_count: ownProductsOf(record.id),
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
  const takenStepType = (type: StepTypeRecord): NameTakenStepType => ({ id: type.id, key: type.key, name: type.name, priced: isPriced(type), active: type.active });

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
      // A step type sending rework back to itself doesn't list itself as a user (`step-type-usage.ts`, `defaultsUsage`).
      .filter((one) => one.id !== type.id && one.config.defects.some((entry) => entry.reworkToStepTypeId === type.id))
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
      priced: isPriced(type),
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
    priced: isPriced(type),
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
  const replaceStepTypeKeys: Keyed<StepTypeDetail> = new Map();
  const replaceDefectKeys: Keyed<DefectDetail> = new Map();

  /** A path id as `z.uuid()` reads it: anything else is a 400 on `id`. */
  const badId = (id: string): Answer<never> | null => (UUID.test(id) ? null : invalid([{ path: "id", message: "Invalid UUID" }]));

  /**
   * The step type a defect sends its rework to (`defects.service.ts:55-72`): it must exist (404) and be turned on (400 at
   * `path`), unless it is `keptId`, the one the defect already names.
   */
  const checkReworkStepType = (stepTypeId: string | null, keptId: string | null, path: string): Answer<never> | null => {
    if (stepTypeId === null) return null;
    const type = stepTypes.find((one) => one.id === stepTypeId);
    if (!type) return failure(404, "Step type not found");
    return !type.active && stepTypeId !== keptId ? refuse([{ path, message: `${type.name} is turned off` }]) : null;
  };

  /**
   * What `checkDefaults` refuses of a step type's defaults (`workflow-step-types.service.ts:256-289`), in its order: an
   * unknown defect (404), a turned-off one that isn't in the saved defaults (400 on its `defect_id`), a rework step type
   * (404, or 400 when turned off and not already kept), then the skill (404, or 400 when archived and not already kept).
   * `current` is what the step type has saved, or null for a new one.
   */
  const checkDefaults = (input: StepTypeInput, current: StepTypeRecord | null): Answer<never> | null => {
    const known = new Map(defects.map((defect) => [defect.id, defect]));
    if (input.config.defects.some((entry) => !known.has(entry.defectId))) return failure(404, "Defect not found");
    const had = new Map((current?.config.defects ?? []).map((entry) => [entry.defectId, entry]));
    const turnedOff = input.config.defects.flatMap((entry, at) => {
      const defect = known.get(entry.defectId)!;
      return defect.active || had.has(entry.defectId) ? [] : [{ path: `defects.${at}.defect_id`, message: `${defect.name} is turned off` }];
    });
    if (turnedOff.length > 0) return refuse(turnedOff);
    for (const [at, entry] of input.config.defects.entries()) {
      const refused = checkReworkStepType(entry.reworkToStepTypeId, had.get(entry.defectId)?.reworkToStepTypeId ?? null, `defects.${at}.rework_to_step_type_id`);
      if (refused) return refused;
    }
    if (input.requiredSkillId !== null) {
      const skill = listSkills().find((one) => one.id === input.requiredSkillId);
      if (!skill) return failure(404, "Skill not found");
      if (skill.archived && current?.requiredSkillId !== input.requiredSkillId) return refuse([{ path: "required_skill_id", message: `${skill.name} is archived` }]);
    }
    return null;
  };

  /** `POST` of a SOP upload for a workflow or a step type (`sop.controller.ts:37-58`, `step-type-sop.controller.ts:42-58`): the same body rules. */
  const startSopFor = (
    owner: SopOwner,
    exists: boolean,
    missing: string,
    body: { name: unknown; content_type: unknown; size: unknown },
    origin: string,
    key: string | null,
  ): Answer<StartSop> =>
    once(startSopKeys, key, JSON.stringify({ owner, body }), () => {
      const errors: FieldError[] = [];
      if (!UUID.test(owner.id)) errors.push({ path: "id", message: "Invalid UUID" });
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

      if (!exists) return failure(404, missing);
      return { ok: true, body: files.start(owner, { name: name!, content_type: contentType!, size: size as number }, origin) };
    });

  /** `POST …/sop-uploads/{fileId}/versions/{versionId}/complete`: a file or version the owner doesn't have is a 404, missing or mismatched bytes a 409. */
  const completeSopFor = (owner: SopOwner, exists: boolean, missing: string, fileId: string, versionId: string): Answer<SopVersion> => {
    const errors: FieldError[] = [];
    if (!UUID.test(owner.id)) errors.push({ path: "id", message: "Invalid UUID" });
    if (!UUID.test(fileId)) errors.push({ path: "fileId", message: "Invalid UUID" });
    if (!UUID.test(versionId)) errors.push({ path: "versionId", message: "Invalid UUID" });
    if (errors.length > 0) return invalid(errors);
    if (!exists) return failure(404, missing);
    const done = files.complete(owner, fileId, versionId);
    if (!("id" in done)) return done.status === 409 ? failure(409, "Upload not found") : failure(404, "File version not found");
    return { ok: true, body: done };
  };

  return {
    /** The step type records themselves, for the pricing store: it prices them in place, so both stores agree on `priced`. */
    stepTypeRecords: (): StepTypeRecord[] => stepTypes,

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
          versions: [],
        };
        records.push(record);
        return { ok: true, body: summaryOf(record) };
      });
    },

    /** A workflow's name, or null when there is none with that id: what a category shows for its workflow. */
    workflowName(id: string): string | null {
      return find(id)?.name ?? null;
    },

    /** A workflow as `GET /workflow/products/{id}/workflow` names it, or null when there is none with that id. */
    workflowRef(id: string): { id: string; key: string; name: string } | null {
      const record = find(id);
      return record ? { id: record.id, key: record.key, name: record.name } : null;
    },

    /**
     * The keys, sorted and once each, of the priced steps that differ between the current versions of two workflows (the
     * one a category leaves, `null` for none, and the one it goes to): what moving it changes in what customers are charged
     * (`workflows.service.ts:requirePricingWrite`). The same comparison as a save's, `pricingChanges`.
     */
    pricedStepChanges(fromId: string | null, toId: string | null): string[] {
      const pricedOf = (id: string | null) =>
        ((id === null ? undefined : find(id))?.versions.at(-1)?.steps ?? [])
          .filter((step) => step.step_type.priced)
          .map((step) => ({ key: step.key, sig: pricingSignature(step.step_type.id, step.runs, step.done_by) }));
      return pricingChanges(pricedOf(fromId), pricedOf(toId));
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
    createDefect(body: unknown, key: string | null = null): Answer<DefectDetail> {
      return once(defectKeys, key, JSON.stringify(body), () => {
        const errors: FieldError[] = [];
        const input = readDefect(body, true, errors);
        if (errors.length > 0) return invalid(errors);

        const same = defects.find((defect) => defect.name.toLowerCase() === input.name.toLowerCase());
        if (same) return failure(409, "A defect with this name already exists", "name_taken", { defect: takenDefect(same) });
        const refused = checkReworkStepType(input.reworkToStepTypeId, null, "rework_to_step_type_id");
        if (refused) return refused;
        const taken = new Set(defects.map((defect) => defect.key));
        if (input.key !== undefined && taken.has(input.key)) return failure(409, `A defect with key ${input.key} already exists`);
        const defect: DefectRecord = {
          id: crypto.randomUUID(),
          key: input.key ?? firstFreeKey(keyFromName(input.name, "defect"), taken),
          name: input.name,
          active: true,
          description: input.description,
          outcome: input.outcome,
          reworkToStepTypeId: input.reworkToStepTypeId,
        };
        defects.push(defect);
        return { ok: true, body: defectView(defect) };
      });
    },

    /** `GET /workflow/defects/{id}` (`defects.service.ts:127-135`): one defect with its defaults, turned off or not. */
    defect(id: string): Answer<DefectDetail> {
      const bad = badId(id);
      if (bad) return bad;
      const defect = defects.find((one) => one.id === id);
      return defect ? { ok: true, body: defectView(defect) } : failure(404, "Defect not found");
    },

    /**
     * `PUT /workflow/defects/{id}` (`defects.service.ts:138-162`): replaces the name and the defaults; what the body leaves out
     * resets (`rework`, no description, the same step). `active` and the key stay. The step type it goes back to must exist
     * (404) and be turned on (400 on `rework_to_step_type_id`) unless the defect already names it.
     */
    replaceDefect(id: string, body: unknown, key: string | null = null): Answer<DefectDetail> {
      return once(replaceDefectKeys, key, JSON.stringify({ id, body }), () => {
        const errors: FieldError[] = UUID.test(id) ? [] : [{ path: "id", message: "Invalid UUID" }];
        const input = readDefect(body, false, errors);
        if (errors.length > 0) return invalid(errors);

        const defect = defects.find((one) => one.id === id);
        if (!defect) return failure(404, "Defect not found");
        const same = defects.find((one) => one.id !== id && one.name.toLowerCase() === input.name.toLowerCase());
        if (same) return failure(409, "A defect with this name already exists", "name_taken", { defect: takenDefect(same) });
        const refused = checkReworkStepType(input.reworkToStepTypeId, defect.reworkToStepTypeId, "rework_to_step_type_id");
        if (refused) return refused;
        defect.name = input.name;
        defect.description = input.description;
        defect.outcome = input.outcome;
        defect.reworkToStepTypeId = input.reworkToStepTypeId;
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
      return startSopFor({ type: "workflow", id }, find(id) !== undefined, "Workflow not found", body, origin, key);
    },

    /**
     * `POST /workflow/workflows/{id}/sop-uploads/{fileId}/versions/{versionId}/complete` (`sop.controller.ts:60-79`): checks
     * what reached storage against what was declared. A file or version this workflow doesn't have is a 404, bytes that are
     * missing or don't match are a 409; completing again answers the version as it is.
     */
    completeSop(id: string, fileId: string, versionId: string): Answer<SopVersion> {
      return completeSopFor({ type: "workflow", id }, find(id) !== undefined, "Workflow not found", fileId, versionId);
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
     * `POST /workflow/step-types` (`workflow-step-types.service.ts:124-171`): a step type with a name and its defaults, not
     * priced; what is left out is empty. A name any step type has, in any case, is a 409 `name_taken` carrying that
     * `step_type` to use instead. No instructions: a step type has none until one is uploaded to it.
     */
    createStepType(body: unknown, key: string | null = null): Answer<StepTypeDetail> {
      return once(stepTypeKeys, key, JSON.stringify(body), () => {
        const errors: FieldError[] = [];
        const input = readStepType(body, false, errors);
        if (errors.length > 0) return invalid(errors);

        const same = stepTypes.find((type) => type.name.toLowerCase() === input.name.toLowerCase());
        if (same) return failure(409, "A step with this name already exists", "name_taken", { step_type: takenStepType(same) });
        const refused = checkDefaults(input, null);
        if (refused) return refused;
        const type: StepTypeRecord = {
          ...newStepType(crypto.randomUUID(), firstFreeKey(keyFromName(input.name, "step"), new Set(stepTypes.map((one) => one.key))), input.name, null),
          description: input.description,
          doneBy: input.doneBy,
          requiredSkillId: input.requiredSkillId,
          expectedMinutes: input.expectedMinutes,
          config: input.config,
        };
        stepTypes.push(type);
        return { ok: true, body: stepTypeDetail(type) };
      });
    },

    /** `GET /workflow/step-types/{id}` (`workflow-step-types.service.ts:114-116`): one step type with every default, turned off or not. */
    stepType(id: string): Answer<StepTypeDetail> {
      const bad = badId(id);
      if (bad) return bad;
      const type = stepTypes.find((one) => one.id === id);
      return type ? { ok: true, body: stepTypeDetail(type) } : failure(404, "Step type not found");
    },

    /**
     * `PUT /workflow/step-types/{id}` (`workflow-step-types.service.ts:177-211`): replaces the name and every default; what the
     * body leaves out resets. `active`, the key and the price stay. The body is checked first (400), then the step type (404),
     * its name (409 `name_taken`, its own case may change), the defaults (`checkDefaults`) and the instructions: none, the ones
     * it has, or a finished upload of this step type (404 when unknown, 400 on `sop_file_version_id` otherwise).
     */
    replaceStepType(id: string, body: unknown, key: string | null = null): Answer<StepTypeDetail> {
      return once(replaceStepTypeKeys, key, JSON.stringify({ id, body }), () => {
        const errors: FieldError[] = UUID.test(id) ? [] : [{ path: "id", message: "Invalid UUID" }];
        const input = readStepType(body, true, errors);
        if (errors.length > 0) return invalid(errors);

        const type = stepTypes.find((one) => one.id === id);
        if (!type) return failure(404, "Step type not found");
        const same = stepTypes.find((one) => one.id !== id && one.name.toLowerCase() === input.name.toLowerCase());
        if (same) return failure(409, "A step with this name already exists", "name_taken", { step_type: takenStepType(same) });
        const refused = checkDefaults(input, type);
        if (refused) return refused;
        if (input.sopFileVersionId !== null && input.sopFileVersionId !== type.sopFileVersionId) {
          const file = files.version(input.sopFileVersionId);
          if (!file) return failure(404, "SOP file version not found");
          if (!(file.kind === "document" && file.stepTypeId === type.id && FINISHED.includes(file.status))) {
            return refuse([{ path: "sop_file_version_id", message: `${input.name}'s instructions must be a finished upload for this step type` }]);
          }
        }
        type.name = input.name;
        type.description = input.description;
        type.doneBy = input.doneBy;
        type.requiredSkillId = input.requiredSkillId;
        type.expectedMinutes = input.expectedMinutes;
        type.sopFileVersionId = input.sopFileVersionId;
        type.config = input.config;
        return { ok: true, body: stepTypeDetail(type) };
      });
    },

    /** `POST /workflow/step-types/{id}/sop-uploads` (`step-type-sop.controller.ts:42-58`): the same upload as a workflow's, owned by the step type. */
    startStepTypeSop(id: string, body: { name: unknown; content_type: unknown; size: unknown }, origin: string, key: string | null = null): Answer<StartSop> {
      return startSopFor({ type: "step_type", id }, stepTypes.some((one) => one.id === id), "Step type not found", body, origin, key);
    },

    /** `POST /workflow/step-types/{id}/sop-uploads/{fileId}/versions/{versionId}/complete` (`step-type-sop.controller.ts:60-84`): completing again answers the version as it is. */
    completeStepTypeSop(id: string, fileId: string, versionId: string): Answer<SopVersion> {
      return completeSopFor({ type: "step_type", id }, stepTypes.some((one) => one.id === id), "Step type not found", fileId, versionId);
    },

    /** `GET /workflow/step-types/{id}/sop` (`step-type-sop.controller.ts:86-100`): a link to the instructions. 404 for none, 409 while the upload isn't finished. */
    stepTypeSop(id: string): Answer<{ url: string; expires_at: string }> {
      const bad = badId(id);
      if (bad) return bad;
      const type = stepTypes.find((one) => one.id === id);
      if (!type) return failure(404, "Step type not found");
      if (type.sopFileVersionId === null) return failure(404, "Step type instructions not found");
      const file = files.version(type.sopFileVersionId);
      if (!file || !FINISHED.includes(file.status)) return failure(409, "Upload not completed");
      return { ok: true, body: files.downloadUrl(type.sopFileVersionId) };
    },

    /**
     * `PUT /workflow/workflows/{id}/steps` (`workflows.service.ts:170-257`): the steps as the workflow's next version.
     * What the body's schema refuses is a 400 first; then the workflow (404), the version it was edited from (409
     * `version_changed`, naming the current one), the step types, defects and SOP files (404; a turned-off step type, a
     * turned-off defect the step's current version doesn't have and a SOP that isn't a finished upload of this workflow
     * are 400, each under its path), the payout step and the skills (400, each under its path). A step sent without
     * `done_by` keeps who does it now; a new one is the partner's. The same `Idempotency-Key` and body replays the first
     * answer (PR #45), so a save sent again after it landed makes no second version.
     *
     * A step's run rule is saved as sent (`chosen` or `not_chosen` with its option values, each one of the catalogue's:
     * an unknown one is a 400 on `steps.N.runs.option_value_ids.M`). A caller without `pricing.write` (`canPrice` false)
     * whose save adds, removes or retypes a priced step, or changes its rule or who does it, gets a 403
     * `pricing_permission_required` naming those steps by key, after every 400 and before anything is saved
     * (`workflows.service.ts:setSteps`, `applicable-steps.ts:pricingChanges`).
     */
    setSteps(id: string, body: SetStepsBody, key: string | null = null, canPrice = true): Answer<WorkflowVersion> {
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
          const owned = file !== null && (file.workflowId === record.id || file.stepTypeId === step.step_type_id);
          if (file && owned && file.kind === "document" && FINISHED.includes(file.status)) return [];
          return [{ path: `steps.${at}.sop_file_version_id`, message: `${step.name}'s instructions must be a finished upload for this workflow or its step type` }];
        });
        if (unfit.length > 0) return refused(unfit);

        // Only the rules sent now name option values: a rule kept from the current version names ones that can't be deleted.
        const unknownValues = body.steps.flatMap((step, at) =>
          step.runs === undefined || step.runs.when === "always"
            ? []
            : step.runs.option_value_ids.flatMap((valueId, valueAt) =>
                optionValue(valueId) === null
                  ? [{ path: `steps.${at}.runs.option_value_ids.${valueAt}`, message: `${step.name} runs on an option value that doesn't exist` }]
                  : [],
              ),
        );
        if (unknownValues.length > 0) return refused(unknownValues);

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

        // Likewise a step sent without `runs` keeps its rule; a new one runs always.
        const rulesBefore = new Map<string, RunRule>((latest?.steps ?? []).map((step) => [step.key, step.runs]));
        const ruleOf = (step: StepInput): RunRule => {
          if (step.runs === undefined) return rulesBefore.get(step.key) ?? { when: "always" };
          if (step.runs.when === "always") return { when: "always" };
          return { when: step.runs.when, option_values: step.runs.option_value_ids.map((valueId) => optionValue(valueId)!) };
        };

        // What customers are charged follows the priced steps, so changing them needs pricing.write; checked before anything is saved.
        if (!canPrice) {
          const was = (latest?.steps ?? []).filter((step) => step.step_type.priced).map((step) => ({ key: step.key, sig: pricingSignature(step.step_type.id, step.runs, step.done_by) }));
          const will = body.steps
            .filter((step) => isPriced(types.get(step.step_type_id)!))
            .map((step) => ({ key: step.key, sig: pricingSignature(step.step_type_id, ruleOf(step), doneBy.get(step.key)!) }));
          const changed = pricingChanges(was, will);
          if (changed.length > 0) {
            return failure(403, "Changing what customers are charged needs pricing.write", "pricing_permission_required", { steps: changed });
          }
        }

        const steps = body.steps.map((step, position) =>
          stepFrom(step, position, types.get(step.step_type_id)!, doneBy.get(step.key)!, ruleOf(step), known, sopOf),
        );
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
      return once(setStepsKeys, key, JSON.stringify({ id, body, canPrice }), run);
    },
  };
}

export type WorkflowsStore = ReturnType<typeof createWorkflowsStore>;
