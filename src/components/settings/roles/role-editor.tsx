"use client";

import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Role } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { roleCountsText, roleName } from "@/lib/settings/labels";
import { usePermissions, useSetRolePermissions } from "@/lib/settings/queries";

import { SidePanelFoot, SidePanelHead } from "../side-panel";
import { useReportUnsaved } from "../unsaved-dialog";

import { DeleteRoleDialog } from "./delete-role-dialog";
import { RenameRoleDialog } from "./rename-role-dialog";
import { PermissionsBody, RoleHeading, WithCatalogue } from "./role-parts";
import { changedCount, permissionsLine, roleRefusal, unsavedRoleText } from "./role-words";

/**
 * A custom role, edited in place (Roles mock shots 2, 6 and 8), for someone with `role.write`. The ticks are
 * React state seeded from the role; the header counts them as they change. Save replaces the role's
 * permissions with every ticked one (`PUT /roles/:id/permissions`); Cancel puts the ticks back. A permission
 * the signed-in person doesn't hold is greyed with the reason, ticked or not, since erp-api refuses adding or
 * removing it. Leaving with changes asks first: the editor tells the page what would be lost. Rename and
 * Delete role sit in the ⋯ menu.
 */
export function RoleEditor({ role, onSaved, onDeleted }: { role: Role; onSaved: (name: string) => void; onDeleted: (name: string) => void }) {
  const catalogue = usePermissions(true);
  const total = catalogue.data?.length;
  const online = useOnline();
  const save = useSetRolePermissions();
  const report = useReportUnsaved();
  // What erp-api holds for the role as far as this editor knows: the role as opened, then each save.
  const [base, setBase] = useState<ReadonlySet<string>>(() => new Set(role.permissions));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(role.permissions));
  const [refused, setRefused] = useState<unknown>(null);
  const [asking, setAsking] = useState<"rename" | "delete" | null>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const name = roleName(role);
  const changes = changedCount(ticked, base);
  const blocked = changes === 0 || !online || save.isPending;

  function change(next: ReadonlySet<string>) {
    setTicked(next);
    setRefused(null);
    const n = changedCount(next, base);
    report(n > 0 ? unsavedRoleText(n, name) : null);
  }

  function toggle(key: string) {
    const next = new Set(ticked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    change(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    setRefused(null);
    const sent = new Set(ticked);
    try {
      await save.mutateAsync({ id: role.id, permissions: [...sent].sort() });
    } catch (error) {
      setRefused(error);
      return;
    }
    // The ticks can't change while it saves, so what was sent is what's ticked.
    setBase(sent);
    report(null);
    onSaved(name);
  }

  return (
    <>
      <form onSubmit={(event) => void submit(event)} noValidate className="flex min-h-0 flex-1 flex-col">
        <SidePanelHead>
          <RoleHeading
            meta={
              <>
                {/* On a phone only the permissions; the people and invitations are on the row behind (mock shot 10). */}
                <span className="max-md:hidden">{`${roleCountsText(role)} · `}</span>
                {permissionsLine({ permissions: [...ticked] }, total)}
              </>
            }
          >
            {name}
          </RoleHeading>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={menu} type="button" variant="ghost" size="icon-sm" aria-label={`More for ${name}`} className="shrink-0 self-start">
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
              <DropdownMenuItem onSelect={() => setAsking("rename")} className="min-h-11">
                <Pencil aria-hidden />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAsking("delete")} className="min-h-11 text-late-ink">
                <Trash2 aria-hidden />
                Delete role
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidePanelHead>
        <WithCatalogue>{(list) => <PermissionsBody catalogue={list} ticked={ticked} onToggle={toggle} disabled={save.isPending} />}</WithCatalogue>
        {refused !== null && (
          <div className="shrink-0 px-5 pb-3">
            <FormMessage tone="error">{roleRefusal(refused, catalogue.data, "save")}</FormMessage>
          </div>
        )}
        <SidePanelFoot>
          <span className="w-full text-caption text-ink-2 md:mr-auto md:w-auto">{online ? "Changes apply on their next click." : "You're offline."}</span>
          <Button type="button" variant="ghost" disabled={changes === 0 || save.isPending} onClick={() => change(base)} className="max-md:hidden">
            Cancel
          </Button>
          <Button type="submit" disabled={blocked} aria-busy={save.isPending || undefined} className="max-md:w-full">
            {save.isPending ? "Saving…" : "Save role"}
          </Button>
        </SidePanelFoot>
      </form>

      {/* Outside the form: their own forms' submits would bubble up the React tree to this one. */}
      <RenameRoleDialog
        role={asking === "rename" ? role : null}
        onClose={() => setAsking(null)}
        onRenamed={(renamed) => {
          // What leaving would lose now names the role as it's called.
          if (changes > 0) report(unsavedRoleText(changes, roleName(renamed)));
        }}
        returnFocus={() => menu.current?.focus()}
      />
      <DeleteRoleDialog
        role={asking === "delete" ? role : null}
        onClose={() => setAsking(null)}
        onDeleted={() => onDeleted(name)}
        returnFocus={() => menu.current?.focus()}
      />
    </>
  );
}
