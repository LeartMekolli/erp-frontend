"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { OptionRule } from "@/lib/api/schema-types";
import { inUseGroups, ruleLine } from "@/lib/catalog/words";

export interface RetireDialogProps {
  open: boolean;
  name: string;
  /** What is being retired, lower case: "material". */
  kind: string;
  onConfirm: () => void;
  onClose: () => void;
  /** erp-api's `used_by` from a 409 `in_use`: the dialog then says what still uses it, and Retire is gone. */
  refusal: Record<string, unknown> | null;
  /**
   * The rules that block it, from the same refusal's top-level `rules` (`blockingRulesOf`). When the list is there the dialog
   * names these ("Gold 18k: Only with Polished") and leaves out `used_by`'s count of rules, so the rules aren't said twice.
   */
  rules?: OptionRule[] | null;
  /**
   * The `used_by` lists that really block this kind of item (`products` for a value or an option group). erp-api also lists users
   * that don't block (a value's partners and workflows), and those are left out. Without it every list in `used_by` is shown.
   */
  blocking?: readonly string[];
  /** The retirement is on its way. */
  busy?: boolean;
  /** Where focus goes when the dialog closes, for a dialog opened from a menu item (nothing for Radix to hand focus back to). */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * Asks before something in the Catalog is retired. When erp-api refuses because something still uses it, the same dialog
 * names what, grouped, and has only a way out: nothing has changed. Keep is the main button and comes first; closing the
 * dialog any other way keeps it too.
 */
export function RetireDialog({ open, name, kind, onConfirm, onClose, refusal, rules = null, blocking, busy = false, onCloseAutoFocus }: RetireDialogProps) {
  // `used_by` has its own count of rules when the rules come named, so that key goes; so does any list that doesn't block.
  const shown = refusal === null ? {} : Object.fromEntries(Object.entries(refusal).filter(([key]) => (rules === null || key !== "rules") && (blocking === undefined || blocking.includes(key))));
  // Each rule is a line of its own: a rule holds "or" lists, so rules joined into one line would run together.
  const lines = [...inUseGroups(shown).map((group) => `${group.title}: ${group.names.join(", ")}`), ...(rules ?? []).map((rule) => `Rule: ${ruleLine(rule)}`)];
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false} onCloseAutoFocus={onCloseAutoFocus}>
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
            {lines.length > 0 ? (
              <ul className="flex flex-col gap-1.5 text-sm text-ink [overflow-wrap:anywhere]">
                {lines.map((line) => (
                  <li key={line}>{line}</li>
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
