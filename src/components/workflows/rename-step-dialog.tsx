"use client";

import { useId, useRef, useState, type FormEvent } from "react";

import { cn } from "cn";

import { Field } from "@/components/auth/field";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

/** erp-api's step name: 1 to 200 characters. */
export const STEP_NAME_LIMIT = 200;

export interface RenameStepDialogProps {
  open: boolean;
  /** The step's name now. */
  name: string;
  onClose: () => void;
  /** Called with the trimmed new name when it differs from the old one, before the dialog closes. */
  onRename: (name: string) => void;
}

/** Rename step: one Name field. Only this draft's name changes; the step's type and rules stay. */
export function RenameStepDialog({ open, name, onClose, onRename }: RenameStepDialogProps) {
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus();
        }}
        className={cn(DIALOG_SHEET, "sm:max-w-md")}
      >
        <DialogTitle className="text-[17px] font-semibold">Rename step</DialogTitle>
        <RenameForm initial={name} onCancel={onClose} onRename={onRename} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ initial, onCancel, onRename, onClose }: { initial: string; onCancel: () => void; onRename: (name: string) => void; onClose: () => void }) {
  const fieldId = useId();
  const [value, setValue] = useState(initial);
  const trimmed = value.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed === "") return;
    if (trimmed !== initial) onRename(trimmed);
    onClose();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field id={`${fieldId}-name`} label="Name">
        {(field) => <Input {...field} value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" maxLength={STEP_NAME_LIMIT} />}
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={trimmed === ""}>
          Save
        </Button>
      </div>
    </form>
  );
}
