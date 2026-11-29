import { submitErrorText } from "@/components/production/submit-error";
import { isApiProblem } from "@/lib/api/problem";
import type { PermissionInfo, StaffInvitation } from "@/lib/api/schema-types";
import { formatDayMonth } from "@/lib/format/dates";
import { workspaceToday } from "@/lib/orders/labels";
import { permissionNames } from "@/lib/settings/labels";

import { ONLY_OWNER_GIVES } from "../role-lines";

/** The person erp-api names in a 409 `email_is_staff` (`invitations.controller.ts:31`). */
export interface StaffOfEmail {
  id: string;
  name: string;
  status: "active" | "deactivated";
}

/** `email_is_staff`'s `user`, or null when the refusal is something else or doesn't carry one. */
export function staffOfEmail(error: unknown): StaffOfEmail | null {
  if (!isApiProblem(error) || error.code !== "email_is_staff") return null;
  const user = error.user as Partial<StaffOfEmail> | undefined;
  if (typeof user?.id !== "string" || typeof user.name !== "string") return null;
  return { id: user.id, name: user.name, status: user.status === "deactivated" ? "deactivated" : "active" };
}

/** erp-api's 409 `email_is_other_kind`: the email is a customer's or a partner's person. */
export const EMAIL_IS_OTHER_KIND = "This email belongs to a customer or partner account, so it can't be invited as staff.";

/** Whether a refusal names permissions (`exceeds_own_permissions`), so their names are worth reading. */
export function namesPermissions(error: unknown): boolean {
  return isApiProblem(error) && Array.isArray(error.permissions);
}

/**
 * Why erp-api turned down inviting, sending again or cancelling (`invitations.controller.ts:25-43` and the
 * cancel's docs), in words. The names of the permissions come from the catalogue, when it's read.
 */
export function invitationRefusal(error: unknown, catalogue: readonly PermissionInfo[] | undefined): string {
  if (isApiProblem(error)) {
    const given = Array.isArray(error.permissions) ? error.permissions.filter((entry): entry is string => typeof entry === "string") : [];
    const names = permissionNames(given, catalogue);
    switch (error.code) {
      case "owner_only":
        return ONLY_OWNER_GIVES;
      case "exceeds_own_permissions":
        return names ? `This role has ${names}, which you don't hold, so you can't give it.` : "This role has permissions you don't hold, so you can't give it.";
      case "already_accepted":
        return "They've already joined, so they're on Users now.";
      case "email_is_other_kind":
        return EMAIL_IS_OTHER_KIND;
    }
  }
  return submitErrorText(error);
}

/** When the invitation was made: "Today", or the day and month in the workspace's zone. */
export function sentText(invitation: StaffInvitation, now: number, timeZone: string): string {
  const made = Date.parse(invitation.created_at);
  return workspaceToday(timeZone, made) === workspaceToday(timeZone, now) ? "Today" : formatDayMonth(invitation.created_at, timeZone);
}

/** Whether the invitation's link has stopped working. */
export function hasExpired(invitation: StaffInvitation, now: number): boolean {
  return invitation.status === "expired" || Date.parse(invitation.expires_at) <= now;
}
