"use client";

import { LeaveDialog } from "@/components/new-order/leave-dialog";

export interface DiscardDialogProps {
  open: boolean;
  /** The saved name of the step, defect or material being left; null for a new one that was never saved. */
  name: string | null;
  kind: "step" | "defect" | "material" | "value" | "category" | "section";
  onKeep: () => void;
  onDiscard: () => void;
}

/**
 * Asks before a panel is left with changes in it (Close, Esc, a click outside, or switching to another row). Keep
 * editing is the main button and comes first; closing the dialog any other way keeps editing too.
 */
export function DiscardDialog({ open, name, kind, onKeep, onDiscard }: DiscardDialogProps) {
  return (
    <LeaveDialog
      open={open}
      leave={onDiscard}
      stay={onKeep}
      title={name === null ? `Discard this new ${kind}?` : `Discard changes to ${name}?`}
      text={name === null ? `Nothing is created until you press Create ${kind}.` : "What you changed here is lost. The saved settings stay."}
      stayLabel="Keep editing"
      leaveLabel="Discard"
    />
  );
}
