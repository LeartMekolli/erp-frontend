/** A workflow's steps and rules in plain English. Pure: the screens ask for a line and print it. */

import type { ChecklistItem, StepTypeUsage, WorkflowSkill, WorkflowStep } from "@/lib/api/schema-types";
import { formatDayMonth } from "@/lib/format/dates";

import type { Change, DraftStep } from "./draft";
import type { SectionKey } from "./rules";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "A", "A and B", "A, B and C". */
function andList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The Used in column's list: "A, B", but "A, B and C" from three items on (the approved mock). */
function usedList(items: string[]): string {
  return items.length >= 3 ? andList(items) : items.join(", ");
}

/** Where a step type is used, in order: workflows (once each), category chains, product chains, option values. */
function usageItems(usage: StepTypeUsage): string[] {
  return [
    ...new Set(usage.workflows.map((use) => use.workflow.name)),
    ...usage.categories.map((category) => `the ${category.name} chain`),
    ...usage.products.map((product) => `the ${product.name} chain`),
    ...usage.option_values.map((value) => `${value.option.name}: ${value.name}`),
  ];
}

/**
 * A step's Used in cell. `line` is where it's used (null when nowhere; the caller words that); `renamed` has one
 * line for each workflow that calls the step something other than `listName`, which is how the list names it.
 */
export function stepUsedIn(usage: StepTypeUsage, listName: string): { line: string | null; renamed: string[] } {
  const items = usageItems(usage);
  const renamed = usage.workflows
    .filter((use) => use.step.name !== listName)
    .map((use) => `Called “${use.step.name}” in ${use.workflow.name}`);
  return { line: items.length === 0 ? null : usedList(items), renamed: [...new Set(renamed)] };
}

/** A defect's Used in cell: its steps by workflow ("Casting and Final QC in Cast metal parts"); null when nowhere. */
export function defectUsedIn(usage: { workflows: { workflow: { name: string }; step: { name: string } }[] }): string | null {
  const byWorkflow = new Map<string, string[]>();
  for (const use of usage.workflows) {
    const steps = byWorkflow.get(use.workflow.name) ?? [];
    if (!steps.includes(use.step.name)) steps.push(use.step.name);
    byWorkflow.set(use.workflow.name, steps);
  }
  if (byWorkflow.size === 0) return null;
  return [...byWorkflow].map(([workflow, steps]) => `${andList(steps)} in ${workflow}`).join(", ");
}

/** Why a step type can't be turned off yet. */
export function inUseText(usage: StepTypeUsage): string {
  return `Used in ${andList(usageItems(usage))}. Change those first, then turn it off.`;
}

/** Who may do a step: anyone, or the skill it requires (an archived one is said so). */
export function skillText(skillId: string | null, skills: Map<string, WorkflowSkill>): string {
  if (skillId === null) return "Anyone";
  const skill = skills.get(skillId);
  if (!skill) return "Requires a skill that’s no longer listed";
  return skill.archived
    ? `Requires ${skill.name}, which is archived: only the owner can pass pieces here.`
    : `Requires ${skill.name}`;
}

/** A section's title in the step panel. */
export function sectionTitle(section: SectionKey): string {
  switch (section) {
    case "checks":
      return "Checks";
    case "failing":
      return "When a piece fails";
    case "evidence":
      return "Photos, comments and sampling";
    case "skill":
      return "Who may do it";
    case "customer":
      return "Customer and timing";
  }
}

/** What kind of answer a check takes. */
export function checkKindText(kind: ChecklistItem["kind"]): string {
  switch (kind) {
    case "choice":
      return "Pick one";
    case "yes_no":
      return "Yes/No";
    case "number":
      return "A number";
    case "text":
      return "Text";
  }
}

/** What uses a workflow: its categories, then its own products; null when nothing does (the caller words that). */
export function usedByText(usage: { categories: { name: string }[]; own_products_count: number }): string | null {
  const categories = usage.categories.map((category) => category.name).join(", ");
  const products = usage.own_products_count > 0 ? plural(usage.own_products_count, "product") : "";
  if (categories && products) return `${categories} and ${products}`;
  return categories || products || null;
}

/** `4 · saved 30 Nov`, or `Not saved yet` before the first version. */
export function versionText(version: number | null, changedAt: string | null, timeZone: string): string {
  if (version === null) return "Not saved yet";
  if (changedAt === null) return String(version);
  return `${version} · saved ${formatDayMonth(changedAt, timeZone)}`;
}

/** A step's second line in the outline: who does it, when it runs, then the tags. */
export function stepLine(step: DraftStep, opts: { paid: boolean; moved: boolean }): string {
  return [
    step.doneBy === "partner" ? "Partner" : "In-house",
    step.stepType.priced ? "Runs when priced" : "Always runs",
    ...(opts.paid ? ["Partner paid here"] : []),
    ...(opts.moved ? ["Moved"] : []),
  ].join(" · ");
}

/** What a check asks and what passes, in the approved mock's words: `Pick one: Smooth ✓ · Pitted`, `Yes/No: Yes passes`, `A number: 52 to 54 mm`. */
export function checkSummary(item: ChecklistItem): string {
  switch (item.kind) {
    case "yes_no":
      return `Yes/No: ${item.passing_answer ? "Yes" : "No"} passes`;
    case "choice":
      return `Pick one: ${item.options.map((option) => (option.passing ? `${option.label} ✓` : option.label)).join(" · ")}`;
    case "number": {
      const { min, max, unit } = item;
      let range = "";
      if (min !== null && max !== null) range = `${min} to ${max}`;
      else if (min !== null) range = `at least ${min}`;
      else if (max !== null) range = `at most ${max}`;
      const measured = unit ? (range ? `${range} ${unit}` : `in ${unit}`) : range;
      return measured ? `A number: ${measured}` : "A number";
    }
    case "text":
      return "Text: any answer passes";
  }
}

/** One checklist item as the step reads: what is asked, what passes, whether it has to be answered. */
export function checkText(item: WorkflowStep["checklist"][number]): string {
  const need = item.required ? "Required" : "Optional";
  return item.kind === "text" ? `Text · ${need}` : `${checkSummary(item)} · ${need}`;
}

/** What a defect does to the piece. `names` maps step keys to names; `stepKey` is the step the defect sits on. */
export function defectText(defect: Pick<WorkflowStep["defects"][number], "outcome" | "rework_to">, stepKey: string, names: Map<string, string>): string {
  switch (defect.outcome) {
    case "rework": {
      const target = defect.rework_to ?? stepKey;
      return `Rework: back to ${names.get(target) ?? target}`;
    }
    case "scrap":
      return "Scrap";
    case "continue":
      return "Continue";
  }
}

/** The photos and comment a pass or a fail asks for. */
export function evidenceText(e: { min_photos: number; comment_required: boolean }): string {
  if (e.min_photos <= 0) return e.comment_required ? "A comment" : "Nothing extra";
  const photos = plural(e.min_photos, "photo");
  return e.comment_required ? `${photos} and a comment` : photos;
}

/** How many pieces get inspected, or null when every piece is. */
export function samplingText(s: { inspect: number; of_every: number } | null): string | null {
  return s === null ? null : `${s.inspect} of every ${s.of_every} pieces`;
}

/** What customers see of the step, in the approved mock's words: `Nothing`, or `“Casting your piece”, with an email when it’s done`. */
export function customerText(c: WorkflowStep["customer"]): string {
  if (!c.visible) return "Nothing";
  return `“${c.name}”${c.email ? ", with an email when it’s done" : ""}`;
}

export function minutesText(m: string | null): string {
  if (m === null) return "Not set";
  const n = Number(m);
  const shown = Number.isFinite(n) ? n : m;
  return `${shown} ${shown === 1 ? "minute" : "minutes"} a piece`;
}

/** The button that undoes one change, worded after what the change was. */
export function undoText(kind: Change["kind"]): string {
  switch (kind) {
    case "move":
      return "Undo the move";
    case "remove":
      return "Undo the removal";
    case "who":
      return "Undo the switch";
    case "add":
      return "Undo adding it";
    case "rename":
      return "Undo the rename";
    case "section":
      return "Undo the edit";
    case "payout":
      return "Undo the switch";
  }
}

export const DRAG_INSTRUCTIONS = "Press Space to pick up this step. Use the up and down arrows to choose its place, Space to drop it, Escape to put it back.";

/** What a screen reader hears while a step is dragged, by the steps' names and places (`at` counts from 0). */
export function pickedUpWords(name: string, at: number, count: number): string {
  return `Picked up ${name}, step ${at + 1} of ${count}.`;
}

export function overWords(name: string, overName: string | null, overAt: number): string {
  return overName === null ? `${name} is not over a step.` : `${name} is over ${overName}, step ${overAt + 1}.`;
}

export function droppedWords(name: string, overAt: number | null): string {
  return overAt === null ? `${name} put back.` : `${name} moved to step ${overAt + 1}.`;
}

export function cancelledWords(name: string): string {
  return `${name} put back.`;
}

export function changesText(n: number): string {
  return `${plural(n, "unsaved change")}`;
}
