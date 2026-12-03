/**
 * A step's rules as the step panel edits them: the types, the empty rules, which section a refused field belongs
 * to, the keys AMI gives checks and answers, and the checks each section's Done makes before anything is kept in
 * the draft. Pure: no React, no API.
 */

import type { ChecklistItem, CustomerView, Evidence, Sampling, SopRef, WorkflowStep } from "@/lib/api/schema-types";

export type SectionKey = "checks" | "failing" | "evidence" | "skill" | "customer";

export interface StepRules {
  checklist: ChecklistItem[];
  defects: { defect_id: string; name: string; outcome: "rework" | "scrap" | "continue"; rework_to: string | null }[];
  rework_targets: string[];
  pass: Evidence;
  fail: Evidence;
  sampling: Sampling | null;
  required_skill_id: string | null;
  customer: CustomerView;
  expected_minutes: string | null;
  /** A saved SOP, or one uploaded in this draft that no version has kept yet. */
  sop: SopRef | { file_id: string; file_version_id: string; name: string; unsaved: true } | null;
}

export const EMPTY_RULES: StepRules = {
  checklist: [],
  defects: [],
  rework_targets: [],
  pass: { min_photos: 0, comment_required: false },
  fail: { min_photos: 0, comment_required: false },
  sampling: null,
  required_skill_id: null,
  customer: { visible: false },
  expected_minutes: null,
  sop: null,
};

/** The rules of a saved step, as the draft starts from them. Copies the lists, so a section edit never reaches the saved version. */
export function rulesOf(step: WorkflowStep): StepRules {
  return {
    checklist: step.checklist.map((item) => ({ ...item })),
    defects: step.defects.map((defect) => ({
      defect_id: defect.defect_id,
      name: defect.name,
      outcome: defect.outcome,
      rework_to: defect.rework_to,
    })),
    rework_targets: [...step.rework_targets],
    pass: { ...step.pass },
    fail: { ...step.fail },
    sampling: step.sampling === null ? null : { ...step.sampling },
    required_skill_id: step.required_skill_id,
    customer: { ...step.customer },
    expected_minutes: step.expected_minutes,
    sop: step.sop,
  };
}

interface SectionValues {
  checks: Pick<StepRules, "checklist">;
  failing: Pick<StepRules, "defects" | "rework_targets">;
  evidence: Pick<StepRules, "pass" | "fail" | "sampling">;
  skill: Pick<StepRules, "required_skill_id">;
  customer: Pick<StepRules, "customer" | "expected_minutes" | "sop">;
}

/** The part of the rules one section owns. */
export type SectionValue<S extends SectionKey> = SectionValues[S];

/** The section an erp-api refusal's field belongs to, from a path like `steps.3.checklist.2.options`; null when no section owns it. */
export function sectionOf(path: string): SectionKey | null {
  const field = path.replace(/^steps\.\d+\./, "").split(".")[0];
  switch (field) {
    case "checklist":
      return "checks";
    case "defects":
    case "rework_targets":
      return "failing";
    case "pass":
    case "fail":
    case "sampling":
      return "evidence";
    case "required_skill_id":
      return "skill";
    case "customer":
    case "expected_minutes":
    case "sop_file_version_id":
      return "customer";
    default:
      return null;
  }
}

/** erp-api's `keyFromName` leaves room under the 64 characters for a `_<n>` suffix. */
const BASE_LENGTH = 58;

/** The words of a label as a key: accents dropped, lowercase, anything else between letters and digits one `_`. */
function keyBase(label: string, fallback: string): string {
  const words = label
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const key = /^[a-z]/.test(words) ? words : words ? `${fallback}_${words}` : fallback;
  return key.slice(0, BASE_LENGTH).replace(/_+$/, "");
}

/**
 * A key for a new check or answer from its label, free among `taken`: `surface`, then `surface_2`, `surface_3`…
 * `taken` holds every key the step's saved version had plus the ones already in the form, so a removed one's key is
 * never handed out again. Only for new ones: a key never changes once saved.
 */
export function keyFor(label: string, taken: ReadonlySet<string>, fallback: "check" | "answer"): string {
  const base = keyBase(label, fallback);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

// erp-api's `amountSchema` (`pricing/decimals.ts`): plain, no sign, no exponent, up to 12 digits and 6 places.
const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;

/** Typed text as an erp-api decimal: empty is none, otherwise it's kept as typed (trimmed). A comma, words or an exponent are refused. */
export function decimalOrNull(text: string): { ok: true; value: string | null } | { ok: false } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  return AMOUNT.test(trimmed) ? { ok: true, value: trimmed } : { ok: false };
}

/** Compares two decimals that passed `AMOUNT` as digit strings, so no float is ever involved. */
function compareDecimals(a: string, b: string): number {
  const [aInt = "", aFrac = ""] = a.split(".");
  const [bInt = "", bFrac = ""] = b.split(".");
  const places = Math.max(aFrac.length, bFrac.length);
  const digits = Math.max(aInt.length, bInt.length) + places;
  // Same digit count on both sides, so comparing the strings compares the numbers.
  const left = (aInt + aFrac.padEnd(places, "0")).padStart(digits, "0");
  const right = (bInt + bFrac.padEnd(places, "0")).padStart(digits, "0");
  return left < right ? -1 : left > right ? 1 : 0;
}

/** One thing to fix. `at` names the field the text goes under, for example `2.label`, `2.options.1.label` or `sampling.inspect`. */
export interface FormError {
  at: string;
  text: string;
}

const NOT_A_NUMBER = "Enter a number, such as 2.5";

/** What Done on Checks refuses. `at` starts with the check's index in the list (`2.min`); the list itself is `checklist`. */
export function checkChecks(value: SectionValue<"checks">): FormError[] {
  const errors: FormError[] = [];
  if (value.checklist.length > 50) errors.push({ at: "checklist", text: "Up to 50 checks" });
  value.checklist.forEach((item, index) => {
    const label = item.label.trim();
    if (label === "") errors.push({ at: `${index}.label`, text: "Enter a label" });
    else if (label.length > 200) errors.push({ at: `${index}.label`, text: "Up to 200 characters" });
    if (item.kind === "choice") {
      if (item.options.length < 2) errors.push({ at: `${index}.options`, text: "Add at least 2 answers" });
      if (item.options.length > 20) errors.push({ at: `${index}.options`, text: "Up to 20 answers" });
      item.options.forEach((option, at) => {
        const text = option.label.trim();
        if (text === "") errors.push({ at: `${index}.options.${at}.label`, text: "Enter a label" });
        else if (text.length > 200) errors.push({ at: `${index}.options.${at}.label`, text: "Up to 200 characters" });
      });
      if (!item.options.some((option) => option.passing)) errors.push({ at: `${index}.options`, text: "Mark at least one answer as passing" });
    }
    if (item.kind === "number") {
      const low = decimalOrNull(item.min ?? "");
      const high = decimalOrNull(item.max ?? "");
      if (!low.ok) errors.push({ at: `${index}.min`, text: NOT_A_NUMBER });
      if (!high.ok) errors.push({ at: `${index}.max`, text: NOT_A_NUMBER });
      if (low.ok && high.ok && low.value !== null && high.value !== null && compareDecimals(low.value, high.value) > 0) {
        errors.push({ at: `${index}.min`, text: "The lowest can’t be above the highest" });
      }
    }
  });
  return errors;
}

/**
 * What Done on When a piece fails refuses. `stepKeys` are the workflow's step keys in order, `at` is this step's
 * index among them, and `names` maps a step key to its name. A defect that goes back (or a pick under May go back
 * to) has to be this step or an earlier one, since erp-api refuses a later one.
 */
export function checkFailing(value: SectionValue<"failing">, stepKeys: string[], at: number, names: Map<string, string>): FormError[] {
  const errors: FormError[] = [];
  if (value.defects.length > 50) errors.push({ at: "defects", text: "Up to 50 defects" });
  const known = (key: string) => stepKeys.indexOf(key) >= 0;
  const later = (key: string) => stepKeys.indexOf(key) > at;
  value.defects.forEach((defect, index) => {
    if (defect.outcome !== "rework") return;
    if (defect.rework_to === null || !known(defect.rework_to)) {
      errors.push({ at: `defects.${index}.rework_to`, text: "Pick where it goes back to" });
    } else if (later(defect.rework_to)) {
      errors.push({ at: `defects.${index}.rework_to`, text: `${defect.name} can only go back to this step or an earlier one.` });
    }
  });
  value.rework_targets.forEach((key) => {
    if (!later(key)) return;
    errors.push({ at: `rework_targets.${key}`, text: `${names.get(key) ?? key} can only be this step or an earlier one.` });
  });
  return errors;
}

/** What Done on Photos, comments and sampling refuses. */
export function checkEvidence(value: SectionValue<"evidence">): FormError[] {
  const errors: FormError[] = [];
  if (value.pass.min_photos > 20) errors.push({ at: "pass.min_photos", text: "Up to 20 photos" });
  if (value.fail.min_photos > 20) errors.push({ at: "fail.min_photos", text: "Up to 20 photos" });
  const sampling = value.sampling;
  if (sampling !== null) {
    if (sampling.inspect < 1) errors.push({ at: "sampling.inspect", text: "Check at least 1 piece" });
    else if (sampling.inspect > sampling.of_every) errors.push({ at: "sampling.inspect", text: "The first number can’t be above the second" });
    if (sampling.of_every > 100_000) errors.push({ at: "sampling.of_every", text: "Up to 100,000 pieces" });
  }
  return errors;
}

/** What Done on Customer and timing refuses. */
export function checkCustomer(value: SectionValue<"customer">): FormError[] {
  const errors: FormError[] = [];
  if (value.customer.visible) {
    const name = value.customer.name.trim();
    if (name === "") errors.push({ at: "customer.name", text: "Enter what customers see" });
    else if (name.length > 200) errors.push({ at: "customer.name", text: "Up to 200 characters" });
  }
  if (value.expected_minutes !== null) {
    const minutes = decimalOrNull(value.expected_minutes);
    if (!minutes.ok) errors.push({ at: "expected_minutes", text: NOT_A_NUMBER });
    else if (minutes.value !== null && /^0+(\.0+)?$/.test(minutes.value)) errors.push({ at: "expected_minutes", text: "Enter a number above 0" });
  }
  return errors;
}
