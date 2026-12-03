"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "cn";
import { useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { submitErrorText } from "@/components/production/submit-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import { useOnline } from "@/lib/query/use-online";
import { useCreateDefect, useCreateStepType, useUpdateDefect, useUpdateStepType } from "@/lib/workflows/queries";

/** erp-api's step and defect names: trimmed, 1 to 200 characters. */
export const LIST_NAME_LIMIT = 200;

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(LIST_NAME_LIMIT, `Use at most ${LIST_NAME_LIMIT} characters.`),
});
type Values = z.infer<typeof schema>;

export type ListKind = "step" | "defect";

/** The taken name, under Name, as the mock words it. `name` is the one erp-api has, as written. */
export const takenText = (kind: ListKind, name: string) => `There’s already a ${kind} called ${name}.`;

const HINTS = {
  step: { new: undefined, rename: "Workflows that use it keep their own name for it." },
  defect: { new: "A reason a piece fails. Steps choose which ones they allow.", rename: undefined },
} as const;

/** The name erp-api's 409 `name_taken` carries for the step type or defect that has it. */
function takenName(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" ? name : null;
}

export interface ListNameDialogProps {
  kind: ListKind;
  mode: "new" | "rename";
  /** The step or defect being renamed. */
  item?: { id: string; name: string };
  open: boolean;
  onClose: () => void;
  /** Where focus goes once it closes, when what had it can't be said as the dialog opens (a row's ⋯ menu closes first). */
  returnFocus?: () => void;
}

/**
 * New step, New defect and Rename (Steps and defects mock shot 3): one Name field. A name that is taken, in any case, is said
 * under the field and nothing is made. The same step or defect may change its own case on Rename.
 */
export function ListNameDialog({ kind, mode, item, open, onClose, returnFocus }: ListNameDialogProps) {
  const opener = useRef<HTMLElement | null>(null);
  // While the request runs, Esc and an outside click don't close the dialog, so its result or error is seen.
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(item);
  // Keeps what was asked while the dialog fades out.
  if (item && item !== shown) setShown(item);
  const asked = item ?? shown;
  const title = mode === "new" ? `New ${kind}` : `Rename ${asked?.name ?? ""}`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (returnFocus) returnFocus();
          else if (opener.current?.isConnected) opener.current.focus();
        }}
        className={cn(DIALOG_SHEET, "sm:max-w-md")}
      >
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
        <NameForm kind={kind} mode={mode} item={asked} onCancel={onClose} onDone={onClose} onBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}

function NameForm({
  kind,
  mode,
  item,
  onCancel,
  onDone,
  onBusy,
}: {
  kind: ListKind;
  mode: "new" | "rename";
  item: { id: string; name: string } | undefined;
  onCancel: () => void;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const fieldId = useId();
  const online = useOnline();
  const createStep = useCreateStepType();
  const createDefect = useCreateDefect();
  const updateStep = useUpdateStepType();
  const updateDefect = useUpdateDefect();
  const [message, setMessage] = useState<string | null>(null);
  const renaming = mode === "rename";
  const pending = createStep.isPending || createDefect.isPending || updateStep.isPending || updateDefect.isPending;
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: renaming ? (item?.name ?? "") : "" } });
  const empty = useWatch({ control, name: "name" }).trim() === "";

  const onSubmit = async (values: Values) => {
    setMessage(null);
    onBusy(true);
    try {
      if (renaming && item) {
        if (kind === "step") await updateStep.mutateAsync({ id: item.id, name: values.name });
        else await updateDefect.mutateAsync({ id: item.id, name: values.name });
      } else if (kind === "step") {
        const result = await createStep.mutateAsync({ name: values.name });
        if (result.existed) {
          onBusy(false);
          setError("name", { type: "server", message: takenText(kind, result.stepType.name) });
          return;
        }
      } else {
        const result = await createDefect.mutateAsync({ name: values.name });
        if (result.existed) {
          onBusy(false);
          setError("name", { type: "server", message: takenText(kind, result.defect.name) });
          return;
        }
      }
    } catch (error) {
      onBusy(false);
      if (isApiProblem(error) && error.status === 409 && error.code === "name_taken") {
        const other = takenName(kind === "step" ? error.step_type : error.defect);
        setError("name", { type: "server", message: takenText(kind, other ?? values.name) });
      } else if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
        setMessage(applyFieldErrors(error, setError, ["name"]));
      } else {
        setMessage(submitErrorText(error));
      }
      return;
    }
    onBusy(false);
    onDone();
  };

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-5">
      {message && <FormMessage tone="error">{message}</FormMessage>}
      <fieldset disabled={pending} className="flex min-w-0 flex-col">
        <Field id={`${fieldId}-name`} label="Name" error={errors.name?.message} hint={HINTS[kind][mode]}>
          {(field) => <Input {...field} {...register("name")} autoComplete="off" maxLength={LIST_NAME_LIMIT} />}
        </Field>
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {!online && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!online || pending || empty} aria-busy={pending || undefined}>
          {renaming ? (pending ? "Saving…" : "Save") : pending ? "Creating…" : `Create ${kind}`}
        </Button>
      </div>
    </form>
  );
}
