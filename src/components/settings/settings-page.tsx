"use client";

import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useState, type ComponentType } from "react";

import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SETTINGS_TABS, TITLE_ACTIONS, visibleTabs, type SettingsTab } from "@/lib/settings/tabs";

import { InvitedNotice, RefusedNotice } from "./invitations/invitation-notices";
import { InvitationsTab } from "./invitations/invitations-tab";
import { InviteDialog } from "./invitations/invite-dialog";
import type { SettingsNoticeValue, SettingsPageApi, TabProps, TitleDialogProps } from "./page-api";
import { UsersTab } from "./users/users-tab";

/**
 * What each tab shows. Tasks fill their entry in as they build a tab; a tab with no entry is empty.
 */
const TAB_CONTENT: Partial<Record<SettingsTab, ComponentType<TabProps>>> = { users: UsersTab, invitations: InvitationsTab };

/**
 * What the tab's title action opens (Invite someone, New role, Add skill). The page keeps `open`; the dialog
 * calls `onClose` when it should go. A tab with no entry has a title action that does nothing yet.
 * Invitations shares Users' invite dialog.
 */
const TITLE_DIALOG: Partial<Record<SettingsTab, ComponentType<TitleDialogProps>>> = { users: InviteDialog, invitations: InviteDialog };

/**
 * `/settings`: people and roles, a tab for each. The chosen tab, the notice above the tabs and the person
 * Users should open are state; the address never changes.
 */
export function SettingsPage() {
  const { data: me } = useMe();
  const [picked, setPicked] = useState<SettingsTab | null>(null);
  const [openFor, setOpenFor] = useState<SettingsTab | null>(null);
  // A new notice is a new element, so it's announced again even when its words are the same.
  const [notice, setNotice] = useState<{ value: SettingsNoticeValue; n: number } | null>(null);
  // `openPerson`: whom Users opens, and a count that mounts Users afresh for each request.
  const [personToOpen, setPersonToOpen] = useState<{ id: string; n: number } | null>(null);
  if (!me) return null;
  const tabs = visibleTabs(me);
  if (tabs.length === 0) notFound();
  const tab = picked && tabs.includes(picked) ? picked : tabs[0];
  if (!tab) return null;

  const action = TITLE_ACTIONS[tab];
  const Dialog = TITLE_DIALOG[tab];
  const page: SettingsPageApi = {
    notify: (value) => setNotice((current) => ({ value, n: (current?.n ?? 0) + 1 })),
    openPerson: (id) => {
      setOpenFor(null);
      setPicked("users");
      setPersonToOpen((current) => ({ id, n: (current?.n ?? 0) + 1 }));
    },
    openTitleDialog: () => setOpenFor(tab),
  };
  const switchTab = (next: SettingsTab) => {
    setPicked(next);
    // A person asked for is opened once; coming back to Users later starts as usual.
    setPersonToOpen((current) => (current ? { id: "", n: current.n } : null));
  };
  const dismiss = () => setNotice(null);

  return (
    <>
      <div className="flex items-center gap-3 pt-1">
        <h1 className="text-title font-semibold">Settings</h1>
        {action.allowed(me) && (
          <Button className="ml-auto max-md:size-11 max-md:p-0" onClick={() => setOpenFor(tab)}>
            <Plus aria-hidden />
            {/* On a phone the button is the plus alone (Invitations mock shot 6); its name stays the same. */}
            <span className="max-md:sr-only">{action.label}</span>
          </Button>
        )}
      </div>
      {notice?.value.kind === "invited" && <InvitedNotice key={notice.n} invitation={notice.value.invitation} onDismiss={dismiss} />}
      {notice?.value.kind === "invite-refused" && <RefusedNotice key={notice.n} error={notice.value.error} onDismiss={dismiss} />}
      <Tabs value={tab} onValueChange={(next) => switchTab(next as SettingsTab)} className="gap-0 rounded-[20px] bg-card p-2 md:p-3">
        <div className="overflow-x-auto border-b border-line px-1 pb-3">
          <TabsList variant="line" aria-label="Settings" className="h-11 md:h-9">
            {SETTINGS_TABS.filter((entry) => tabs.includes(entry.tab)).map((entry) => (
              <TabsTrigger key={entry.tab} value={entry.tab} className="min-h-11 px-3 md:min-h-0">
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {tabs.map((entry) => {
          const Content = TAB_CONTENT[entry];
          const opening = entry === "users" && personToOpen?.id ? personToOpen.id : null;
          return (
            <TabsContent key={entry} value={entry} className="pt-3">
              {Content && <Content key={entry === "users" ? (personToOpen?.n ?? 0) : undefined} page={page} openPersonId={opening} />}
            </TabsContent>
          );
        })}
      </Tabs>
      {Dialog && <Dialog open={openFor === tab} onClose={() => setOpenFor(null)} page={page} />}
    </>
  );
}
