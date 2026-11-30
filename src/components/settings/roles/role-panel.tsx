"use client";

import { Copy, Lock } from "lucide-react";

import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import type { Role } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { roleCountsText, roleName } from "@/lib/settings/labels";
import { usePermissions } from "@/lib/settings/queries";

import { SidePanelHead } from "../side-panel";

import { RoleEditor } from "./role-editor";
import { BuiltIn, PermissionsBody, RoleHeading, WithCatalogue } from "./role-parts";
import { permissionsLine } from "./role-words";

export const BUILT_IN_LINE = "Built-in roles can't be changed, so every workspace starts the same. Copy it to make your own.";
export const READ_ONLY_LINE = "You can see roles but not change them.";

export interface RolePanelProps {
  role: Role;
  /** Make a copy on a built-in role: New role, starting from its ticks. Given to someone with `role.write`. */
  onCopy?: (role: Role) => void;
  /** After Save, with the role's name as shown. */
  onSaved: (name: string) => void;
  /** After Delete, with the role's name as shown. */
  onDeleted: (name: string) => void;
}

/**
 * One role, inside the wide side panel over the Roles list (Roles mock shots 2, 3, 5, 6, 8, 10 and 11): its name,
 * who holds it and how much it allows, then every permission grouped by area from `GET /permissions`.
 *
 * A custom role, for someone with `role.write`, is edited in place (`RoleEditor`). Anything else is read only:
 * a built-in role says it can't be changed and offers Make a copy when `onCopy` is given; someone without
 * `role.write` is told they can only look. The permissions failing to load is the panel's own failure.
 */
export function RolePanel(props: RolePanelProps) {
  const me = useMe().data;
  const mayWrite = can(me, "role.write");
  if (mayWrite && !props.role.is_system) return <RoleEditor role={props.role} onSaved={props.onSaved} onDeleted={props.onDeleted} />;
  return <ReadOnlyRole role={props.role} onCopy={props.onCopy} line={mayWrite ? BUILT_IN_LINE : READ_ONLY_LINE} />;
}

function ReadOnlyRole({ role, onCopy, line }: { role: Role; onCopy?: (role: Role) => void; line: string }) {
  const total = usePermissions(true).data?.length;
  const ticked = new Set(role.permissions);

  return (
    <>
      <SidePanelHead>
        <RoleHeading
          meta={
            <>
              {/* On a phone only the permissions; the people and invitations are on the row behind (mock shot 10). */}
              <span className="max-md:hidden">{`${roleCountsText(role)} · `}</span>
              {permissionsLine(role, total)}
            </>
          }
        >
          {roleName(role)}
          {role.is_system && <BuiltIn />}
        </RoleHeading>
        {role.is_system && onCopy && (
          <Button variant="secondary" onClick={() => onCopy(role)} className="h-9 shrink-0 px-3 max-md:h-11 pointer-coarse:h-11">
            <Copy aria-hidden />
            Make a copy
          </Button>
        )}
      </SidePanelHead>
      <div className="shrink-0 px-5 pt-3">
        <p className="flex items-center gap-2.5 rounded-xl bg-panel-soft px-3 py-2.5 text-sm text-panel-soft-ink">
          <Lock aria-hidden className="size-4 shrink-0" />
          {line}
        </p>
      </div>
      <WithCatalogue>{(catalogue) => <PermissionsBody catalogue={catalogue} ticked={ticked} />}</WithCatalogue>
    </>
  );
}
