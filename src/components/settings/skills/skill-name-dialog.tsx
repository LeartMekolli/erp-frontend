"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { cn } from "cn";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { submitErrorText } from "@/components/production/submit-error";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import type { Skill } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { settingsKeys, useAddSkill, useUpdateSkill } from "@/lib/settings/queries";

import type { TitleDialogProps } from "../page-api";

/** erp-api's skill name: trimmed, 1 to 100 characters (`skills.controller.ts`). */
export const SKILL_NAME_LIMIT = 100;

const schema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(SKILL_NAME_LIMIT, `Use at most ${SKILL_NAME_LIMIT} characters.`),
});
type Values = z.infer<typeof schema>;

/** The taken name, under Name (Add skill, Rename): erp-api's 409 `name_taken`. */
export const skillTakenText = (name: string) => `There's already a skill called ${name}.`;

/**
 * A 409 `name_taken` from `POST /skills` or `PATCH /skills/:id` means the name is taken, in any case. The clashing skill's
 * name is said as written, found among the skills AMI holds; one it doesn't hold (an archived skill that isn't
 * shown) is said as typed.
 */
export function skillClashText(typed: string, skills: readonly Pick<Skill, "name">[]): string {
  const same = skills.find((skill) => skill.name.toLowerCase() === typed.toLowerCase());
  return skillTakenText(same?.name ?? typed);
}

/**
 * The skills AMI holds as the tab last showed them, archived ones too once Show archived has been on, read when
 * a 409 comes so the clashing skill is named as written whenever it's in view.
 */
function heldSkills(client: QueryClient): Skill[] {
  return [false, true].flatMap((archived) => client.getQueryData<Skill[]>(settingsKeys.skills(archived)) ?? []);
}

/** What the dialog is doing: adding, or renaming `skill`. */
export type SkillNaming = { kind: "add" } | { kind: "rename"; skill: Skill };

const ADD_HINT = "Give it to people from their panel on Users, then require it on a step under Production.";

/**
 * Add skill and Rename (Skills mock shot 3): one Name field. The title action's dialog is `AddSkillDialog`;
 * `RenameSkillDialog` opens from a row's ⋯ menu. A 409 says the name is taken, under Name.
 */
function SkillNameDialog({
  naming,
  onClose,
  onOpened,
  returnFocus,
}: {
  /** What to do, or null while closed. */
  naming: SkillNaming | null;
  onClose: () => void;
  /** As the dialog opens, before focus moves into it: a caller notes what had focus. */
  onOpened?: () => void;
  /** Where focus goes once it closes: the button that opened it. */
  returnFocus: () => void;
}) {
  const [shown, setShown] = useState(naming);
  // Keeps what was asked while the dialog fades out.
  if (naming && naming !== shown) setShown(naming);
  const asked = naming ?? shown;
  const title = asked?.kind === "rename" ? `Rename ${asked.skill.name}` : "Add skill";
  // While the request runs, Esc and an outside click don't close the dialog, so its result or error is seen.
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={naming !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={() => onOpened?.()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className={cn(DIALOG_SHEET, "sm:max-w-md")}
      >
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
        {asked && <NameForm naming={asked} onCancel={onClose} onDone={onClose} onBusy={setBusy} />}
      </DialogContent>
    </Dialog>
  );
}

function NameForm({
  naming,
  onCancel,
  onDone,
  onBusy,
}: {
  naming: SkillNaming;
  onCancel: () => void;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const client = useQueryClient();
  const online = useOnline();
  const add = useAddSkill();
  const update = useUpdateSkill();
  const [message, setMessage] = useState<string | null>(null);
  const renaming = naming.kind === "rename";
  const pending = add.isPending || update.isPending;
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: naming.kind === "rename" ? naming.skill.name : "" } });

  const onSubmit = async (values: Values) => {
    setMessage(null);
    onBusy(true);
    try {
      if (naming.kind === "rename") await update.mutateAsync({ id: naming.skill.id, name: values.name });
      else await add.mutateAsync({ name: values.name });
    } catch (error) {
      onBusy(false);
      // erp-api's name clash is a 409 `name_taken`; another 409 (idempotency_in_progress) isn't a clash.
      if (isApiProblem(error) && error.status === 409 && error.code === "name_taken") setError("name", { type: "server", message: skillClashText(values.name, heldSkills(client)) });
      else if (isApiProblem(error) && error.status === 400 && error.errors?.length) setMessage(applyFieldErrors(error, setError, ["name"]));
      else setMessage(submitErrorText(error));
      return;
    }
    onBusy(false);
    onDone();
  };

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-5">
      {message && <FormMessage tone="error">{message}</FormMessage>}
      <fieldset disabled={pending} className="flex min-w-0 flex-col">
        <Field id={`${id}-name`} label="Name" error={errors.name?.message} hint={renaming ? undefined : ADD_HINT}>
          {(field) => <Input {...field} {...register("name")} autoComplete="off" maxLength={SKILL_NAME_LIMIT} />}
        </Field>
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {!online && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
        <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!online || pending} aria-busy={pending || undefined}>
          {renaming ? (pending ? "Renaming…" : "Rename") : pending ? "Adding…" : "Add skill"}
        </Button>
      </div>
    </form>
  );
}

const ADD: SkillNaming = { kind: "add" };

/**
 * Add skill, the Skills tab's title action (`TITLE_DIALOG`). Opened from a button that isn't a `DialogTrigger`
 * (the title button, or the empty list's), so focus goes back to whatever had it.
 */
export function AddSkillDialog({ open, onClose }: TitleDialogProps) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <SkillNameDialog
      naming={open ? ADD : null}
      onClose={onClose}
      onOpened={() => {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }}
      returnFocus={() => {
        if (opener.current?.isConnected) opener.current.focus();
        // The empty list's Add skill is gone once the first skill exists: the title's button is always there.
        else document.querySelector<HTMLElement>("[data-settings-title-action]")?.focus();
      }}
    />
  );
}

/** Rename, from a row's ⋯ menu. `skill` is the one being renamed, or null while closed. */
export function RenameSkillDialog({
  skill,
  onClose,
  returnFocus,
}: {
  skill: Skill | null;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const naming = skill ? ({ kind: "rename", skill } satisfies SkillNaming) : null;
  return <SkillNameDialog naming={naming} onClose={onClose} returnFocus={returnFocus} />;
}
