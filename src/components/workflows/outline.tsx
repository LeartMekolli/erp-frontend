"use client";

import { closestCenter, DndContext, type Announcements, type UniqueIdentifier } from "@dnd-kit/core";
import { cn } from "cn";
import { Info, TriangleAlert } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { Change, DraftStep, Problem } from "@/lib/workflows/draft";
import { cancelledWords, DRAG_INSTRUCTIONS, droppedWords, overWords, pickedUpWords, stepLine, undoText } from "@/lib/workflows/words";

import { useOutlineDrag, useOutlineRow } from "./reorder";

export interface OutlineProps {
  steps: DraftStep[];
  /** The key of the selected step; null when none is. */
  selected: string | null;
  onSelect: (key: string) => void;
  problems: Problem[];
  /** The draft's changes, to word the undo of a problem that has no row. */
  changes: Change[];
  /** Replay the draft without the change at this index in `changes`. */
  onUndo: (cause: number) => void;
  /** Take the keyboard to the first partner step's row; missing when there is no partner step. */
  onChoosePartner?: () => void;
  /** Keys of saved steps that now sit in another place. */
  moved: Set<string>;
  /** Keys of steps added in this draft. */
  added: Set<string>;
  /** The step partners are paid at while it is still a partner step. */
  payoutKey: string | null;
  /** Whether the person may change the workflow: handles show only then. */
  editable: boolean;
  /** `to` is the step's index among the steps once it is lifted out, as `Change`'s `move` has it. */
  onMove: (key: string, to: number) => void;
  /** Add step, at the end of the list (Task 8). */
  addSlot?: ReactNode;
  /** Keys of steps erp-api refused on the last save: their rows say Fix too. */
  flagged?: Set<string>;
  /** A section of the step panel is open: handles and the undo of a problem wait until it is closed. */
  waiting?: boolean;
  /** The words under the list while a section is open ("Finish editing Checks first"); visual only, the save bar's copy is the one announced. */
  waitNote?: string | null;
}

/**
 * The steps of the workflow in order, one row each: a handle, the number, the name and under it who does it
 * and when it runs. The selected row is lilac. Dragging a handle, or Space and the arrows on it, reorders.
 */
export function Outline({ steps, selected, onSelect, problems, changes, moved, added, payoutKey, editable, onMove, onUndo, onChoosePartner, addSlot, flagged, waiting = false, waitNote = null }: OutlineProps) {
  const { sensors, onDragEnd } = useOutlineDrag(
    steps.map((step) => step.key),
    onMove,
  );

  // What a screen reader hears while dragging goes by the steps' names and places, never their keys.
  const nameOf = (id: UniqueIdentifier) => steps.find((step) => step.key === String(id))?.name ?? "The step";
  const placeOf = (id: UniqueIdentifier) => steps.findIndex((step) => step.key === String(id));
  // The row is also a place to drop, so dnd-kit says it's over itself the moment it's picked up. Said then, that
  // would replace "Picked up…" before anyone hears it; once the step has been somewhere else, coming back is said.
  const away = useRef(false);
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      away.current = false;
      return pickedUpWords(nameOf(active.id), placeOf(active.id), steps.length);
    },
    onDragOver: ({ active, over }) => {
      if (over?.id === active.id && !away.current) return undefined;
      away.current = true;
      return overWords(nameOf(active.id), over ? nameOf(over.id) : null, over ? placeOf(over.id) : 0);
    },
    onDragEnd: ({ active, over }) => droppedWords(nameOf(active.id), over ? placeOf(over.id) : null),
    onDragCancel: ({ active }) => cancelledWords(nameOf(active.id)),
  };

  // A removed payout step has no row to carry its problem, so it is said above the list.
  const orphans = problems.filter((problem) => problem.stepKey === null);

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {orphans.length > 0 && (
        <div role="alert" className="flex flex-col gap-1 rounded-xl bg-collect/15 px-3.5 py-2.5 text-sm text-warn">
          {orphans.map((problem) => (
            <div key={problem.kind} className="flex flex-col items-start gap-2">
              <p className="flex items-start gap-2 [overflow-wrap:anywhere]">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {problem.text}
              </p>
              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  {onChoosePartner && (
                    <Button variant="secondary" className="h-9 px-3 pointer-coarse:h-11" disabled={waiting} onClick={onChoosePartner}>
                      Choose another partner step
                    </Button>
                  )}
                  <Button variant="secondary" className="h-9 px-3 pointer-coarse:h-11" disabled={waiting} onClick={() => onUndo(problem.cause)}>
                    {undoText(changes[problem.cause]?.kind ?? "remove")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {steps.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-1 py-8 text-center">
          <p className="text-sm font-semibold text-ink">No steps yet</p>
          {editable && <p className="text-sm text-ink-2">Add the steps, in order. You can drag them around after.</p>}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          accessibility={{ announcements, screenReaderInstructions: { draggable: DRAG_INSTRUCTIONS } }}
          onDragEnd={onDragEnd}
        >
          <ol className="flex min-h-0 flex-col gap-1 overflow-y-auto">
            {steps.map((step, index) => (
              <OutlineRow
                key={step.key}
                step={step}
                index={index}
                selected={step.key === selected}
                onSelect={() => onSelect(step.key)}
                broken={problems.some((problem) => problem.stepKey === step.key) || (flagged?.has(step.key) ?? false)}
                isNew={added.has(step.key)}
                line={stepLine(step, { paid: step.key === payoutKey, moved: moved.has(step.key) })}
                draggable={editable}
                waiting={waiting}
              />
            ))}
          </ol>
        </DndContext>
      )}
      {addSlot}
      {waitNote && (
        <p aria-hidden="true" className="flex items-center gap-2 rounded-xl bg-panel-soft px-3.5 py-2.5 text-caption text-ink-2">
          <Info aria-hidden className="size-4 shrink-0" />
          {waitNote}
        </p>
      )}
    </div>
  );
}

function OutlineRow({
  step,
  index,
  selected,
  onSelect,
  broken,
  isNew,
  line,
  draggable,
  waiting,
}: {
  step: DraftStep;
  index: number;
  selected: boolean;
  onSelect: () => void;
  broken: boolean;
  isNew: boolean;
  line: string;
  draggable: boolean;
  waiting: boolean;
}) {
  const { setNodeRef, style, handle, isDragging } = useOutlineRow(step.key, step.name, draggable, waiting);

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-1 rounded-xl pr-2",
        selected ? "bg-lilac" : "hover:bg-panel-soft",
        isDragging && "relative z-10 bg-card shadow-[0_8px_24px_rgb(22_20_28/0.16)]",
      )}
    >
      {handle}
      <button
        type="button"
        data-step-key={step.key}
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-14",
          draggable ? "pl-1" : "pl-3",
        )}
      >
        <span aria-hidden className="w-5 shrink-0 text-right text-caption tabular-nums text-ink-2">
          {index + 1}
        </span>
        {/* The {" "} between the parts keep the row's name "Print In-house · …", not "PrintIn-house · …": a name joins
            inline elements with nothing between them. Inside flex boxes these spaces don't show. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span title={step.name} className="truncate text-sm font-semibold text-ink">
              {step.name}
            </span>
            {isNew && (
              <>
                {" "}
                <span className="shrink-0 rounded-full bg-lilac-2 px-2 py-px text-caption font-medium text-violet-ink">New</span>
              </>
            )}
          </span>
          {" "}
          <span className="truncate text-caption text-ink-2">{line}</span>
        </span>
        {broken && " "}
        {broken && (
          <span className="flex shrink-0 items-center gap-1 text-caption font-semibold text-late-ink">
            <TriangleAlert aria-hidden className="size-3.5" />
            Fix
          </span>
        )}
      </button>
    </li>
  );
}
