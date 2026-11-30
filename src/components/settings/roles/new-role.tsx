"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import type { Role } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { permissionNames, roleName } from "@/lib/settings/labels";
import { useCreateRole, usePermissions, useRoles } from "@/lib/settings/queries";

import { SidePanelFoot, SidePanelHead } from "../side-panel";
import { useReportUnsaved } from "../unsaved-dialog";

import { ROLE_NAME_LIMIT, roleNameSchema } from "./rename-role-dialog";
import { PermissionsBody, RoleHeading, useGrantablePermission, WithCatalogue } from "./role-parts";
import { changedCount, permissionsLine, roleClashText, roleRefusal, UNSAVED_NEW_ROLE } from "./role-words";

const schema = z.object({ name: roleNameSchema, from: z.string() });
type Values = z.infer<typeof schema>;

/** A starting point: the role's ticks the signed-in person may give, and the ones left out. */
interface Start {
  ticked: ReadonlySet<string>;
  leftOut: string[];
}

/**
 * New role (Roles mock shot 7), in the role panel, from the title button or a built-in role's Make a copy (`from`):
 * a name, an optional Start from, whose ticks are copied in the browser as a starting point, and the same
 * checklist. Only what the signed-in person may give is copied, and what's left out is named, since erp-api
 * refuses a role with anything else. Create sends `POST /roles` with an `Idempotency-Key`; `onCreated` then
 * opens the role. Leaving with a name typed or ticks changed asks first.
 */
export function NewRole({ from, onCreated, onCancel }: { from: Role | null; onCreated: (role: Role) => void; onCancel: () => void }) {
  const id = useId();
  const roles = useRoles(true);
  const catalogue = usePermissions(true);
  const total = catalogue.data?.length;
  const grantable = useGrantablePermission();
  const online = useOnline();
  const create = useCreateRole();
  const report = useReportUnsaved();

  const startFrom = (role: Role | null | undefined): Start => ({
    ticked: new Set(role?.permissions.filter(grantable) ?? []),
    leftOut: role?.permissions.filter((key) => !grantable(key)) ?? [],
  });
  const [start, setStart] = useState<Start>(() => startFrom(from));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => start.ticked);
  const [message, setMessage] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "", from: from?.id ?? "" } });

  /** Tells the page whether leaving would lose anything: a name typed, or ticks changed from the starting point. */
  function changed(next: ReadonlySet<string>, base: ReadonlySet<string>) {
    setMessage(null);
    report(getValues("name").trim() !== "" || changedCount(next, base) > 0 ? UNSAVED_NEW_ROLE : null);
  }

  function toggle(key: string) {
    const next = new Set(ticked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setTicked(next);
    changed(next, start.ticked);
  }

  function pick(roleId: string) {
    const next = startFrom(roles.data?.find((role) => role.id === roleId));
    setStart(next);
    setTicked(next.ticked);
    changed(next.ticked, next.ticked);
  }

  const onSubmit = async (values: Values) => {
    setMessage(null);
    let made: Role;
    try {
      made = await create.mutateAsync({ name: values.name, permissions: [...ticked].sort() });
    } catch (error) {
      if (isApiProblem(error) && error.code === "name_taken") setError("name", { type: "server", message: roleClashText(values.name, roles.data) });
      else if (isApiProblem(error) && error.status === 400 && error.errors?.length) setMessage(applyFieldErrors(error, setError, ["name"]));
      else setMessage(roleRefusal(error, catalogue.data, "save"));
      return;
    }
    report(null);
    onCreated(made);
  };

  const leftOut = permissionNames(start.leftOut, catalogue.data);

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex min-h-0 flex-1 flex-col">
      <SidePanelHead>
        <RoleHeading meta={permissionsLine({ permissions: [...ticked] }, total)}>New role</RoleHeading>
      </SidePanelHead>
      <fieldset disabled={create.isPending} className="flex shrink-0 flex-col gap-3 border-b border-line px-5 py-3.5 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          <Field id={`${id}-name`} label="Name" error={errors.name?.message}>
            {(field) => (
              <Input
                {...field}
                {...register("name", { onChange: () => changed(ticked, start.ticked) })}
                autoComplete="off"
                maxLength={ROLE_NAME_LIMIT}
              />
            )}
          </Field>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 md:w-55">
          <Label htmlFor={`${id}-from`}>
            Start from <span className="font-normal text-ink-2">(optional)</span>
          </Label>
          <NativeSelect
            id={`${id}-from`}
            aria-describedby={leftOut ? `${id}-left-out` : undefined}
            {...register("from", { onChange: (event: { target: { value: string } }) => pick(event.target.value) })}
          >
            <option value="">Nothing ticked</option>
            {(roles.data ?? (from ? [from] : [])).map((role) => (
              <option key={role.id} value={role.id}>
                {roleName(role)}
              </option>
            ))}
          </NativeSelect>
          {leftOut && (
            <p id={`${id}-left-out`} className="text-caption text-ink-2">
              {`Left out ${leftOut}, which you don't hold.`}
            </p>
          )}
        </div>
      </fieldset>
      <WithCatalogue>{(list) => <PermissionsBody catalogue={list} ticked={ticked} onToggle={toggle} disabled={create.isPending} />}</WithCatalogue>
      {message && (
        <div className="shrink-0 px-5 pb-3">
          <FormMessage tone="error">{message}</FormMessage>
        </div>
      )}
      <SidePanelFoot>
        <span className="w-full text-caption text-ink-2 md:mr-auto md:w-auto">{online ? "Nobody holds it until you give it to someone." : "You're offline."}</span>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={create.isPending} className="max-md:hidden">
          Cancel
        </Button>
        <Button type="submit" disabled={!online || create.isPending} aria-busy={create.isPending || undefined} className="max-md:w-full">
          <Plus aria-hidden />
          {create.isPending ? "Creating…" : "Create role"}
        </Button>
      </SidePanelFoot>
    </form>
  );
}
