"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { QuoteGroup } from "@/lib/api/schema-types";
import { GROUP_HINT, GROUP_LABEL } from "@/lib/pricing/words";

const GROUPS: QuoteGroup[] = ["material", "making", "finishing"];

/**
 * Where a priced step shows on the customer's summary: Material, Making or Finishing, each with a line on what that
 * means. Start pricing opens it with nothing picked (`current` null); Change opens it on the step's group. `onPick`
 * gets the choice when it is confirmed; closing the dialog any other way changes nothing. `busy` holds both buttons
 * while the save runs.
 */
export function QuoteGroupDialog({
  open,
  stepName,
  current,
  busy = false,
  disabled = false,
  onPick,
  onClose,
}: {
  open: boolean;
  stepName: string;
  current: QuoteGroup | null;
  busy?: boolean;
  /** The confirm button is off (offline). */
  disabled?: boolean;
  onPick: (group: QuoteGroup) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        {/* Remounted on each opening, so the choice starts from the step's own group. */}
        <GroupChoice stepName={stepName} current={current} busy={busy} disabled={disabled} onPick={onPick} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function GroupChoice({
  stepName,
  current,
  busy,
  disabled,
  onPick,
  onClose,
}: {
  stepName: string;
  current: QuoteGroup | null;
  busy: boolean;
  disabled: boolean;
  onPick: (group: QuoteGroup) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<QuoteGroup | null>(current);
  const starting = current === null;
  const unchanged = picked === current;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{starting ? `Start pricing ${stepName}` : `Change where ${stepName} shows`}</DialogTitle>
        <DialogDescription>Where this step shows on the customer&rsquo;s summary.</DialogDescription>
      </DialogHeader>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Where it shows on a quote</legend>
        {GROUPS.map((group) => (
          <div
            key={group}
            className="relative flex items-start gap-3 rounded-lg border border-line p-3 has-checked:border-violet has-checked:bg-lilac has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-violet"
          >
            <input
              type="radio"
              name="quote-group"
              id={`quote-group-${group}`}
              value={group}
              checked={picked === group}
              aria-describedby={`quote-group-${group}-hint`}
              onChange={() => setPicked(group)}
              className="mt-1 size-4 shrink-0 accent-violet pointer-coarse:size-5"
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <label htmlFor={`quote-group-${group}`} className="text-sm font-medium text-ink after:absolute after:inset-0">
                {GROUP_LABEL[group]}
              </label>
              <p id={`quote-group-${group}-hint`} className="text-caption text-ink-2">
                {GROUP_HINT[group]}
              </p>
            </div>
          </div>
        ))}
      </fieldset>
      <DialogFooter className="-mx-4 -mb-4 flex-col sm:flex-row">
        <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          className="min-h-11"
          disabled={picked === null || unchanged || disabled || busy}
          aria-busy={busy || undefined}
          onClick={() => picked !== null && onPick(picked)}
        >
          {busy ? "Saving…" : starting ? "Start pricing" : "Change group"}
        </Button>
      </DialogFooter>
    </>
  );
}
