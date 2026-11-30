import type { StaffInvitation } from "@/lib/api/schema-types";

/**
 * What sits in the notice above the tabs. Tasks add their own kind; the page draws each one.
 * - `invited`: an invitation made or sent again, saying whether its email went out.
 * - `invite-refused`: Send again from the Invitations list, turned down by erp-api (the notice says why).
 * - `role-saved`: a role's permissions saved; `role` is its name as shown.
 * - `role-deleted`: a role deleted; `role` is its name as shown.
 */
export type SettingsNoticeValue =
  | { kind: "invited"; invitation: StaffInvitation }
  | { kind: "invite-refused"; error: unknown }
  | { kind: "role-saved"; role: string }
  | { kind: "role-deleted"; role: string };

/** What the Settings page lets its tabs and dialogs do outside themselves. */
export interface SettingsPageApi {
  /** Shows a notice above the tabs, in place of any notice there. */
  notify: (notice: SettingsNoticeValue) => void;
  /** Switches to Users and opens that person's panel. */
  openPerson: (userId: string) => void;
  /** Opens the tab's title dialog (Invite someone from an empty list). */
  openTitleDialog: () => void;
}

/**
 * A tab's content. `openPersonId` is the person Users opens as it mounts (`openPerson`). `titleClicks` counts the
 * clicks on a title action the tab shows itself, in its own panel (Roles' New role), rather than in a dialog.
 */
export type TabProps = { page: SettingsPageApi; openPersonId: string | null; titleClicks: number };

/** The tab's title dialog. The page keeps `open`; the dialog calls `onClose` when it should go. */
export type TitleDialogProps = { open: boolean; onClose: () => void; page: SettingsPageApi };
