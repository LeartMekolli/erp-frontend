import type { MeResponse } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";

export type SettingsTab = "users" | "invitations" | "roles" | "skills";

/** Every tab, in the order they show. */
export const SETTINGS_TABS: readonly { tab: SettingsTab; label: string }[] = [
  { tab: "users", label: "Users" },
  { tab: "invitations", label: "Invitations" },
  { tab: "roles", label: "Roles" },
  { tab: "skills", label: "Skills" },
];

/** The tabs this person may open: the people lists need `user.read`, the roles `role.read`. */
export function visibleTabs(me: MeResponse): SettingsTab[] {
  return SETTINGS_TABS.map(({ tab }) => tab).filter((tab) => (tab === "roles" ? can(me, "role.read") : can(me, "user.read")));
}

/** The title action for a tab, and who gets it. Inviting also reads the roles, to pick one. */
export const TITLE_ACTIONS: Record<SettingsTab, { label: string; allowed: (me: MeResponse) => boolean }> = {
  users: { label: "Invite someone", allowed: (me) => can(me, "user.invite") && can(me, "role.read") },
  invitations: { label: "Invite someone", allowed: (me) => can(me, "user.invite") && can(me, "role.read") },
  roles: { label: "New role", allowed: (me) => can(me, "role.write") },
  skills: { label: "Add skill", allowed: (me) => can(me, "settings.write") },
};
