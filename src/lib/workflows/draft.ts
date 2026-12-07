/**
 * The draft of a workflow edit: the saved version plus the changes made since, replayed on demand. The steps on
 * screen, the change count, Undo, "undo this one change" and the rule problems all come from replaying, so a
 * change never has to know about the others. Pure: no React, no API.
 */

import type { SetStepsBody, StepInput, StepTypeRef, WorkflowDetail, WorkflowStep } from "@/lib/api/schema-types";

import { rulesOf } from "./rules";
import type { SectionKey, SectionValue, StepRules } from "./rules";

export type DoneBy = "partner" | "workspace";

/** When a step runs: always, or only when (`chosen`) or unless (`not_chosen`) any of the option values is picked. */
export type RunRule = { when: "always" } | { when: "chosen" | "not_chosen"; values: { id: string; name: string }[] };

export interface DraftStep {
  key: string;
  name: string;
  stepType: StepTypeRef;
  doneBy: DoneBy;
  /** When the step runs; a step added in this draft runs always. */
  runs: RunRule;
  /** The step's rules as the draft has them: the saved ones to start with, then changed section by section. */
  rules: StepRules;
  /** What the copy of the step type's usual settings left out or changed; empty for a saved step. */
  notes: string[];
  /** The saved step this one started from; null for a step added in this draft. */
  saved: WorkflowStep | null;
}

export type Change =
  | { kind: "add"; key: string; stepType: StepTypeRef; doneBy: DoneBy; rules: StepRules; notes: string[] }
  | { kind: "move"; key: string; to: number }
  | { kind: "remove"; key: string }
  | { kind: "rename"; key: string; name: string }
  | { kind: "who"; key: string; doneBy: DoneBy }
  | { kind: "runs"; key: string; runs: RunRule }
  // `notes` are what adding something in the section changed from its usual settings; they join the step's notes.
  | { kind: "section"; key: string; section: SectionKey; value: SectionValue<SectionKey>; notes?: string[] }
  | { kind: "payout"; key: string };

export interface Draft {
  base: DraftStep[];
  payoutStep: string | null;
  basedOn: number | null;
  changes: Change[];
}

export type ProblemKind = "rework_later" | "rework_gone" | "rework_target_missing" | "skill_on_partner" | "payout_gone" | "payout_in_house";

export interface Problem {
  /** The step the problem sits on; null when its row is gone (a removed payout step). */
  stepKey: string | null;
  kind: ProblemKind;
  text: string;
  /** The section of the step panel that fixes it; null for the payout problems, which are fixed elsewhere. */
  section: SectionKey | null;
  /** Index in `changes` of the change that brought the problem to how it stands now (the latest one that made it appear). */
  cause: number;
}

const MAX_KEY = 64;

/** A saved step's rule as the draft holds it: the option values by id and name. */
function runRuleOf(step: WorkflowStep): RunRule {
  return step.runs.when === "always" ? { when: "always" } : { when: step.runs.when, values: step.runs.option_values.map(({ id, name }) => ({ id, name })) };
}

/** A rule as text that is the same exactly when the rules are: the values in any order count as the same rule. */
function runRuleKey(rule: RunRule): string {
  return rule.when === "always" ? "always" : `${rule.when}:${rule.values.map((value) => value.id).sort().join(",")}`;
}

export function draftFrom(workflow: WorkflowDetail): Draft {
  const version = workflow.current_version;
  return {
    base: (version?.steps ?? []).map((step) => ({
      key: step.key,
      name: step.name,
      stepType: step.step_type,
      doneBy: step.done_by,
      runs: runRuleOf(step),
      rules: rulesOf(step),
      notes: [],
      saved: step,
    })),
    payoutStep: version?.payout_step ?? null,
    basedOn: version?.number ?? null,
    changes: [],
  };
}

function apply(steps: DraftStep[], change: Change): DraftStep[] {
  const at = steps.findIndex((step) => step.key === change.key);
  switch (change.kind) {
    case "add":
      if (at >= 0) return steps;
      // The change's rules may be shared with other adds or with EMPTY_RULES, so each replay gives the step its own copy.
      return [
        ...steps,
        {
          key: change.key,
          name: change.stepType.name,
          stepType: change.stepType,
          doneBy: change.doneBy,
          // A step added to a workflow runs always (erp-api leaves `runs` out of the copy of a step type's defaults).
          runs: { when: "always" },
          rules: structuredClone(change.rules),
          notes: [...change.notes],
          saved: null,
        },
      ];
    case "move": {
      if (at < 0) return steps;
      const rest = steps.filter((_, index) => index !== at);
      const to = Math.max(0, Math.min(change.to, rest.length));
      return [...rest.slice(0, to), steps[at]!, ...rest.slice(to)];
    }
    case "remove":
      return at < 0 ? steps : steps.filter((_, index) => index !== at);
    case "rename":
      return at < 0 ? steps : steps.map((step, index) => (index === at ? { ...step, name: change.name } : step));
    case "who":
      return at < 0 ? steps : steps.map((step, index) => (index === at ? { ...step, doneBy: change.doneBy } : step));
    case "runs":
      return at < 0 ? steps : steps.map((step, index) => (index === at ? { ...step, runs: structuredClone(change.runs) } : step));
    case "section":
      // A section's value is the part of the rules it owns: it replaces that part and leaves the rest.
      return at < 0
        ? steps
        : steps.map((step, index) =>
            index === at
              ? {
                  ...step,
                  rules: { ...step.rules, ...change.value },
                  // A note already on the step isn't said twice.
                  notes: [...step.notes, ...(change.notes ?? []).filter((note) => !step.notes.includes(note))],
                }
              : step,
          );
    case "payout":
      // Which step is paid is not a property of a step: `chosenPayout` reads it from the changes.
      return steps;
  }
}

/** The step partners are paid at: the latest `payout` change, else the saved one. It may not be a partner step (a problem). */
function chosenPayout(draft: Draft): string | null {
  for (let at = draft.changes.length - 1; at >= 0; at -= 1) {
    const change = draft.changes[at]!;
    if (change.kind === "payout") return change.key;
  }
  return draft.payoutStep;
}

/** The steps on screen: the saved ones with every change replayed. A change whose step is gone does nothing. */
export function stepsOf(draft: Draft): DraftStep[] {
  return draft.changes.reduce(apply, draft.base);
}

/**
 * The step partners are paid at once erp-api has resolved it (`payoutStepId`): the named one, else the last partner
 * step, else none. A saved version names none only when the version holds no explicit one, which means the default.
 */
function effectivePayout(steps: DraftStep[], named: string | null): string | null {
  return named ?? steps.filter((step) => step.doneBy === "partner").at(-1)?.key ?? null;
}

/** Whether the steps on screen are the saved ones exactly: same steps, order, names, who does them, rules and payout step. */
function unchanged(draft: Draft): boolean {
  const steps = stepsOf(draft);
  return (
    // Choosing the step the saved version pays at by default is no change, even when the version doesn't name it.
    effectivePayout(steps, chosenPayout(draft)) === effectivePayout(draft.base, draft.payoutStep) &&
    steps.length === draft.base.length &&
    steps.every((step, index) => {
      const saved = draft.base[index]!;
      return (
        step.saved === saved.saved &&
        step.key === saved.key &&
        step.name === saved.name &&
        step.doneBy === saved.doneBy &&
        runRuleKey(step.runs) === runRuleKey(saved.runs) &&
        // Same shape and key order on both sides, so the text of each is the same exactly when the rules are.
        JSON.stringify(step.rules) === JSON.stringify(saved.rules)
      );
    })
  );
}

/**
 * Changes that add up to nothing (Move down then Move up, a step added then removed) are dropped, so the count
 * says 0 and nothing can be saved as an identical version.
 */
function settled(draft: Draft): Draft {
  return draft.changes.length > 0 && unchanged(draft) ? { ...draft, changes: [] } : draft;
}

export function withChange(draft: Draft, change: Change): Draft {
  return settled({ ...draft, changes: [...draft.changes, change] });
}

export function undoLast(draft: Draft): Draft {
  return settled({ ...draft, changes: draft.changes.slice(0, -1) });
}

/**
 * The draft as if the change at `index` had never been made. Changes that depended on it (a rename of a step
 * that was never added) go with it, silently, so the count drops by all of them. So do changes left adding up to nothing.
 */
export function without(draft: Draft, index: number): Draft {
  let steps = draft.base;
  const changes: Change[] = [];
  draft.changes.forEach((change, at) => {
    if (at === index) return;
    if (change.kind !== "add" && !steps.some((step) => step.key === change.key)) return;
    changes.push(change);
    steps = apply(steps, change);
  });
  return settled({ ...draft, changes });
}

/** Keys of saved steps whose place among the saved steps still here differs from the saved order. */
export function moved(draft: Draft): Set<string> {
  const now = stepsOf(draft).filter((step) => step.saved !== null);
  const here = new Set(now.map((step) => step.key));
  const before = draft.base.filter((step) => here.has(step.key));
  return new Set(now.filter((step, index) => before[index]?.key !== step.key).map((step) => step.key));
}

export function added(draft: Draft): Set<string> {
  return new Set(
    stepsOf(draft)
      .filter((step) => step.saved === null)
      .map((step) => step.key),
  );
}

/** The step partners are paid at (the latest `payout` change, else the saved one), while it's a partner step here. */
export function payoutKey(draft: Draft): string | null {
  const chosen = chosenPayout(draft);
  if (chosen === null) return null;
  const step = stepsOf(draft).find((one) => one.key === chosen);
  return step?.doneBy === "partner" ? step.key : null;
}

type Found = Omit<Problem, "cause">;

function found(draft: Draft): Found[] {
  const steps = stepsOf(draft);
  const nameOf = (key: string) => steps.find((s) => s.key === key)?.name ?? draft.base.find((s) => s.key === key)?.name ?? key;
  const list: Found[] = [];

  steps.forEach((step, index) => {
    const { rules } = step;
    for (const target of rules.rework_targets) {
      if (target === step.key) continue;
      const at = steps.findIndex((one) => one.key === target);
      if (at >= 0 && at <= index) continue;
      const kind = at < 0 ? "rework_gone" : "rework_later";
      const tail = at < 0 ? "which isn't in the workflow anymore." : "which now comes after it.";
      const defects = rules.defects.filter((defect) => defect.rework_to === target);
      // A defect is one thing ("Porosity goes back"); with none named, the subject is plural ("Failed pieces go back").
      const subjects = defects.length > 0 ? defects.map((defect) => `${defect.name} goes`) : ["Failed pieces go"];
      for (const subject of subjects) {
        list.push({ stepKey: step.key, kind, text: `${subject} back to ${nameOf(target)}, ${tail}`, section: "failing" });
      }
    }
    // Section values can't produce this, but a saved version made elsewhere could.
    for (const defect of rules.defects) {
      if (defect.rework_to === null || rules.rework_targets.includes(defect.rework_to)) continue;
      list.push({
        stepKey: step.key,
        kind: "rework_target_missing",
        text: `${defect.name} goes back to ${nameOf(defect.rework_to)}, which this step doesn't allow.`,
        section: "failing",
      });
    }
    if (step.doneBy === "partner" && rules.required_skill_id !== null) {
      list.push({ stepKey: step.key, kind: "skill_on_partner", text: "Only in-house steps can require a skill, and this one does.", section: "skill" });
    }
  });

  const payoutStep = chosenPayout(draft);
  if (payoutStep !== null) {
    const payout = steps.find((step) => step.key === payoutStep);
    if (!payout) {
      list.push({
        stepKey: null,
        kind: "payout_gone",
        text: `Partners were paid when ${nameOf(payoutStep)} passed, and it’s gone from the workflow.`,
        section: null,
      });
    } else if (payout.doneBy !== "partner") {
      list.push({
        stepKey: payout.key,
        kind: "payout_in_house",
        text: `Partners are paid when ${payout.name} passes, so it has to stay a partner step.`,
        section: null,
      });
    }
  }
  return list;
}

/**
 * What the draft would break on save, each with the change that causes it now: the latest one after which the
 * problem is there and stayed there. A problem that came, went and came back points at the change that brought
 * it back, so undoing that one really clears it.
 */
export function problems(draft: Draft): Problem[] {
  const now = found(draft);
  if (now.length === 0) return [];
  // `before[n]` is what the first `n` changes alone would break.
  const before = draft.changes.map((_, n) => found({ ...draft, changes: draft.changes.slice(0, n) }));
  return now.map((problem) => {
    let from = draft.changes.length;
    while (from > 0 && before[from - 1]!.some((one) => one.kind === problem.kind && one.stepKey === problem.stepKey)) from -= 1;
    return { ...problem, cause: Math.max(from - 1, 0) };
  });
}

/** The section titles as the change list names them, lowercased. */
const SECTION_WORDS: Record<SectionKey, string> = {
  checks: "checks",
  failing: "when a piece fails",
  evidence: "photos, comments and sampling",
  skill: "who may do it",
  customer: "customer and timing",
};

/** One change in words, for the list of unsaved changes: "Final QC: checks changed", "Finish: partners paid here". */
export function changeText(change: Change, steps: DraftStep[]): string {
  const name = steps.find((step) => step.key === change.key)?.name ?? change.key;
  switch (change.kind) {
    case "section":
      return `${name}: ${SECTION_WORDS[change.section]} changed`;
    case "payout":
      return `${name}: partners paid here`;
    case "add":
      return `${name}: added`;
    case "move":
      return `${name}: moved`;
    case "remove":
      return `${name}: removed`;
    case "rename":
      return `${name}: renamed`;
    case "who":
      return `${name}: who does it changed`;
    case "runs":
      return `${name}: when it runs changed`;
  }
}

function inputOf(step: DraftStep): StepInput {
  const { rules } = step;
  return {
    key: step.key,
    name: step.name,
    step_type_id: step.stepType.id,
    // Always sent, even unchanged: erp-api compares it with the current version, so the same rule is no pricing change.
    runs: step.runs.when === "always" ? { when: "always" } : { when: step.runs.when, option_value_ids: step.runs.values.map((value) => value.id) },
    checklist: rules.checklist,
    defects: rules.defects.map((defect) => ({
      defect_id: defect.defect_id,
      outcome: defect.outcome,
      ...(defect.rework_to === null ? {} : { rework_to: defect.rework_to }),
    })),
    rework_targets: rules.rework_targets,
    pass: rules.pass,
    fail: rules.fail,
    // A saved SOP's version, or the one uploaded in this draft; a saved step from before `sop` existed counts as none.
    sop_file_version_id: rules.sop?.file_version_id ?? null,
    expected_minutes: rules.expected_minutes,
    customer: rules.customer,
    done_by: step.doneBy,
    // A partner step that has a skill still sends it, so the problem shows it instead of the skill being dropped quietly.
    ...(step.doneBy === "workspace" || step.saved !== null || rules.required_skill_id !== null ? { required_skill_id: rules.required_skill_id } : {}),
    sampling: rules.sampling,
  };
}

/** The `PUT /workflow/workflows/:id/steps` body for the draft as it stands. */
export function stepsBody(draft: Draft): SetStepsBody {
  const payout = payoutKey(draft);
  return {
    steps: stepsOf(draft).map(inputOf),
    ...(payout === null ? {} : { payout_step: payout }),
    based_on_version: draft.basedOn,
  };
}

/** A key for a new step of a type: the type's key, or its key cut to 60 characters and numbered `_2`, `_3`… when taken. */
export function newStepKey(stepTypeKey: string, taken: Set<string>): string {
  if (!taken.has(stepTypeKey)) return stepTypeKey;
  const base = stepTypeKey.slice(0, MAX_KEY - 4);
  for (let n = 2; ; n += 1) {
    const key = `${base}_${n}`;
    if (!taken.has(key)) return key;
  }
}
