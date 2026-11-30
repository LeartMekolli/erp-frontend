"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import type { Role } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { roleName } from "@/lib/settings/labels";
import { settingsKeys, useRenameRole } from "@/lib/settings/queries";

import { roleClashText, roleRefusal } from "./role-words";

/** erp-api's role name: trimmed, 1 to 50 characters (`roles.controller.ts`). */
export const ROLE_NAME_LIMIT = 50;

export const roleNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(ROLE_NAME_LIMIT, `Use at most ${ROLE_NAME_LIMIT} characters.`);

const schema = z.object({ name: roleNameSchema });
type Values = z.infer<typeof schema>;

/**
 * Rename (Roles mock shot 8), from a custom role's ⋯ menu. `role` is the one being renamed, or null while closed.
 * A name another role has, in any case, is erp-api's 409 `name_taken`, said under Name with the
 * clashing role's name as written. Its own name in another case is allowed.
 */
export function RenameRoleDialog({
  role,
  onClose,
  onRenamed,
  returnFocus,
}: {
  role: Role | null;
  onClose: () => void;
  onRenamed: (role: Role) => void;
  /** Where focus goes once it closes: the ⋯ button. */
  returnFocus: () => void;
}) {
  const [shown, setShown] = useState(role);
  // Keeps the role while the dialog fades out.
  if (role && role !== shown) setShown(role);
  const asked = role ?? shown;

  return (
    <Dialog open={role !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className="max-w-[calc(100%-1.5rem)] gap-5 p-5 sm:max-w-md max-sm:top-auto max-sm:bottom-3 max-sm:translate-y-0"
      >
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{`Rename ${asked ? roleName(asked) : ""}`}</DialogTitle>
        {asked && (
          <RenameForm
            role={asked}
            onCancel={onClose}
            onRenamed={(renamed) => {
              onClose();
              onRenamed(renamed);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ role, onCancel, onRenamed }: { role: Role; onCancel: () => void; onRenamed: (role: Role) => void }) {
  const id = useId();
  const online = useOnline();
  const rename = useRenameRole();
  const client = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: roleName(role) } });

  const onSubmit = async (values: Values) => {
    setMessage(null);
    let renamed: Role;
    try {
      renamed = await rename.mutateAsync({ id: role.id, name: values.name });
    } catch (error) {
      if (isApiProblem(error) && error.code === "name_taken") setError("name", { type: "server", message: roleClashText(values.name, client.getQueryData<Role[]>(settingsKeys.roles)) });
      else if (isApiProblem(error) && error.status === 400 && error.errors?.length) setMessage(applyFieldErrors(error, setError, ["name"]));
      else setMessage(roleRefusal(error, undefined, "save"));
      return;
    }
    onRenamed(renamed);
  };

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-5">
      {message && <FormMessage tone="error">{message}</FormMessage>}
      <fieldset disabled={rename.isPending} className="flex min-w-0 flex-col">
        <Field id={`${id}-name`} label="Name" error={errors.name?.message}>
          {(field) => <Input {...field} {...register("name")} autoComplete="off" maxLength={ROLE_NAME_LIMIT} />}
        </Field>
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {!online && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
        <Button type="button" variant="ghost" onClick={onCancel} disabled={rename.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!online || rename.isPending} aria-busy={rename.isPending || undefined}>
          {rename.isPending ? "Renaming…" : "Rename"}
        </Button>
      </div>
    </form>
  );
}
