"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inUseGroups } from "@/lib/catalog/words";

export interface RetireDialogProps {
  open: boolean;
  name: string;
  /** What is being retired, lower case: "material". */
  kind: string;
  onConfirm: () => void;
  onClose: () => void;
  /** erp-api's `used_by` from a 409 `in_use`: the dialog then says what still uses it, and Retire is gone. */
  refusal: Record<string, unknown> | null;
  /** The retirement is on its way. */
  busy?: boolean;
}

/**
 * Asks before something in the Catalog is retired. When erp-api refuses because something still uses it, the same dialog
 * names what, grouped, and has only a way out: nothing has changed. Keep is the main button and comes first; closing the
 * dialog any other way keeps it too.
 */
export function RetireDialog({ open, name, kind, onConfirm, onClose, refusal, busy = false }: RetireDialogProps) {
  const groups = refusal === null ? [] : inUseGroups(refusal);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false}>
        {refusal === null ? (
          <>
            <DialogHeader>
              <DialogTitle className="[overflow-wrap:anywhere]">{`Retire ${name}?`}</DialogTitle>
              <DialogDescription>It disappears from lists and pickers. Orders and quotes already made keep it.</DialogDescription>
            </DialogHeader>
            <DialogFooter className="flex-col sm:flex-row">
              <Button type="button" className="min-h-11" onClick={onClose}>
                Keep it
              </Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={busy} aria-busy={busy || undefined} onClick={onConfirm}>
                {busy ? "Retiring…" : "Retire"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="[overflow-wrap:anywhere]">{`${name} is still used, so it can't be retired:`}</DialogTitle>
              <DialogDescription>Change these first. Nothing was changed.</DialogDescription>
            </DialogHeader>
            {groups.length > 0 ? (
              <ul className="flex flex-col gap-1.5 text-sm text-ink [overflow-wrap:anywhere]">
                {groups.map((group) => (
                  <li key={group.title}>{`${group.title}: ${group.names.join(", ")}`}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink">{`Something still uses this ${kind}.`}</p>
            )}
            <DialogFooter>
              <Button type="button" className="min-h-11" onClick={onClose}>
                Got it
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
