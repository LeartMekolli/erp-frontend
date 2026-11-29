import type { PermissionInfo, Role, StaffInvitation } from "@/lib/api/schema-types";
import { formatDay, formatDayMonth } from "@/lib/format/dates";
import { daysBetween, workspaceToday } from "@/lib/orders/labels";

/** The first word of a name: `Dren Krasniqi` is `Dren`. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** A built-in role reads capitalised (erp-api names them `owner`, `member`), a custom role as its author wrote it. */
export function roleName(role: { name: string; is_system: boolean }): string {
  return role.is_system ? role.name.charAt(0).toUpperCase() + role.name.slice(1) : role.name;
}

const WARN_WITHIN_DAYS = 30;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Where a person's skill ends, as words and how loudly to say it. `today` is the workspace's day, `YYYY-MM-DD`. */
export function heldSkillText(
  skill: { expires_on: string | null; expired: boolean },
  today: string,
): { text: string; tone: "plain" | "warn" | "late" } {
  if (skill.expired) return { text: "Expired", tone: "late" };
  if (skill.expires_on === null) return { text: "No end date", tone: "plain" };
  const left = daysBetween(today, skill.expires_on);
  if (left < 0) return { text: "Expired", tone: "late" };
  if (left <= WARN_WITHIN_DAYS) {
    return { text: `Runs out ${formatDayMonth(`${skill.expires_on}T12:00:00Z`, "UTC")}`, tone: "warn" };
  }
  return { text: `Until ${formatDay(skill.expires_on)}`, tone: "plain" };
}

/** How long a waiting invitation has left, counted in whole days of the workspace's zone. */
export function timeLeftText(
  invitation: StaffInvitation,
  now: number,
  timeZone: string,
): { text: string; tone: "plain" | "warn" } {
  const ends = Date.parse(invitation.expires_at);
  if (invitation.status === "expired" || ends <= now) return { text: "Expired", tone: "warn" };
  const left = daysBetween(workspaceToday(timeZone, now), workspaceToday(timeZone, ends));
  if (left <= 0) return { text: "Ends today", tone: "warn" };
  return { text: `${plural(left, "day")} left`, tone: "plain" };
}

/** The invitation's email, as a word and a dot (status never colour alone). `none` is a null `email_status`. */
export const EMAIL_STATUS: Record<
  NonNullable<StaffInvitation["email_status"]> | "none",
  { label: string; dot: "ok" | "late" | "plain" | "hollow" }
> = {
  sending: { label: "Sending", dot: "plain" },
  sent: { label: "Sent", dot: "ok" },
  failed: { label: "Not sent", dot: "late" },
  none: { label: "No email", dot: "hollow" },
};

const NAMED_PERMISSIONS = 3;

/**
 * Permissions in words, in the catalogue's order: `View templates and View payments`, `A, B and C`, or past three
 * `A, B, C and 2 more`. Null without the catalogue or without a name for any of them, so a code key never shows.
 */
export function permissionNames(keys: readonly string[], catalogue: readonly Pick<PermissionInfo, "key" | "name">[] | undefined): string | null {
  if (!catalogue) return null;
  const wanted = new Set(keys);
  const names = catalogue.filter((entry) => wanted.has(entry.key)).map((entry) => entry.name);
  if (names.length === 0) return null;
  const shown = names.slice(0, NAMED_PERMISSIONS);
  const more = wanted.size - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length === 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1) ?? ""}`;
}

/** Who holds a role:`3 people and 1 invitation`, `3 people`, `1 invitation`, or `Nobody`. */
export function roleCountsText(role: Pick<Role, "members_count" | "invitations_count">): string {
  const people = role.members_count === 1 ? "1 person" : `${role.members_count} people`;
  const invitations = plural(role.invitations_count, "invitation");
  if (role.members_count > 0 && role.invitations_count > 0) return `${people} and ${invitations}`;
  if (role.members_count > 0) return people;
  if (role.invitations_count > 0) return invitations;
  return "Nobody";
}
