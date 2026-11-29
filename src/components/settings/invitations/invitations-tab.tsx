"use client";

import { MoreHorizontal, Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "cn";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { StaffInvitation } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { useFormat } from "@/lib/format/use-format";
import { useOnline } from "@/lib/query/use-online";
import { EMAIL_STATUS, roleName, timeLeftText } from "@/lib/settings/labels";
import { useInvitations, useInvite } from "@/lib/settings/queries";
import { TITLE_ACTIONS } from "@/lib/settings/tabs";
import { useMediaQuery } from "@/lib/use-media-query";

import type { TabProps } from "../page-api";
import { SkillFlag } from "../users/users-table";

import { CancelInvitationDialog } from "./cancel-invitation-dialog";
import { hasExpired, sentText } from "./invitation-words";

const DOT = { ok: "bg-ship", late: "bg-late", plain: "bg-ink-2", hollow: "border-[1.5px] border-ink-2" } as const;

/** What became of the invitation's email, as a dot plus the word (`EMAIL_STATUS`). */
function EmailStatus({ status, className }: { status: StaffInvitation["email_status"]; className?: string }) {
  const said = EMAIL_STATUS[status ?? "none"];
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-ink", className)}>
      <span aria-hidden data-dot={said.dot} className={cn("size-2 shrink-0 rounded-full", DOT[said.dot])} />
      {said.label}
    </span>
  );
}

/** Days left in plain ink; the last day in warning ink with a clock, and an expired one in late ink with an alert. */
function TimeLeft({ invitation, now, timeZone }: { invitation: StaffInvitation; now: number; timeZone: string }) {
  const said = timeLeftText(invitation, now, timeZone);
  if (said.tone === "plain") return <span className="whitespace-nowrap">{said.text}</span>;
  return <SkillFlag text={said.text} tone={hasExpired(invitation, now) ? "late" : "warn"} />;
}

/**
 * Puts focus back on the Send again (wide) or ⋯ (phone) of the row `pending` names, once that control is
 * there and enabled, then forgets it. Does nothing if focus already moved somewhere in the list.
 */
function focusAfterSend(listBox: HTMLElement | null, pending: { current: string | undefined }) {
  const email = pending.current;
  if (!email || !listBox) return;
  if (listBox.contains(document.activeElement)) {
    pending.current = undefined;
    return;
  }
  const row = [...listBox.querySelectorAll<HTMLElement>("[data-email]")].find((candidate) => candidate.dataset.email === email);
  const control = row?.querySelector<HTMLElement>("[data-send-again]") ?? row?.querySelector<HTMLElement>("[data-return-focus]");
  if (!control || (control instanceof HTMLButtonElement && control.disabled)) return;
  control.focus();
  pending.current = undefined;
}

function Head({ className, children }: { className?: string; children: ReactNode }) {
  return <th className={cn("px-3 pt-3 pb-2 text-left text-caption font-medium whitespace-nowrap text-ink-2", className)}>{children}</th>;
}

function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return <td className={cn("border-t border-line px-2.5 py-2.5 align-middle md:px-3", className)}>{children}</td>;
}

/**
 * Settings' Invitations tab (Invitations mock shots 1 and 6): everyone invited who hasn't joined, waiting or
 * expired, newest first, from `GET /users/invitations`. With `user.invite`, each row has Send again (the same
 * email and role once more, which starts a fresh 7 days) and Cancel, which asks first; on a phone they sit in
 * a ⋯ menu. Send again's answer shows in the page's notice.
 */
export function InvitationsTab({ page }: TabProps) {
  const me = useMe().data;
  const format = useFormat();
  const online = useOnline();
  const wide = useMediaQuery("(min-width: 768px)");
  const list = useInvitations();
  const send = useInvite();
  const [cancelling, setCancelling] = useState<StaffInvitation | null>(null);
  const listBox = useRef<HTMLDivElement>(null);
  // The email of the row whose Cancel was pressed, for focus once the dialog closes.
  const lastAsked = useRef<string | undefined>(undefined);
  const mayAct = can(me, "user.invite");
  const mayStart = me ? TITLE_ACTIONS.invitations.allowed(me) : false;
  // Time left as of when erp-api answered, so a render stays pure; each refetch moves it on.
  const now = list.dataUpdatedAt;

  // The email whose Send again just worked. Its row moves to the top, and the button was disabled while
  // sending, so focus is lost; it goes back to that row's Send again (or ⋯ on a phone) once the row has moved.
  const sentAgain = useRef<string | undefined>(undefined);

  // Runs after the list redraws in its new order and the button is enabled again.
  useEffect(() => focusAfterSend(listBox.current, sentAgain), [list.items, send.isPending]);

  function sendAgain(invitation: StaffInvitation) {
    send.mutate(
      { email: invitation.email, role_id: invitation.role.id },
      {
        onSuccess: (answer) => {
          page.notify({ kind: "invited", invitation: answer });
          sentAgain.current = invitation.email;
          focusAfterSend(listBox.current, sentAgain);
        },
        onError: (error) => page.notify({ kind: "invite-refused", error }),
      },
    );
  }

  // After the cancel dialog: back to that row's actions, or, once the row is gone, to the list.
  function refocus(email: string | undefined) {
    const rows = [...(listBox.current?.querySelectorAll<HTMLElement>("[data-email]") ?? [])];
    const control = rows.find((row) => row.dataset.email === email)?.querySelector<HTMLElement>("[data-return-focus]");
    (control ?? listBox.current)?.focus();
  }

  const content = list.isPending ? (
    <div role="status" aria-label="Loading invitations" className="flex flex-col gap-2 pt-3">
      {[0, 1, 2].map((n) => (
        <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
      ))}
    </div>
  ) : list.isError && list.items.length === 0 ? (
    <div className="px-1 pt-3">
      <LoadFailure error={list.error} fallback="Invitations couldn't be loaded." onRetry={() => void list.refetch()} />
    </div>
  ) : list.items.length === 0 ? (
    <div ref={listBox} tabIndex={-1} className="flex flex-col items-center gap-3 px-6 py-14 text-center outline-none">
      <p className="text-[15px] font-semibold text-ink">Nobody is waiting to join.</p>
      <p className="max-w-[46ch] text-sm/normal text-ink-2">Invite someone, and they show here until they accept.</p>
      {mayStart && (
        <Button variant="secondary" onClick={page.openTitleDialog}>
          <Plus aria-hidden />
          Invite someone
        </Button>
      )}
    </div>
  ) : (
    <div ref={listBox} tabIndex={-1} className="outline-none">
      <table className="w-full border-collapse text-sm">
        <thead className="max-md:sr-only">
          <tr>
            <Head>Email</Head>
            <Head className="hidden md:table-cell">Role</Head>
            <Head className="hidden xl:table-cell">Invited by</Head>
            <Head className="hidden xl:table-cell">Sent</Head>
            <Head className="hidden md:table-cell">Time left</Head>
            <Head className="hidden md:table-cell">Email sent</Head>
            {mayAct && (
              <Head className="w-px">
                <span className="sr-only">Actions</span>
              </Head>
            )}
          </tr>
        </thead>
        <tbody>
          {list.items.map((invitation) => {
            const role = roleName(invitation.role);
            const sending = send.isPending && send.variables?.email === invitation.email;
            return (
              // One row per email (erp-api lists the newest), so Send again's new invitation keeps the row.
              <tr key={invitation.email} data-email={invitation.email}>
                {/* `w-full max-w-0` gives the email only the width left over, so a long one is cut (its full text in
                    `title`), not the table widened past the screen; at 768 px the other columns leave little. */}
                <Cell className="w-full max-w-0">
                  <span className="block truncate font-semibold text-ink" title={invitation.email}>
                    {invitation.email}
                  </span>
                  {/* Below 768 px the other columns go, and their words sit under the email (mock shot 6). */}
                  {!wide && (
                    <>
                      <span className="block truncate text-caption text-ink-2">
                        {role}
                        {" · "}
                        <TimeLeft invitation={invitation} now={now} timeZone={format.timeZone} />
                      </span>
                      <EmailStatus status={invitation.email_status} className="mt-1 text-caption" />
                    </>
                  )}
                </Cell>
                <Cell className="hidden md:table-cell">
                  <span className="inline-flex items-center rounded-lg bg-ground px-2 py-0.5 text-caption whitespace-nowrap text-ink">{role}</span>
                </Cell>
                <Cell className="hidden text-ink xl:table-cell">{invitation.invited_by?.name ?? "Platform admin"}</Cell>
                <Cell className="hidden whitespace-nowrap text-ink xl:table-cell">{sentText(invitation, now, format.timeZone)}</Cell>
                <Cell className="hidden text-ink md:table-cell">
                  <TimeLeft invitation={invitation} now={now} timeZone={format.timeZone} />
                </Cell>
                <Cell className="hidden md:table-cell">
                  <EmailStatus status={invitation.email_status} />
                </Cell>
                {mayAct && (
                  <Cell className="max-md:align-top">
                    {wide ? (
                      <span className="flex justify-end gap-1">
                        <Button
                          variant="secondary"
                          aria-label={`Send again to ${invitation.email}`}
                          data-send-again
                          disabled={!online || sending}
                          aria-busy={sending || undefined}
                          onClick={() => sendAgain(invitation)}
                          className="h-8 px-3 text-caption pointer-coarse:h-11"
                        >
                          {sending ? "Sending…" : "Send again"}
                        </Button>
                        <Button
                          variant="ghost"
                          aria-label={`Cancel the invitation to ${invitation.email}`}
                          data-return-focus
                          onClick={() => {
                            lastAsked.current = invitation.email;
                            setCancelling(invitation);
                          }}
                          className="h-8 px-3 text-caption pointer-coarse:h-11"
                        >
                          Cancel
                        </Button>
                      </span>
                    ) : (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Actions for ${invitation.email}`} aria-busy={sending || undefined} data-return-focus>
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
                          <DropdownMenuItem disabled={!online || sending} onSelect={() => sendAgain(invitation)} className="min-h-11">
                            Send again
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              lastAsked.current = invitation.email;
                              setCancelling(invitation);
                            }}
                            className="min-h-11"
                          >
                            Cancel
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </Cell>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <ListEnd list={list} end="Once someone joins, they move to Users." />
    </div>
  );

  return (
    <>
      {content}
      {/* Outside the list, so cancelling the last invitation closes it as usual. */}
      <CancelInvitationDialog invitation={cancelling} onClose={() => setCancelling(null)} onClosed={() => refocus(lastAsked.current)} />
    </>
  );
}
