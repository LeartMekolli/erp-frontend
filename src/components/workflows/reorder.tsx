"use client";

import {
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "cn";
import { GripVertical } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

/**
 * The arrow keys jump the dragged row from step to step: ↑ and ↓ to the centre of the next row, ← and → do
 * nothing. Space or Enter drops, Escape puts it back. (The board does the same across columns in
 * `production/board/drag.tsx`.)
 */
export const rowByRow: KeyboardCoordinateGetter = (event, { currentCoordinates, context }) => {
  if (event.code !== "ArrowDown" && event.code !== "ArrowUp") return undefined;
  event.preventDefault();
  const rect = context.collisionRect;
  if (!rect) return undefined;
  const at = rect.top + rect.height / 2;
  const centres = context.droppableContainers
    .getEnabled()
    .flatMap((container) => {
      const box = context.droppableRects.get(container.id);
      return box ? [box.top + box.height / 2] : [];
    })
    .sort((a, b) => a - b);
  const to = event.code === "ArrowDown" ? centres.find((y) => y > at + 1) : centres.findLast((y) => y < at - 1);
  if (to === undefined) return undefined;
  return { x: currentCoordinates.x, y: currentCoordinates.y + (to - at) };
};

/**
 * The outline's drag: a mouse drag starts after 6 px, so a click on the handle stays a click; a touch drag after
 * a 250 ms press, so a swipe still scrolls; the keyboard as above. `keys` are the steps' keys in the order on
 * screen; dropping on row `i` is `onMove(key, i)`, the step's index among the steps once it is lifted out.
 */
export function useOutlineDrag(keys: string[], onMove: (key: string, to: number) => void) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: rowByRow }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const to = keys.indexOf(String(over.id));
    if (to >= 0) onMove(String(active.id), to);
  }

  return { sensors, onDragEnd };
}

const HANDLE =
  "inline-grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-ink-2 outline-none hover:bg-panel-soft hover:text-ink focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing pointer-coarse:size-11";

/**
 * One row's drag and drop: the row is both the dragged node and a place to drop, the handle starts the drag.
 * `enabled` false (someone who can't edit) leaves it still and gives no handle. `waiting` (a section is open)
 * keeps the handle but disabled, so the row can't be dragged until the section is closed.
 */
export function useOutlineRow(key: string, name: string, enabled: boolean, waiting = false) {
  // Destructured, as the board's `useCardDrag` does: the React Compiler's lint reads any property of an object
  // holding a ref setter (`drag.setActivatorNodeRef`) as reading a ref during render.
  const { setNodeRef: setDragRef, setActivatorNodeRef, attributes, listeners, transform, isDragging } = useDraggable({ id: key, disabled: !enabled || waiting });
  const { setNodeRef: setDropRef } = useDroppable({ id: key });
  const setNodeRef = (node: HTMLLIElement | null) => {
    setDragRef(node);
    setDropRef(node);
  };
  const style: CSSProperties = { transform: CSS.Translate.toString(transform) };
  const handle: ReactNode = enabled ? (
    <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} disabled={waiting} aria-label={`Drag ${name}`} className={cn(HANDLE, "ml-1", waiting && "cursor-not-allowed opacity-50")}>
      <GripVertical aria-hidden className="size-4" />
    </button>
  ) : null;
  return { setNodeRef, style, handle, isDragging };
}
