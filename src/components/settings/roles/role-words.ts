import { submitErrorText } from "@/components/production/submit-error";
import { isApiProblem } from "@/lib/api/problem";
import type { PermissionInfo, Role } from "@/lib/api/schema-types";
import { permissionNames, roleCountsText } from "@/lib/settings/labels";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How many permissions differ between two sets: ticked in one and not the other. */
export function changedCount(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const key of a) if (!b.has(key)) n++;
  for (const key of b) if (!a.has(key)) n++;
  return n;
}

/** "Leave without saving?"'s words for the role editor (Roles mock shot 9). */
export function unsavedRoleText(changes: number, role: string): string {
  return `You changed ${plural(changes, "permission")} on ${role}. They'll be lost.`;
}

/** "Leave without saving?"'s words for New role, which has no name to give yet. */
export const UNSAVED_NEW_ROLE = "This role isn't created yet. Its name and ticks will be lost.";

/** The taken name, under Name (New role, Rename): erp-api's 409 `name_taken`. */
export const nameTakenText = (name: string) => `There's already a role called ${name}.`;

/**
 * The 409 `name_taken` in words. Role names are unique in any case, so the clashing role is named as written, found
 * among the roles AMI holds ("sales desk" says "Sales desk"); a name AMI doesn't hold is said as typed.
 */
export function roleClashText(typed: string, roles: readonly Pick<Role, "name">[] | undefined): string {
  const same = roles?.find((role) => role.name.toLowerCase() === typed.toLowerCase());
  return nameTakenText(same?.name ?? typed);
}

/**
 * What deleting a role does, from erp-api's counts (Roles mock shot 8): "3 people and 1 invitation have this
 * role. They lose its permissions on their next click; the invitation is cancelled.", or for nobody "Nobody
 * has this role and no invitation uses it. This can't be undone."
 */
export function deleteRoleText(role: Pick<Role, "members_count" | "invitations_count">): string {
  const people = role.members_count;
  const invited = role.invitations_count;
  if (people === 0 && invited === 0) return "Nobody has this role and no invitation uses it. This can't be undone.";
  const verb = people + invited === 1 ? "has" : "have";
  const lose = people > 0 ? " They lose its permissions on their next click" : "";
  const cancelled = invited === 0 ? "" : invited === 1 ? "the invitation is cancelled" : "the invitations are cancelled";
  const tail = lose && cancelled ? `${lose}; ${cancelled}.` : lose ? `${lose}.` : ` ${cancelled.charAt(0).toUpperCase()}${cancelled.slice(1)}.`;
  return `${roleCountsText(role)} ${verb} this role.${tail}`;
}

/** A person erp-api's 409 `only_role` names: someone the delete would leave with no role. */
interface Stranded {
  id: string;
  name: string;
}

const NAMED_PEOPLE = 3;

/** `only_role`'s `people`, or none when the refusal is something else. */
export function strandedPeople(error: unknown): Stranded[] {
  if (!isApiProblem(error) || error.code !== "only_role" || !Array.isArray(error.people)) return [];
  return (error.people as unknown[]).flatMap((entry) => {
    const person = entry as Partial<Stranded> | null;
    return typeof person?.id === "string" && typeof person.name === "string" ? [{ id: person.id, name: person.name }] : [];
  });
}

/**
 * erp-api's 409 `only_role` in words, naming who has no other role: "Dren Krasniqi has no other role. Give them
 * another role first, then delete this one." Several read "A and B have…", past three "A, B, C and 2 more have…".
 */
export function onlyRoleText(people: readonly Stranded[]): string {
  const names = people.map((person) => person.name);
  const shown = names.slice(0, NAMED_PEOPLE);
  const more = names.length - shown.length;
  const who =
    more > 0
      ? `${shown.join(", ")} and ${more} more`
      : shown.length <= 1
        ? (shown[0] ?? "Someone")
        : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1) ?? ""}`;
  const verb = names.length > 1 ? "have" : "has";
  return `${who} ${verb} no other role. Give them another role first, then delete this one.`;
}

/**
 * Why erp-api turned down a change to a role (`roles.controller.ts:48-121`), in words: `exceeds_own_permissions`
 * names the permissions once the catalogue is read; `only_role` names the people; anything else as the move
 * dialogs say it. `doing` is a save (create or permissions) or a delete.
 */
export function roleRefusal(error: unknown, catalogue: readonly PermissionInfo[] | undefined, doing: "save" | "delete"): string {
  if (isApiProblem(error)) {
    const given = Array.isArray(error.permissions) ? error.permissions.filter((entry): entry is string => typeof entry === "string") : [];
    const names = permissionNames(given, catalogue);
    switch (error.code) {
      case "exceeds_own_permissions":
        if (doing === "delete") return names ? `This role has ${names}, which you don't hold, so you can't delete it.` : "This role has permissions you don't hold, so you can't delete it.";
        return names ? `This gives or takes away ${names}, which you don't hold.` : "This gives or takes away permissions you don't hold.";
      case "system_role":
        return "Built-in roles can't be changed.";
      case "only_role":
        return onlyRoleText(strandedPeople(error));
    }
  }
  return submitErrorText(error);
}

/**
 * How much a role allows, from erp-api's counts: its `permissions` against `GET /permissions`' length.
 * "All 40" when it has every one, "3 of 40" otherwise, and "3 permissions" while the catalogue isn't there.
 */
export function permissionsShare(role: Pick<Role, "permissions">, total: number | undefined): string {
  const held = role.permissions.length;
  if (total === undefined) return plural(held, "permission");
  return held >= total ? `All ${total}` : `${held} of ${total}`;
}

/** The panel's line under the role's name: "15 of 40 permissions", "All 40 permissions", or "15 permissions". */
export function permissionsLine(role: Pick<Role, "permissions">, total: number | undefined): string {
  return total === undefined ? permissionsShare(role, total) : `${permissionsShare(role, total)} permissions`;
}

/** Who holds a role, short, for the phone's line under its name: "1 person", "2 people, 1 invited", "1 invited", "Nobody". */
export function phoneHoldersText(role: Pick<Role, "members_count" | "invitations_count">): string {
  const people = role.members_count === 1 ? "1 person" : `${role.members_count} people`;
  const invited = `${role.invitations_count} invited`;
  if (role.members_count > 0 && role.invitations_count > 0) return `${people}, ${invited}`;
  if (role.members_count > 0) return people;
  if (role.invitations_count > 0) return invited;
  return "Nobody";
}
