import { submitErrorText } from "@/components/production/submit-error";
import { isApiProblem } from "@/lib/api/problem";
import type { PermissionInfo } from "@/lib/api/schema-types";
import { permissionNames } from "@/lib/settings/labels";

/** Your own panel when you're the only owner, and erp-api's 409 `last_owner` when you take Owner off yourself. */
export const ONLY_OWNER = "You're the only owner, so Owner can't be taken off you until someone else has it.";

/** Your own panel in place of Change skills, and erp-api's 403 `own_skills`. */
export const OWN_SKILLS = "Someone else records your skills.";

/** The `permissions` a refusal names (`exceeds_own_permissions`, `person_holds_more`), as strings. */
function namedPermissions(problem: Record<string, unknown>): string[] {
  const given = problem.permissions;
  return Array.isArray(given) ? given.filter((entry): entry is string => typeof entry === "string") : [];
}

/**
 * What a refused change to a person says, in words: erp-api's people refusals by `code`
 * (`users.controller.ts:52-105`, `skills.controller.ts:113-133`, `grants.ts:11-13`), anything else as the move
 * dialogs say it. `own` is the person's own panel, `first` their first name; `catalogue` names the permissions.
 */
export function refusalText(error: unknown, { own, first, catalogue }: { own: boolean; first: string; catalogue: readonly PermissionInfo[] | undefined }): string {
  if (isApiProblem(error)) {
    const names = permissionNames(namedPermissions(error), catalogue);
    switch (error.code) {
      case "last_owner":
        return own ? ONLY_OWNER : `${first} is the only owner, so Owner can't be taken off them until someone else has it.`;
      case "owner_only":
        return "Only an owner can change the Owner role or an owner.";
      case "exceeds_own_permissions":
        return names ? `This gives or takes away ${names}, which you don't hold.` : "This gives or takes away permissions you don't hold.";
      case "person_holds_more":
        return names ? `${first} has ${names}, which you don't hold.` : `${first} has permissions you don't hold.`;
      case "own_account":
        return "You can't deactivate yourself.";
      case "own_skills":
        return OWN_SKILLS;
    }
  }
  return submitErrorText(error);
}
