"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, Send } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { cn } from "cn";

import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { LoadFailure } from "@/components/data/load-failure";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import type { PermissionInfo, Role, StaffInvitation } from "@/lib/api/schema-types";
import { EMAIL_LIMIT } from "@/lib/customers/form";
import { useOnline } from "@/lib/query/use-online";
import { grantable, type Grant } from "@/lib/settings/grants";
import { firstName, roleName } from "@/lib/settings/labels";
import { useInvite, useIsOwner, usePermissions, useRoles } from "@/lib/settings/queries";
import { useMediaQuery } from "@/lib/use-media-query";

import type { TitleDialogProps } from "../page-api";
import { roleLines } from "../role-lines";

import { EMAIL_IS_OTHER_KIND, invitationRefusal, staffOfEmail, type StaffOfEmail } from "./invitation-words";

// erp-api's own rule for the email (`identity/email.ts:4`): trimmed, lower case, an email, at most 320 characters.
const schema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Enter their email.")
    .pipe(z.email("Enter an email such as name@example.com").max(EMAIL_LIMIT, `Use at most ${EMAIL_LIMIT} characters.`)),
  role_id: z.string().min(1, "Pick a role."),
});
type Values = z.infer<typeof schema>;

/**
 * Invite someone (Invitations mock shots 2, 3 and 6), from the title button on Users and Invitations: an
 * email and one role, since erp-api takes one. A role the signed-in person can't give is greyed with the
 * reason (`grantable`); erp-api still has the last word. On a phone the role is a native select with its
 * summary under it. Once sent, the dialog closes and the page shows the notice.
 */
export function InviteDialog({ open, onClose, page }: TitleDialogProps) {
  // Opened from a button that isn't a `DialogTrigger` (the title action, or the empty list's): focus goes back there.
  const opener = useRef<HTMLElement | null>(null);
  // Off to someone's panel on Users: the panel takes focus, not the button behind.
  const leaving = useRef(false);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          leaving.current = false;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!leaving.current && opener.current?.isConnected) opener.current.focus();
        }}
        className={cn(DIALOG_SHEET, "sm:max-w-[480px]")}
      >
        <DialogTitle className="text-[17px] font-semibold">Invite someone</DialogTitle>
        <InviteForm
          onCancel={onClose}
          onInvited={(invitation) => {
            onClose();
            page.notify({ kind: "invited", invitation });
          }}
          onOpenPerson={(id) => {
            leaving.current = true;
            page.openPerson(id);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

interface FormProps {
  onCancel: () => void;
  onInvited: (invitation: StaffInvitation) => void;
  onOpenPerson: (userId: string) => void;
}

/** The roles come first, so the form opens with its default role already picked. */
function InviteForm(props: FormProps) {
  const roles = useRoles(true);
  const catalogue = usePermissions(true);

  if (roles.isPending) {
    return (
      <div role="status" aria-label="Loading the roles" className="flex flex-col gap-2">
        {[0, 1, 2].map((n) => (
          <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
        ))}
      </div>
    );
  }
  if (!roles.data) return <LoadFailure error={roles.error} fallback="The roles couldn't be loaded." onRetry={() => void roles.refetch()} />;
  return <InviteFields {...props} roles={roles.data} catalogue={catalogue.data} />;
}

const NO_GRANT: Grant = { ok: false, reason: "lacks", missing: [] };

/** How a role that can't be picked reads inside a native select's option, where there's no room for a line under it. */
const optionText = (role: Role, grant: Grant) =>
  grant.ok ? roleName(role) : `${roleName(role)} (${grant.reason === "owner_only" ? "only an owner can give it" : "has permissions you don't hold"})`;

function InviteFields({ onCancel, onInvited, onOpenPerson, roles, catalogue }: FormProps & { roles: Role[]; catalogue: readonly PermissionInfo[] | undefined }) {
  const id = useId();
  const me = useMe().data;
  const owner = useIsOwner();
  const online = useOnline();
  const wide = useMediaQuery("(min-width: 768px)");
  const invite = useInvite();
  const [message, setMessage] = useState<string | null>(null);
  // A refusal that isn't about the email: put in words as it's drawn, so the permission names show once read.
  const [refused, setRefused] = useState<unknown>(null);
  // A deactivated person with this email: the way to their panel, for the email as it was typed.
  const [deactivated, setDeactivated] = useState<{ person: StaffOfEmail; typed: string } | null>(null);

  const grantOf = (role: Role): Grant => (me ? grantable(role, me, owner) : NO_GRANT);
  // Member is the usual start, when it can be given; otherwise nothing is picked until someone picks.
  const member = roles.find((role) => role.is_system && role.name === "member");
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    control,
    formState: { errors },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", role_id: member && grantOf(member).ok ? member.id : "" },
  });
  const email = useWatch({ control, name: "email" });
  const roleId = useWatch({ control, name: "role_id" });
  const chosen = roles.find((role) => role.id === roleId);

  const onSubmit = async (values: Values) => {
    setMessage(null);
    setRefused(null);
    setDeactivated(null);
    let answer: StaffInvitation;
    try {
      answer = await invite.mutateAsync({ email: values.email, role_id: values.role_id });
    } catch (error) {
      const person = staffOfEmail(error);
      if (person?.status === "deactivated") {
        setError("email", { type: "server", message: `${person.name} was deactivated. Reactivate them instead; they keep their roles.` });
        setDeactivated({ person, typed: getValues("email") });
      } else if (person) {
        setError("email", { type: "server", message: `${person.name} already works here. Change their roles from their panel on Users.` });
      } else if (isApiProblem(error) && error.code === "email_is_staff") {
        setError("email", { type: "server", message: "Someone on your team already has this email." });
      } else if (isApiProblem(error) && error.code === "email_is_other_kind") {
        setError("email", { type: "server", message: EMAIL_IS_OTHER_KIND });
      } else if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
        setMessage(applyFieldErrors(error, setError, ["email", "role_id"]));
      } else {
        setRefused(error);
      }
      return;
    }
    onInvited(answer);
  };

  const roleError = errors.role_id?.message;
  const roleErrorId = `${id}-role-error`;

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} noValidate className="flex flex-col gap-5">
      {message && <FormMessage tone="error">{message}</FormMessage>}
      {refused !== null && <FormMessage tone="error">{invitationRefusal(refused, catalogue)}</FormMessage>}
      <fieldset disabled={invite.isPending} className="flex min-w-0 flex-col gap-4">
        <Field id={`${id}-email`} label="Email" error={errors.email?.message}>
          {(field) => <Input {...field} {...register("email")} type="email" placeholder="name@example.com" autoComplete="off" maxLength={EMAIL_LIMIT} />}
        </Field>
        {deactivated && deactivated.typed === email && (
          <Button type="button" variant="secondary" className="self-start" onClick={() => onOpenPerson(deactivated.person.id)}>
            {`Open ${firstName(deactivated.person.name)}'s panel`}
          </Button>
        )}

        {wide ? (
          <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={roleError ? roleErrorId : undefined}>
            <legend className="mb-1.5 text-caption font-medium text-ink">Role</legend>
            <ul className="flex flex-col">
              {roles.map((role) => {
                const grant = grantOf(role);
                const radio = `${id}-role-${role.id}`;
                return (
                  <li key={role.id} className="flex items-start gap-3 border-b border-line py-2.5 last:border-b-0">
                    <input
                      id={radio}
                      type="radio"
                      value={role.id}
                      disabled={!grant.ok}
                      aria-describedby={`${radio}-about`}
                      className="mt-0.5 size-4 shrink-0 accent-violet disabled:cursor-not-allowed"
                      {...register("role_id")}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <label htmlFor={radio} className={cn("text-sm font-medium [overflow-wrap:anywhere]", grant.ok ? "cursor-pointer text-ink" : "text-ink-2")}>
                          {roleName(role)}
                        </label>
                        {role.is_system && (
                          <span className="inline-flex items-center gap-1 text-caption text-ink-2">
                            <Lock aria-hidden className="size-3" />
                            Built in
                          </span>
                        )}
                      </div>
                      <p id={`${radio}-about`} className="mt-0.5 text-caption text-ink-2">
                        {roleLines(role, grant, catalogue).join(" ")}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
            {roleError && (
              <p id={roleErrorId} className="text-caption text-late">
                {roleError}
              </p>
            )}
          </fieldset>
        ) : (
          <Field
            id={`${id}-role`}
            label="Role"
            hint={chosen ? roleLines(chosen, grantOf(chosen), catalogue).join(" ") : "The role they get when they join."}
            error={roleError}
          >
            {(field) => (
              <NativeSelect {...field} {...register("role_id")}>
                <option value="" disabled>
                  Pick a role
                </option>
                {roles.map((role) => {
                  const grant = grantOf(role);
                  return (
                    <option key={role.id} value={role.id} disabled={!grant.ok}>
                      {optionText(role, grant)}
                    </option>
                  );
                })}
              </NativeSelect>
            )}
          </Field>
        )}
      </fieldset>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {!online && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
        <Button type="button" variant="ghost" onClick={onCancel} disabled={invite.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!online || invite.isPending} aria-busy={invite.isPending || undefined}>
          <Send aria-hidden />
          {invite.isPending ? "Sending…" : "Send invitation"}
        </Button>
      </div>
    </form>
  );
}
