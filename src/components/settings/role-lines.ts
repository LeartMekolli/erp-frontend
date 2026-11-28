import type { PermissionInfo, Role } from "@/lib/api/schema-types";
import { isOwnerRole, type Grant } from "@/lib/settings/grants";
import { permissionNames } from "@/lib/settings/labels";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Only someone who is an owner gives the owner role (erp-api `grants.ts`). */
export const ONLY_OWNER_GIVES = "Only an owner can give Owner.";

/**
 * What a role's choice says under its name, in Change roles and Invite someone: how much it gives, or why
 * the signed-in person can't pick it (`grantable`). The permission names come from erp-api's catalogue.
 */
export function roleLines(role: Role, grant: Grant, catalogue: readonly PermissionInfo[] | undefined): string[] {
  if (isOwnerRole(role)) return grant.ok ? ["Every permission"] : ["Every permission.", ONLY_OWNER_GIVES];
  if (grant.ok) return [plural(role.permissions.length, "permission")];
  const names = permissionNames(grant.missing, catalogue);
  return [names ? `Has ${names}, which you don't hold, so you can't give it.` : "Has permissions you don't hold, so you can't give it."];
}
