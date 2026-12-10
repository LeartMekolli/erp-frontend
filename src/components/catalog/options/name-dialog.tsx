"use client";

import { cn } from "cn";
import { useId, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useOnline } from "@/lib/query/use-online";

/** erp-api's option group and value names: 1 to 200 characters. */
const NAME_LIMIT = 200;

/** What erp-api refused about the name, in words, and where "Open it" takes the person. */
export interface NameRefusal {
  text: string;
  open?: { label: string; run: () => void };
}

export interface NameDialogProps {
  /** "New option group", "Rename Finish", "Add a value to Finish". */
  title: string;
  /** The field's label: "Name". */
  label: string;
  /** What the name is now: empty for a new one. Save stays off until the name differs. */
  initial: string;
  /** The button that sends it: "Create group", "Save", "Add value". */
  submit: string;
  /** A line under the field. */
  hint?: string;
  /** More fields below the name (the material of a new value). They belong to the caller, who sends them with the name. */
  extra?: ReactNode;
  /**
   * Sends the name. The caller does the work, closes the dialog when it worked and sets `refusal` when it didn't; this only
   * waits for it, so the buttons say it's on its way.
   */
  onSubmit: (name: string) => Promise<void>;
  /** What the last send was refused for. It shows only while the name is the one that was sent, so changing the name clears it. */
  refusal: NameRefusal | null;
  onClose: () => void;
  /** Where focus goes when the dialog closes, for a dialog opened from a menu item (nothing for Radix to hand focus back to). */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * The small dialog for a name: New option group, Rename, Add value. A full-screen sheet on a phone. Nothing is sent before
 * the button; a taken name is told under the field, with a way to open the one that has it.
 */
export function NameDialog({ title, label, initial, submit, hint, extra, onSubmit, refusal, onClose, onCloseAutoFocus }: NameDialogProps) {
  const id = useId();
  const online = useOnline();
  const sending = useRef(false);
  const leaving = useRef(false);
  const [name, setName] = useState(initial);
  const [sent, setSent] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();

  async function send() {
    if (sending.current || !online) return;
    if (trimmed === "") {
      setEmpty(true);
      return;
    }
    sending.current = true;
    setBusy(true);
    setSent(trimmed);
    try {
      await onSubmit(trimmed);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const refused = refusal !== null && sent === trimmed ? refusal : null;
  const error = empty && trimmed === "" ? "Enter a name." : refused?.text;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className={cn(DIALOG_SHEET, "sm:max-w-md")}
        // "Open it" moves focus to the group or value it opens: the dialog mustn't hand it back to the button that opened the dialog.
        onCloseAutoFocus={(event) => {
          if (leaving.current) event.preventDefault();
          else onCloseAutoFocus?.(event);
        }}
      >
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
            <Field
              id={`${id}-name`}
              label={label}
              hint={hint}
              error={error}
              after={
                refused?.open && (
                  <div>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-9 px-3 pointer-coarse:h-11"
                      onClick={() => {
                        leaving.current = true;
                        refused.open?.run();
                      }}
                    >
                      {refused.open.label}
                    </Button>
                  </div>
                )
              }
            >
              {(aria) => (
                <Input
                  {...aria}
                  value={name}
                  maxLength={NAME_LIMIT}
                  autoComplete="off"
                  onChange={(event) => {
                    setName(event.target.value);
                    setEmpty(false);
                  }}
                />
              )}
            </Field>
            {extra}
          </fieldset>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className="pointer-coarse:h-11" disabled={!online || busy || trimmed === initial} aria-busy={busy || undefined}>
              {submit}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
