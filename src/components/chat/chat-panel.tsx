"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { TAB, TAB_ROW } from "@/components/production/tab-classes";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ConversationQuery } from "@/lib/chat/chat-api";
import { useChat } from "@/lib/chat/provider";
import { useUnreadTotals } from "@/lib/chat/queries";
import type { ChatConversation, ChatUnreadTotals } from "@/lib/chat/types";
import { useMediaQuery } from "@/lib/use-media-query";

import { ConversationList } from "./conversation-list";
import { ConversationView } from "./conversation-view";

/** The selector of the top bar's chat button (it carries `data-chat-button`), where focus goes when the panel closes. */
const CHAT_BUTTON = "[data-chat-button]";
/** The page around the panel (`AppShell`'s root). */
const APP_SHELL = "[data-app-shell]";
/** From here up the panel leaves part of the page in view; below it covers the whole screen (Tailwind's `sm`). */
const SM_UP = "(min-width: 640px)";

type TabValue = Extract<ConversationQuery["tab"], "all" | "orders" | "people" | "groups">;

const STAFF_TABS: { value: TabValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "orders", label: "Orders" },
  { value: "people", label: "People" },
  { value: "groups", label: "Groups" },
];

// A partner's orders are its jobs, and it has no groups.
const PARTNER_TABS: { value: TabValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "orders", label: "Jobs" },
  { value: "people", label: "People" },
];

/**
 * The chat over the page, from the right: a non-modal dialog (the page behind it stays usable), 420 px wide on a
 * desktop, leaving 60 px of the page on a tablet and full screen on a phone. It lists the conversations, and
 * choosing one shows it in place. What it shows is the provider's state (`panel`), so it stays open across page moves
 * and a reload starts closed. Esc closes it and hands focus back to the chat button.
 */
export function ChatPanel({ renderStrip }: { renderStrip?: (conversation: ChatConversation) => ReactNode }) {
  const { panel, closePanel } = useChat();
  const root = useRef<HTMLDivElement>(null);
  const open = panel.open;
  const wide = useMediaQuery(SM_UP);
  // The list's tab lives here, above the list, so coming back from a conversation lands on the tab it was opened from.
  const [tab, setTab] = useState<TabValue>("all");

  // On a phone the panel covers the whole page, so the page leaves the Tab order while it is open (WCAG 2.4.11).
  // Declared before the focus effect: closing lifts `inert` before focus goes back to the button inside the page.
  useEffect(() => {
    if (!open || wide) return;
    const page = document.querySelector<HTMLElement>(APP_SHELL);
    page?.toggleAttribute("inert", true);
    return () => {
      page?.toggleAttribute("inert", false);
    };
  }, [open, wide]);

  // Focus goes into the panel when it opens and back to where it came from (the button) when it closes.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    root.current?.focus();
    return () => {
      const back =
        before instanceof HTMLElement && before !== document.body && before.isConnected
          ? before
          : document.querySelector<HTMLElement>(CHAT_BUTTON);
      back?.focus();
    };
  }, [open]);

  // Choosing a conversation, or going back to the list, takes away what had focus (the row, the back arrow): focus
  // stays in the panel, so Esc still closes it.
  const targetKey = panel.target ? `${panel.target.conversationId}|${panel.target.messageId ?? ""}` : "";
  useEffect(() => {
    const element = root.current;
    if (!open || !element || element.contains(document.activeElement)) return;
    element.focus();
  }, [open, targetKey]);

  if (!open) return null;

  // Something inside that used Esc itself (a menu, an edit, the mention list) has already said so.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.stopPropagation();
    closePanel();
  };

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="false"
      aria-label="Chat"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-40 flex flex-col bg-card text-ink shadow-xl outline-none animate-in slide-in-from-right duration-200 motion-reduce:animate-none sm:top-[3.75rem] sm:right-2 sm:bottom-2 sm:left-[60px] sm:rounded-2xl lg:left-auto lg:w-[420px]"
    >
      <PanelBody renderStrip={renderStrip} tab={tab} onTab={setTab} />
    </div>
  );
}

function CloseButton() {
  const { closePanel } = useChat();
  return (
    <Button type="button" variant="ghost" size="icon" onClick={closePanel}>
      <X aria-hidden />
      <span className="sr-only">Close chat</span>
    </Button>
  );
}

function PanelBody({
  renderStrip,
  tab,
  onTab,
}: {
  renderStrip?: (conversation: ChatConversation) => ReactNode;
  tab: TabValue;
  onTab: (tab: TabValue) => void;
}) {
  const { api, panel, openPanel, closePanel } = useChat();
  const router = useRouter();
  const target = panel.target;

  if (target) {
    return (
      <ConversationView
        id={target.conversationId}
        mode="panel"
        messageId={target.messageId}
        renderStrip={renderStrip}
        onBack={() => openPanel()}
        trailing={<CloseButton />}
      />
    );
  }

  return (
    <ConversationBrowser
      tab={tab}
      onTab={onTab}
      onSelect={(conversation) => openPanel({ conversationId: conversation.id })}
      onNewMessage={() => {
        // The sheet that starts a conversation lives on the Chat page.
        closePanel();
        router.push(api.pageHref());
      }}
    />
  );
}

/** The panel's front: the counts, the tabs, the list. */
function ConversationBrowser({
  tab,
  onTab,
  onSelect,
  onNewMessage,
}: {
  tab: TabValue;
  onTab: (tab: TabValue) => void;
  onSelect: (conversation: ChatConversation) => void;
  onNewMessage: () => void;
}) {
  const { api, closePanel } = useChat();
  const { data: totals } = useUnreadTotals(api);
  const tabs = api.area === "partner" ? PARTNER_TABS : STAFF_TABS;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pt-3">
        <h2 className="text-base font-semibold">Chat</h2>
        <div className="flex-1" />
        <Button type="button" variant="primary" onClick={onNewMessage}>
          New message
        </Button>
        <Link
          href={api.pageHref()}
          onClick={closePanel}
          className="rounded-md px-1 text-sm font-medium text-violet-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-violet"
        >
          Open in Chat
        </Link>
        <CloseButton />
      </div>

      {totals && <Counts totals={totals} partner={api.area === "partner"} inbox={api.can.inbox} />}

      <Tabs value={tab} onValueChange={(value) => onTab(value as TabValue)} className="min-h-0 flex-1 gap-0">
        <TabsList variant="line" aria-label="Conversations" className={`${TAB_ROW} px-3`}>
          {tabs.map((item) => (
            <TabsTrigger key={item.value} value={item.value} className={TAB}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((item) => (
          <TabsContent key={item.value} value={item.value} className="min-h-0 overflow-y-auto">
            <ConversationList query={{ tab: item.value }} selectedId={null} onSelect={onSelect} onNewMessage={onNewMessage} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

/**
 * What needs the person, as the server counts it: "Need you" is mentions plus jobs waiting for an answer (a partner has
 * only mentions), "Unanswered" is the inbox (`chat.inbox`, staff only), "Threads" the threads with something new.
 * Nothing at all is said when all are zero.
 */
function Counts({ totals, partner, inbox }: { totals: ChatUnreadTotals; partner: boolean; inbox: boolean }) {
  const counts = [
    { label: "Need you", value: partner ? totals.mentions : totals.mentions + totals.waiting },
    ...(inbox && !partner ? [{ label: "Unanswered", value: totals.unanswered }] : []),
    { label: "Threads", value: totals.threads },
  ];
  if (counts.every((count) => count.value === 0)) return null;
  return (
    <ul aria-label="What needs you" className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2 text-caption text-ink-2">
      {counts.map((count) => (
        <li key={count.label} className={count.value > 0 ? "font-medium text-ink" : undefined}>
          {count.label} <span className="tabular-nums">{count.value}</span>
        </li>
      ))}
    </ul>
  );
}
