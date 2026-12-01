/**
 * The draft of a workflow edit: the saved version plus the changes made since, replayed on demand. The steps on
 * screen, the change count, Undo, "undo this one change" and the rule problems all come from replaying, so a
 * change never has to know about the others. Pure: no React, no API.
 */

import type { SetStepsBody, StepInput, WorkflowDetail, WorkflowStep, WorkflowStepType } from "@/lib/api/schema-types";

export type DoneBy = "partner" | "workspace";

export interface DraftStep {
  key: string;
  name: string;
  stepType: WorkflowStepType;
  doneBy: DoneBy;
  /** The saved step's rules, sent back unchanged; null for a step added in this draft. */
  saved: WorkflowStep | null;
}

export type Change =
  | { kind: "add"; key: string; stepType: WorkflowStepType; doneBy: DoneBy }
  | { kind: "move"; key: string; to: number }
  | { kind: "remove"; key: string }
  | { kind: "rename"; key: string; name: string }
  | { kind: "who"; key: string; doneBy: DoneBy };

export interface Draft {
  base: DraftStep[];
  payoutStep: string | null;
  basedOn: number | null;
  changes: Change[];
}

export type ProblemKind = "rework_later" | "rework_gone" | "skill_on_partner" | "payout_gone" | "payout_in_house";

export interface Problem {
  /** The step the problem sits on; null when its row is gone (a removed payout step). */
  stepKey: string | null;
  kind: ProblemKind;
  text: string;
  /** Index in `changes` of the change that brought the problem to how it stands now (the latest one that made it appear). */
  cause: number;
}

const MAX_KEY = 64;

export function draftFrom(workflow: WorkflowDetail): Draft {
  const version = workflow.current_version;
  return {
    base: (version?.steps ?? []).map((step) => ({
      key: step.key,
      name: step.name,
      stepType: step.step_type,
      doneBy: step.done_by,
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
      return [...steps, { key: change.key, name: change.stepType.name, stepType: change.stepType, doneBy: change.doneBy, saved: null }];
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
  }
}

/** The steps on screen: the saved ones with every change replayed. A change whose step is gone does nothing. */
export function stepsOf(draft: Draft): DraftStep[] {
  return draft.changes.reduce(apply, draft.base);
}

/** Whether the steps on screen are the saved ones exactly: same steps, order, names and who does them. */
function unchanged(draft: Draft): boolean {
  const steps = stepsOf(draft);
  return (
    steps.length === draft.base.length &&
    steps.every((step, index) => {
      const saved = draft.base[index]!;
      return step.saved === saved.saved && step.key === saved.key && step.name === saved.name && step.doneBy === saved.doneBy;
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

/** The saved payout step while it's still a partner step here. */
export function payoutKey(draft: Draft): string | null {
  if (draft.payoutStep === null) return null;
  const step = stepsOf(draft).find((one) => one.key === draft.payoutStep);
  return step?.doneBy === "partner" ? step.key : null;
}

type Found = Omit<Problem, "cause">;

function found(draft: Draft): Found[] {
  const steps = stepsOf(draft);
  const nameOf = (key: string) => steps.find((s) => s.key === key)?.name ?? draft.base.find((s) => s.key === key)?.name ?? key;
  const list: Found[] = [];

  steps.forEach((step, index) => {
    const saved = step.saved;
    if (saved === null) return;
    for (const target of saved.rework_targets) {
      if (target === step.key) continue;
      const at = steps.findIndex((one) => one.key === target);
      if (at >= 0 && at <= index) continue;
      const kind = at < 0 ? "rework_gone" : "rework_later";
      const tail = at < 0 ? "which isn't in the workflow anymore." : "which now comes after it.";
      const defects = saved.defects.filter((defect) => defect.rework_to === target);
      // A defect is one thing ("Porosity goes back"); with none named, the subject is plural ("Failed pieces go back").
      const subjects = defects.length > 0 ? defects.map((defect) => `${defect.name} goes`) : ["Failed pieces go"];
      for (const subject of subjects) {
        list.push({ stepKey: step.key, kind, text: `${subject} back to ${nameOf(target)}, ${tail}` });
      }
    }
    if (step.doneBy === "partner" && saved.required_skill_id !== null) {
      list.push({ stepKey: step.key, kind: "skill_on_partner", text: "Only in-house steps can require a skill, and this one does." });
    }
  });

  if (draft.payoutStep !== null) {
    const payout = steps.find((step) => step.key === draft.payoutStep);
    if (!payout) {
      list.push({
        stepKey: null,
        kind: "payout_gone",
        text: `Partners were paid when ${nameOf(draft.payoutStep)} passed, and it’s gone from the workflow.`,
      });
    } else if (payout.doneBy !== "partner") {
      list.push({
        stepKey: payout.key,
        kind: "payout_in_house",
        text: `Partners are paid when ${payout.name} passes, so it has to stay a partner step.`,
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

function inputOf(step: DraftStep): StepInput {
  const { saved } = step;
  if (saved === null) return { key: step.key, name: step.name, step_type_id: step.stepType.id, done_by: step.doneBy };
  return {
    key: step.key,
    name: step.name,
    step_type_id: step.stepType.id,
    checklist: saved.checklist,
    defects: saved.defects.map((defect) => ({
      defect_id: defect.defect_id,
      outcome: defect.outcome,
      ...(defect.rework_to === null ? {} : { rework_to: defect.rework_to }),
    })),
    rework_targets: saved.rework_targets,
    pass: saved.pass,
    fail: saved.fail,
    sop_file_version_id: saved.sop_file_version_id,
    expected_minutes: saved.expected_minutes,
    customer: saved.customer,
    done_by: step.doneBy,
    required_skill_id: saved.required_skill_id,
    sampling: saved.sampling,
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
