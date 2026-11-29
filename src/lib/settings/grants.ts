import type { MeResponse, PermissionInfo, Role } from "@/lib/api/schema-types";

/** The system `owner` role; a custom role that happens to be named `owner` is an ordinary role (erp-api `grants.ts`). */
export function isOwnerRole(role: Pick<Role, "name" | "is_system">): boolean {
  return role.is_system && role.name === "owner";
}

export type Grant = { ok: true } | { ok: false; reason: "owner_only" | "lacks"; missing: string[] };

/**
 * Whether the signed-in person may give (or take away) a role, as erp-api's `assertMayChangeRoles` decides it:
 * an owner may give anything, only an owner touches the owner role, and anyone else needs every permission
 * the role holds. erp-api still has the last word.
 */
export function grantable(role: Role, me: MeResponse, owner: boolean): Grant {
  if (owner) return { ok: true };
  if (isOwnerRole(role)) return { ok: false, reason: "owner_only", missing: [] };
  const held = new Set<string>(me.permissions);
  const missing = role.permissions.filter((permission) => !held.has(permission));
  return missing.length > 0 ? { ok: false, reason: "lacks", missing } : { ok: true };
}

/** Whether the signed-in person may tick a permission in a role: an owner any, anyone else only what they hold. */
export function permissionGrantable(key: string, me: MeResponse, owner: boolean): boolean {
  return owner || (me.permissions as readonly string[]).includes(key);
}

/** For each ticked permission, the permissions it needs that aren't ticked (the catalogue's `requires`). */
export function missingRequires(ticked: ReadonlySet<string>, catalogue: PermissionInfo[]): Map<string, string[]> {
  const missing = new Map<string, string[]>();
  for (const entry of catalogue) {
    if (!ticked.has(entry.key)) continue;
    const absent = entry.requires.filter((key) => !ticked.has(key));
    if (absent.length > 0) missing.set(entry.key, absent);
  }
  return missing;
}
