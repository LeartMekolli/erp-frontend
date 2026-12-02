/** A workflow's steps and rules in plain English. Pure: the screens ask for a line and print it. */

import type { WorkflowStep } from "@/lib/api/schema-types";
import { formatDayMonth } from "@/lib/format/dates";

import type { Change, DraftStep } from "./draft";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "A", "A or B", "A, B or C". */
function joinOr(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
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

/** One checklist item: what is asked, what passes, whether it has to be answered. */
export function checkText(item: WorkflowStep["checklist"][number]): string {
  const need = item.required ? "Required" : "Optional";
  switch (item.kind) {
    case "yes_no":
      return `Yes or no; must be ${item.passing_answer ? "yes" : "no"} · ${need}`;
    case "choice": {
      const passing = item.options.filter((option) => option.passing).map((option) => option.label.toLowerCase());
      const options = joinOr(item.options.map((option, at) => (at === 0 ? option.label : option.label.toLowerCase())));
      return `${options}; must be ${joinOr(passing)} · ${need}`;
    }
    case "number": {
      const head = item.unit ? `Number in ${item.unit}` : "Number";
      const { min, max } = item;
      let range = "";
      if (min !== null && max !== null) range = `, ${min} to ${max}`;
      else if (min !== null) range = `, at least ${min}`;
      else if (max !== null) range = `, at most ${max}`;
      return `${head}${range} · ${need}`;
    }
    case "text":
      return `Text · ${need}`;
  }
}

/** What a defect does to the piece. `names` maps step keys to names; `stepKey` is the step the defect sits on. */
export function defectText(defect: WorkflowStep["defects"][number], stepKey: string, names: Map<string, string>): string {
  switch (defect.outcome) {
    case "rework": {
      const target = defect.rework_to ?? stepKey;
      const name = names.get(target) ?? target;
      return target === stepKey ? `Redone at ${name}` : `Goes back to ${name}`;
    }
    case "scrap":
      return "Scrapped";
    case "continue":
      return "Carries on";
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
  return s === null ? null : `${s.inspect} in every ${s.of_every} pieces of a line`;
}

export function customerText(c: WorkflowStep["customer"]): string {
  if (!c.visible) return "Hidden from the customer";
  return `Shown as “${c.name}”${c.email ? ", with an email when it’s done" : ""}`;
}

export function minutesText(m: string | null): string {
  if (m === null) return "Not set";
  const n = Number(m);
  return `${Number.isFinite(n) ? n : m} min a piece`;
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
