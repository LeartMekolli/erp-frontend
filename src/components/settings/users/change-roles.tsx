"use client";

import { Lock } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { cn } from "cn";

import { FormMessage } from "@/components/auth/form-message";
import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { MeResponse, PermissionInfo, Role, StaffUser } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { grantable, type Grant } from "@/lib/settings/grants";
import { firstName, roleName } from "@/lib/settings/labels";
import { useIsOwner, usePermissions, useRoles, useSetRoles } from "@/lib/settings/queries";

import { roleLines } from "../role-lines";
import { SidePanelBody, SidePanelFoot, SidePanelHead } from "../side-panel";
import { useReportUnsaved } from "../unsaved-dialog";

import { refusalText } from "./refusal";

interface EditorProps {
  user: StaffUser;
  /** The person's own panel. */
  own: boolean;
  onBack: () => void;
  /** After a save: the person as they now are. */
  onSaved: (user: StaffUser) => void;
}

/**
 * Change roles, inside the person's panel (Users mock shot 3): every role with a tick, at least one kept.
 * A role the signed-in person may not give is greyed and says why (`grantable`); erp-api still has the last
 * word, and its refusal shows above the Save bar in words.
 */
export function ChangeRoles({ user, own, onBack, onSaved }: EditorProps) {
  const roles = useRoles(true);
  const catalogue = usePermissions(true);

  return (
    <>
      <SidePanelHead onBack={onBack} backLabel={`Back to ${user.name}`}>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.4px] text-ink [overflow-wrap:anywhere] md:text-xl">{`${user.name}'s roles`}</h2>
          <p className="mt-1 text-caption text-ink-2 md:text-sm">{`Tick every role ${firstName(user.name)} should have.`}</p>
        </div>
      </SidePanelHead>
      {roles.isPending ? (
        <SidePanelBody className="pt-4">
          <div role="status" aria-label="Loading the roles" className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
            ))}
          </div>
        </SidePanelBody>
      ) : !roles.data ? (
        <SidePanelBody className="pt-4">
          <LoadFailure error={roles.error} fallback="The roles couldn't be loaded." onRetry={() => void roles.refetch()} />
        </SidePanelBody>
      ) : (
        <RolesForm key={user.id} user={user} own={own} roles={roles.data} catalogue={catalogue.data} onBack={onBack} onSaved={onSaved} />
      )}
    </>
  );
}

function RolesForm({ user, own, roles, catalogue, onBack, onSaved }: EditorProps & { roles: Role[]; catalogue: readonly PermissionInfo[] | undefined }) {
  const id = useId();
  const me = useMe().data;
  const owner = useIsOwner();
  const online = useOnline();
  const save = useSetRoles();
  const [held] = useState(() => new Set(user.roles.map((role) => role.id)));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(held));
  const [refused, setRefused] = useState<unknown>(null);
  const first = firstName(user.name);
  const report = useReportUnsaved();

  const chosen = roles.filter((role) => ticked.has(role.id));
  const changed = ticked.size !== held.size || [...ticked].some((roleId) => !held.has(roleId));
  const blocked = !changed || chosen.length === 0 || !online || save.isPending;
  const grantOf = (role: Role, who: MeResponse | undefined): Grant => (who ? grantable(role, who, owner) : { ok: false, reason: "lacks", missing: [] });

  function toggle(roleId: string, on: boolean) {
    setRefused(null);
    const next = new Set(ticked);
    if (on) next.add(roleId);
    else next.delete(roleId);
    setTicked(next);
    const differs = next.size !== held.size || [...next].some((nextId) => !held.has(nextId));
    report(differs ? `You changed ${first}'s roles. They'll be lost.` : null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    setRefused(null);
    try {
      await save.mutateAsync({ id: user.id, role_ids: chosen.map((role) => role.id) });
    } catch (error) {
      setRefused(error);
      return;
    }
    report(null);
    onSaved({ ...user, roles: chosen.map((role) => ({ id: role.id, name: role.name, is_system: role.is_system })) });
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex min-h-0 flex-1 flex-col">
      <SidePanelBody>
        <ul className="flex flex-col">
          {roles.map((role) => {
            const grant = grantOf(role, me);
            const box = `${id}-${role.id}`;
            return (
              <li key={role.id} className="flex items-start gap-3 border-b border-line py-3 last:border-b-0">
                <Checkbox
                  id={box}
                  checked={ticked.has(role.id)}
                  disabled={!grant.ok || save.isPending}
                  onCheckedChange={(checked) => toggle(role.id, checked === true)}
                  aria-describedby={`${box}-about`}
                  // 44px on a touch screen, inside the row's 12px padding.
                  className="mt-0.5 pointer-coarse:after:-inset-x-3.5 pointer-coarse:after:-inset-y-3.5"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <label htmlFor={box} className={cn("text-sm font-medium [overflow-wrap:anywhere]", grant.ok ? "text-ink" : "text-ink-2")}>
                      {roleName(role)}
                    </label>
                    {role.is_system && (
                      <span className="inline-flex items-center gap-1 text-caption text-ink-2">
                        <Lock aria-hidden className="size-3" />
                        Built in
                      </span>
                    )}
                  </div>
                  <p id={`${box}-about`} className="mt-0.5 text-caption text-ink-2">
                    {/* One string: a space at the start of a child span is dropped from the accessible description. */}
                    {roleLines(role, grant, catalogue).join(" ")}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </SidePanelBody>
      {refused !== null && (
        <div className="shrink-0 px-5 pb-3">
          <FormMessage tone="error">{refusalText(refused, { own, first, catalogue })}</FormMessage>
        </div>
      )}
      <SidePanelFoot>
        <span className="w-full text-caption text-ink-2 md:mr-auto md:w-auto">{!online ? "You're offline." : own ? null : `${first} will get a notification.`}</span>
        <Button type="button" variant="ghost" onClick={onBack} className="max-md:hidden">
          Cancel
        </Button>
        <Button type="submit" disabled={blocked} aria-busy={save.isPending || undefined} className="max-md:w-full">
          {save.isPending ? "Saving…" : "Save roles"}
        </Button>
      </SidePanelFoot>
    </form>
  );
}
