"use client";

import { useRef, useState, type MouseEvent, type ReactNode, type Ref } from "react";

import { cn } from "cn";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import type { Role } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { roleName } from "@/lib/settings/labels";
import { usePermissions, useRoles } from "@/lib/settings/queries";

import type { TabProps } from "../page-api";
import { SidePanel } from "../side-panel";
import { useLeaveGuard } from "../unsaved-dialog";

import { NewRole } from "./new-role";
import { RolePanel } from "./role-panel";
import { BuiltIn } from "./role-parts";
import { permissionsShare, phoneHoldersText } from "./role-words";

function Head({ className, children }: { className?: string; children: ReactNode }) {
  return <th className={cn("px-3 pt-3 pb-2 text-left text-caption font-medium whitespace-nowrap text-ink-2", className)}>{children}</th>;
}

function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return <td className={cn("border-t border-line px-2.5 py-2.5 align-middle md:px-3", className)}>{children}</td>;
}

/** A count from erp-api, or "None" in grey. */
function Count({ n }: { n: number }) {
  return n === 0 ? <span className="text-ink-2">None</span> : <>{n}</>;
}

/** What the side panel shows: a role, or New role (`n` mounts each one afresh), started from a role or from nothing. */
type Panel = { kind: "role"; role: Role } | { kind: "new"; from: Role | null; n: number };

/**
 * Settings' Roles tab (Roles mock shots 1, 2, 7, 9, 10 and 11): every role by name as `GET /roles` sends it,
 * built-in ones marked "Built in" with a lock, with how many people hold it and how many invitations wait with
 * it (erp-api's counts) and how many of `GET /permissions`' permissions it has. One short list, no paging. From
 * 1280px every column; at 768 Invitations waiting leaves (it's in the panel); on a phone the counts sit under
 * the name. A row opens the role's panel over the list; the list stays usable, so another row switches it.
 *
 * The same panel holds New role, from the title button (`titleClicks`) or Make a copy. Switching what it shows,
 * or closing it, while the editor there has changes asks first (the page's `leave`). What's open is state: the
 * address stays `/settings`.
 */
export function RolesTab({ page, titleClicks }: TabProps) {
  const me = useMe().data;
  const roles = useRoles(true);
  const catalogue = usePermissions(true);
  const { leave } = useLeaveGuard();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [opened, setOpened] = useState(0);
  const [seenClicks, setSeenClicks] = useState(titleClicks);
  const mayWrite = can(me, "role.write");
  const total = catalogue.data?.length;

  // New role from the title button: the page has already asked about anything unsaved.
  if (titleClicks !== seenClicks) {
    setSeenClicks(titleClicks);
    setOpened(opened + 1);
    setPanel({ kind: "new", from: null, n: opened + 1 });
  }
  // The last thing shown stays while the panel slides away.
  const [shown, setShown] = useState(panel);
  if (panel && panel !== shown) setShown(panel);
  const current = panel ?? shown;
  // The open role as erp-api last sent it, or as it was opened (just created, say) until the list has it.
  const role = current?.kind === "role" ? (roles.data?.find((entry) => entry.id === current.role.id) ?? current.role) : null;
  const selectedId = panel?.kind === "role" ? panel.role.id : null;
  // The open role's place in the list. Once it's deleted its row goes, and focus goes to the row now there.
  const [row, setRow] = useState(0);
  const index = selectedId ? (roles.data?.findIndex((entry) => entry.id === selectedId) ?? -1) : -1;
  if (index >= 0 && index !== row) setRow(index);
  const table = useRef<HTMLTableElement>(null);
  const rowAfterDelete = () => {
    const names = table.current?.querySelectorAll<HTMLButtonElement>("tbody button[aria-haspopup]");
    return names?.[Math.min(row, names.length - 1)];
  };

  const openRole = (next: Role) => {
    if (next.id === selectedId) return;
    leave(() => setPanel({ kind: "role", role: next }));
  };
  const newRole = (from: Role) =>
    leave(() => {
      setOpened(opened + 1);
      setPanel({ kind: "new", from, n: opened + 1 });
    });
  const close = () => leave(() => setPanel(null));

  return (
    <>
      {roles.isPending ? (
        <div role="status" aria-label="Loading roles" className="flex flex-col gap-2 pt-3">
          {[0, 1, 2, 3].map((n) => (
            <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
          ))}
        </div>
      ) : !roles.data ? (
        <div className="px-1 pt-3">
          <LoadFailure error={roles.error} fallback="Roles couldn't be loaded." onRetry={() => void roles.refetch()} />
        </div>
      ) : (
        <>
          <RolesTable ref={table} roles={roles.data} total={total} selectedId={selectedId} onOpen={openRole} />
          {mayWrite && <p className="py-4 text-center text-caption text-ink-2">Built-in roles can&apos;t be changed. Make a copy to start a custom one.</p>}
        </>
      )}
      <SidePanel
        open={panel !== null}
        width="wide"
        label={current?.kind === "new" ? "New role" : role ? roleName(role) : ""}
        onClose={close}
        fallbackFocus={rowAfterDelete}
      >
        {current?.kind === "new" ? (
          <NewRole key={current.n} from={current.from} onCreated={(made) => setPanel({ kind: "role", role: made })} onCancel={close} />
        ) : (
          role && (
            <RolePanel
              key={role.id}
              role={role}
              onCopy={mayWrite ? newRole : undefined}
              onSaved={(name) => page.notify({ kind: "role-saved", role: name })}
              onDeleted={(name) => {
                setPanel(null);
                page.notify({ kind: "role-deleted", role: name });
              }}
            />
          )
        )}
      </SidePanel>
    </>
  );
}

function RolesTable({
  ref,
  roles,
  total,
  selectedId,
  onOpen,
}: {
  ref: Ref<HTMLTableElement>;
  roles: Role[];
  total: number | undefined;
  selectedId: string | null;
  onOpen: (role: Role) => void;
}) {
  function open(event: MouseEvent<HTMLTableRowElement>, role: Role) {
    // The name's button handles its own clicks; elsewhere on the row, move focus there too, so Esc on the
    // panel brings it back to this row.
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.querySelector("button")?.focus();
    onOpen(role);
  }

  return (
    <table ref={ref} className="w-full border-collapse text-sm">
      <thead className="max-md:sr-only">
        <tr>
          <Head className="md:w-[40%]">Role</Head>
          <Head className="hidden text-right md:table-cell">People</Head>
          <Head className="hidden text-right xl:table-cell">Invitations waiting</Head>
          <Head className="hidden text-right md:table-cell">Permissions</Head>
        </tr>
      </thead>
      <tbody>
        {roles.map((role) => {
          const selected = role.id === selectedId;
          return (
            <tr
              key={role.id}
              data-selected={selected || undefined}
              onClick={(event) => open(event, role)}
              className={cn(
                "cursor-pointer",
                selected ? "bg-lilac" : "hover:bg-panel-soft has-[button:focus-visible]:bg-panel-soft",
                "has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-violet",
              )}
            >
              {/* `w-full max-w-0` on a phone gives the name only the width left over, so a long one is cut, not the table widened. */}
              <Cell className="w-full max-w-0 md:w-auto md:max-w-none">
                <div className="flex min-w-0 flex-col pointer-coarse:min-h-11 pointer-coarse:justify-center">
                  <span className="truncate" title={roleName(role)}>
                    {/* The button is the name alone, so what it shows is what it's called (WCAG 2.5.3). */}
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      aria-expanded={selected}
                      onClick={() => onOpen(role)}
                      className="cursor-pointer text-left font-semibold text-ink outline-none"
                    >
                      {roleName(role)}
                    </button>
                    {role.is_system && <BuiltIn />}
                  </span>
                  <span className="truncate text-caption text-ink-2 md:hidden">{`${phoneHoldersText(role)} · ${permissionsShare(role, total)}`}</span>
                </div>
              </Cell>
              <Cell className="hidden text-right tabular-nums md:table-cell">
                <Count n={role.members_count} />
              </Cell>
              <Cell className="hidden text-right tabular-nums xl:table-cell">
                <Count n={role.invitations_count} />
              </Cell>
              <Cell className="hidden text-right whitespace-nowrap tabular-nums md:table-cell">{permissionsShare(role, total)}</Cell>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
