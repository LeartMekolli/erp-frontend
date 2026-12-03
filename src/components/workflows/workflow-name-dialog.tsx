"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { cn } from "cn";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { submitErrorText } from "@/components/production/submit-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import type { WorkflowSummary } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useCreateWorkflow, useRenameWorkflow, useWorkflows } from "@/lib/workflows/queries";

/** erp-api's workflow name: trimmed, 1 to 200 characters. */
export const WORKFLOW_NAME_LIMIT = 200;

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(WORKFLOW_NAME_LIMIT, `Use at most ${WORKFLOW_NAME_LIMIT} characters.`),
});
type Values = z.infer<typeof schema>;

export interface WorkflowNameDialogProps {
  mode: "new" | "rename";
  /** The name to start from (Rename). */
  initial?: string;
  /** The workflow being renamed; Rename needs it. */
  id?: string;
  open: boolean;
  onClose: () => void;
  /** Called with erp-api's answer once the workflow is made or renamed, before the dialog closes. */
  onSaved: (summary: WorkflowSummary) => void;
  /** Where focus goes once it closes, when what had it can't be said as the dialog opens (a row's ⋯ menu closes first). */
  returnFocus?: () => void;
}

/** New workflow and Rename workflow (Workflows mock shot 2): one Name field. Create stays off until there is a name. */
export function WorkflowNameDialog({ mode, initial, id, open, onClose, onSaved, returnFocus }: WorkflowNameDialogProps) {
  const opener = useRef<HTMLElement | null>(null);
  // While the request runs, Esc and an outside click don't close the dialog, so its result or error is seen.
  const [busy, setBusy] = useState(false);
  const title = mode === "new" ? "New workflow" : "Rename workflow";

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
        <NameForm mode={mode} initial={initial ?? ""} id={id ?? ""} onCancel={onClose} onSaved={onSaved} onClose={onClose} onBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}

function NameForm({
  mode,
  initial,
  id,
  onCancel,
  onSaved,
  onClose,
  onBusy,
}: {
  mode: "new" | "rename";
  initial: string;
  id: string;
  onCancel: () => void;
  onSaved: (summary: WorkflowSummary) => void;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const fieldId = useId();
  const online = useOnline();
  const create = useCreateWorkflow();
  const rename = useRenameWorkflow(id);
  const workflows = useWorkflows();
  const [message, setMessage] = useState<string | null>(null);
  const renaming = mode === "rename";
  const pending = create.isPending || rename.isPending;
  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: initial } });
  const typed = useWatch({ control, name: "name" }).trim();
  const empty = typed === "";
  // erp-api lets two workflows share a name (only the key is unique), so a taken name is a warning, not a block.
  // `GET /workflow/workflows` isn't paged, so the cached list holds every workflow.
  const clash = empty ? undefined : workflows.data?.find((one) => one.id !== id && one.name.trim().toLowerCase() === typed.toLowerCase());
  const hint = clash
    ? `There's already a workflow called ${clash.name}. You can still use the name.`
    : renaming
      ? undefined
      : "The steps a kind of product goes through. You add them next.";

  const onSubmit = async (values: Values) => {
    setMessage(null);
    onBusy(true);
    let summary: WorkflowSummary;
    try {
      summary = renaming ? await rename.mutateAsync({ name: values.name }) : await create.mutateAsync({ name: values.name });
    } catch (error) {
      onBusy(false);
      if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
        setMessage(applyFieldErrors(error, setError, ["name"]));
      } else {
        setMessage(submitErrorText(error));
      }
      return;
    }
    onBusy(false);
    onSaved(summary);
    onClose();
  };

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-5">
      {message && <FormMessage tone="error">{message}</FormMessage>}
      <fieldset disabled={pending} className="flex min-w-0 flex-col">
        <Field
          id={`${fieldId}-name`}
          label="Name"
          error={errors.name?.message}
          hint={hint}
        >
          {(field) => <Input {...field} {...register("name")} autoComplete="off" maxLength={WORKFLOW_NAME_LIMIT} />}
        </Field>
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {!online && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!online || pending || empty} aria-busy={pending || undefined}>
          {renaming ? (pending ? "Saving…" : "Save") : pending ? "Creating…" : "Create workflow"}
        </Button>
      </div>
    </form>
  );
}
