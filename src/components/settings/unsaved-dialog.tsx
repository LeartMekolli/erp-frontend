"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/** What Settings lets an editor in a panel do about changes that aren't saved yet. */
export interface LeaveGuard {
  /** Runs `proceed` now, or once the person agrees to lose what isn't saved ("Leave without saving?"). */
  leave: (proceed: () => void) => void;
  /** What leaving now would lose, in words ("You changed 2 permissions on Production lead. They'll be lost."), or null for nothing. */
  setUnsaved: (body: string | null) => void;
}

/** Outside Settings nothing asks: leaving goes straight ahead. */
const FREE: LeaveGuard = { leave: (proceed) => proceed(), setUnsaved: () => {} };

export const LeaveGuardContext = createContext<LeaveGuard>(FREE);

/** The Settings page's guard: `leave` before switching rows, tabs or closing a panel. */
export function useLeaveGuard(): LeaveGuard {
  return useContext(LeaveGuardContext);
}

/**
 * For an editor (the role editor, New role, Change roles, Change skills): reports what leaving would lose, and
 * forgets it when the editor goes, however it goes, so nothing asks about changes that are no longer there.
 */
export function useReportUnsaved(): (body: string | null) => void {
  const { setUnsaved } = useLeaveGuard();
  useEffect(() => () => setUnsaved(null), [setUnsaved]);
  return setUnsaved;
}

/**
 * "Leave without saving?" (Roles mock shot 9), asked before switching rows or tabs, closing a panel with Esc or
 * Close, or going Back, while an editor has changes. `body` says what would be lost; null while it's closed.
 * Keep editing (or Esc) stays; Discard changes leaves.
 */
export function UnsavedDialog({ body, onKeep, onDiscard }: { body: string | null; onKeep: () => void; onDiscard: () => void }) {
  const [shown, setShown] = useState(body);
  // Keeps the words while the dialog fades out.
  if (body !== null && body !== shown) setShown(body);
  // What had focus when it asked: a row, a tick, Close, a tab.
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={body !== null} onOpenChange={(open) => !open && onKeep()}>
      <DialogContent
        role="alertdialog"
        showCloseButton={false}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const back = opener.current;
          if (!back?.isConnected) return;
          // A tab takes its panel as it gets focus, so a tab that wasn't switched to would ask again: focus the tab that's open.
          if (back.getAttribute("role") === "tab" && back.getAttribute("aria-selected") !== "true") {
            back.closest('[role="tablist"]')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
          } else {
            back.focus();
          }
        }}
        className="max-w-[calc(100%-1.5rem)] gap-5 p-5 sm:max-w-md max-sm:top-auto max-sm:bottom-3 max-sm:translate-y-0"
      >
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-[17px] font-semibold">Leave without saving?</DialogTitle>
          <DialogDescription className="text-sm text-ink-2 [overflow-wrap:anywhere]">{body ?? shown}</DialogDescription>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onKeep}>
            Keep editing
          </Button>
          <Button variant="secondary" onClick={onDiscard} className="text-late-ink">
            Discard changes
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
