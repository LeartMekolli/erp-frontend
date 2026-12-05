/**
 * A step type's and a defect's usual settings: copying them into a workflow step (the rules of
 * `GET /workflow/step-types/{id}`'s description, copied, never inherited) and the state the Steps and Defects panels
 * edit before they send a whole `PUT`. Pure: no React, no API.
 */

import type { CreateStepTypeBody, DefectDetail, ReplaceDefectBody, ReplaceStepTypeBody, StepTypeDetail } from "@/lib/api/schema-types";

import type { DoneBy } from "./draft";
import { EMPTY_RULES } from "./rules";
import type { StepRules } from "./rules";

/** The notes shown when a copy leaves something out or changes it. */
export const NOTE = {
  defectOff: (defect: string) => `${defect} is turned off, so it wasn't added.`,
  skillArchived: (skill: string) => `The skill ${skill} is archived, so it wasn't added.`,
  skillOnPartner: (skill: string) => `${skill} wasn't added: partner steps have no skill.`,
  reworkNotEarlier: (defect: string, step: string) => `${defect} goes back to this step: ${step} isn't earlier in this workflow.`,
  reworkStepOff: (defect: string, step: string) => `${defect} goes back to this step: ${step} is turned off.`,
};

type Outcome = "rework" | "scrap" | "continue";
type StepRef = { key: string; stepTypeId: string };
type ReworkTarget = { id: string; name: string; active: boolean };

export interface CopiedStep {
  rules: StepRules;
  doneBy: DoneBy;
  notes: string[];
}

/**
 * The key a rework goes back to: this step's own when nothing is named, else the closest step of the named type at
 * or before this one. A turned-off type, or none such earlier, falls back to this step (`fellBack` says why).
 */
export function reworkKeyFor(
  target: ReworkTarget | null,
  here: { key: string; index: number },
  steps: StepRef[],
): { key: string; fellBack: "later" | "off" | null } {
  if (target === null) return { key: here.key, fellBack: null };
  if (!target.active) return { key: here.key, fellBack: "off" };
  for (let at = Math.min(here.index, steps.length - 1); at >= 0; at -= 1) {
    const step = steps[at]!;
    if (step.stepTypeId === target.id) return { key: step.key, fellBack: null };
  }
  return { key: here.key, fellBack: "later" };
}

/** One defect as a step's rules hold it. `target` is the key to allow as a rework target, null unless it goes back. */
export function copyDefect(
  defect: Pick<DefectDetail, "id" | "name" | "active" | "outcome" | "rework_to_step_type">,
  here: { key: string; index: number },
  steps: StepRef[],
): { row: StepRules["defects"][number]; target: string | null; note: string | null } {
  if (defect.outcome !== "rework") {
    return { row: { defect_id: defect.id, name: defect.name, outcome: defect.outcome, rework_to: null }, target: null, note: null };
  }
  const { key, fellBack } = reworkKeyFor(defect.rework_to_step_type, here, steps);
  const stepName = defect.rework_to_step_type?.name ?? "";
  const note = fellBack === "later" ? NOTE.reworkNotEarlier(defect.name, stepName) : fellBack === "off" ? NOTE.reworkStepOff(defect.name, stepName) : null;
  return { row: { defect_id: defect.id, name: defect.name, outcome: "rework", rework_to: key }, target: key, note };
}

/**
 * A new workflow step from a step type's defaults. The new step goes after `before` (the draft's steps up to it).
 * Everything is copied into new objects, so nothing is shared with the detail. `runs`, the payout step and the
 * description are not copied.
 */
export function copyStep(detail: StepTypeDetail, input: { key: string; doneBy: DoneBy; before: StepRef[] }): CopiedStep {
  const notes: string[] = [];
  const steps: StepRef[] = [...input.before, { key: input.key, stepTypeId: detail.id }];
  const here = { key: input.key, index: input.before.length };

  let skillId: string | null = null;
  const skill = detail.required_skill;
  if (skill !== null) {
    if (skill.archived) notes.push(NOTE.skillArchived(skill.name));
    else if (input.doneBy === "partner") notes.push(NOTE.skillOnPartner(skill.name));
    else skillId = skill.id;
  }

  const defects: StepRules["defects"] = [];
  const targets: string[] = [];
  for (const entry of detail.defects) {
    if (!entry.defect.active) {
      notes.push(NOTE.defectOff(entry.defect.name));
      continue;
    }
    const copy = copyDefect(
      { id: entry.defect.id, name: entry.defect.name, active: true, outcome: entry.outcome, rework_to_step_type: entry.rework_to_step_type },
      here,
      steps,
    );
    defects.push(copy.row);
    if (copy.target !== null && !targets.includes(copy.target)) targets.push(copy.target);
    if (copy.note !== null) notes.push(copy.note);
  }

  const rules: StepRules = {
    checklist: structuredClone(detail.checklist),
    defects,
    rework_targets: targets,
    pass: { ...detail.pass },
    fail: { ...detail.fail },
    sampling: detail.sampling === null ? null : { ...detail.sampling },
    required_skill_id: skillId,
    customer: { ...detail.customer },
    expected_minutes: detail.expected_minutes,
    sop: detail.sop === null ? null : { ...detail.sop },
  };
  return { rules, doneBy: input.doneBy, notes };
}

export interface DefaultDefect {
  defect_id: string;
  name: string;
  outcome: Outcome;
  rework_to_step_type_id: string | null;
}

/** What the step panel edits. `rules.defects` and `rules.rework_targets` stay empty: a step type's defects are `defects`. */
export interface StepDefaults {
  name: string;
  description: string;
  doneBy: DoneBy;
  rules: Omit<StepRules, "rework_targets">;
  defects: DefaultDefect[];
}

/** The panel's state for a saved step type, or the empty new step (done by a partner, as erp-api defaults it). */
export function stepDefaultsOf(detail: StepTypeDetail | null): StepDefaults {
  if (detail === null) {
    const empty = structuredClone(EMPTY_RULES);
    return {
      name: "",
      description: "",
      doneBy: "partner",
      rules: {
        checklist: empty.checklist,
        defects: empty.defects,
        pass: empty.pass,
        fail: empty.fail,
        sampling: empty.sampling,
        required_skill_id: empty.required_skill_id,
        customer: empty.customer,
        expected_minutes: empty.expected_minutes,
        sop: empty.sop,
      },
      defects: [],
    };
  }
  return {
    name: detail.name,
    description: detail.description ?? "",
    doneBy: detail.done_by,
    rules: {
      checklist: structuredClone(detail.checklist),
      defects: [],
      pass: { ...detail.pass },
      fail: { ...detail.fail },
      sampling: detail.sampling === null ? null : { ...detail.sampling },
      required_skill_id: detail.required_skill?.id ?? null,
      customer: { ...detail.customer },
      expected_minutes: detail.expected_minutes,
      sop: detail.sop === null ? null : { ...detail.sop },
    },
    defects: detail.defects.map((entry) => ({
      defect_id: entry.defect.id,
      name: entry.defect.name,
      outcome: entry.outcome,
      rework_to_step_type_id: entry.outcome === "rework" ? (entry.rework_to_step_type?.id ?? null) : null,
    })),
  };
}

/** Everything a new step type sends. A new step has no how-to yet, so no SOP. */
export function createStepBody(state: StepDefaults): CreateStepTypeBody {
  const description = state.description.trim();
  const { rules } = state;
  return {
    name: state.name.trim(),
    description: description === "" ? null : description,
    done_by: state.doneBy,
    required_skill_id: rules.required_skill_id,
    expected_minutes: rules.expected_minutes,
    checklist: rules.checklist,
    defects: state.defects.map((defect) => ({
      defect_id: defect.defect_id,
      outcome: defect.outcome,
      rework_to_step_type_id: defect.outcome === "rework" ? defect.rework_to_step_type_id : null,
    })),
    pass: rules.pass,
    fail: rules.fail,
    customer: rules.customer,
    sampling: rules.sampling,
  };
}

/** The whole set a `PUT` replaces: what's left out resets, so every default is always sent. */
export function stepDefaultsBody(state: StepDefaults): ReplaceStepTypeBody {
  return { ...createStepBody(state), sop_file_version_id: state.rules.sop?.file_version_id ?? null };
}

export interface DefectDefaults {
  name: string;
  description: string;
  outcome: Outcome;
  reworkToStepTypeId: string | null;
}

/** The panel's state for a saved defect, or the empty new one (goes back to the same step, as erp-api defaults it). */
export function defectDefaultsOf(detail: DefectDetail | null): DefectDefaults {
  if (detail === null) return { name: "", description: "", outcome: "rework", reworkToStepTypeId: null };
  return {
    name: detail.name,
    description: detail.description ?? "",
    outcome: detail.outcome,
    reworkToStepTypeId: detail.outcome === "rework" ? (detail.rework_to_step_type?.id ?? null) : null,
  };
}

/** The `POST` and `PUT` body of a defect. Only a rework names a step to go back to. */
export function defectBody(state: DefectDefaults): ReplaceDefectBody {
  const description = state.description.trim();
  return {
    name: state.name.trim(),
    description: description === "" ? null : description,
    outcome: state.outcome,
    rework_to_step_type_id: state.outcome === "rework" ? state.reworkToStepTypeId : null,
  };
}
