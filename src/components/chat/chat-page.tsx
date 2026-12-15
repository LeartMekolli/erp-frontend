"use client";

import { Bookmark, Search } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { OrderStrip } from "@/components/chat-staff/order-strip";
import { TAB, TAB_ROW } from "@/components/production/tab-classes";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ConversationQuery } from "@/lib/chat/chat-api";
import { useChat } from "@/lib/chat/provider";
import { useUnreadTotals } from "@/lib/chat/queries";
import type { ChatConversation, ChatMessage } from "@/lib/chat/types";
import { leaveArrivalNote, useArrivalNote } from "@/lib/navigation/arrival-note";
import { useMediaQuery } from "@/lib/use-media-query";

import { PARTNER_TABS, STAFF_TABS } from "./chat-tabs";
import { ChatTiles, type TileName } from "./chat-tiles";
import { ConversationList } from "./conversation-list";
import { ConversationView } from "./conversation-view";
import { NewMessageSheet } from "./new-message-sheet";
import { SavedSheet } from "./saved-sheet";
import { SearchView } from "./search-view";
import { ThreadPane } from "./thread-pane";
import { ThreadsList } from "./threads-list";

/** From here up the list and the conversation sit side by side (Tailwind's `lg`); below it one shows at a time. */
const LG_UP = "(min-width: 1024px)";

type Tab = ConversationQuery["tab"];

/** "5 unread in 3 conversations", or "Nothing unread". The numbers are the server's (`GET .../unread`). */
function summary(messages: number, conversations: number): string {
  if (messages === 0) return "Nothing unread";
  return `${messages} unread in ${conversations} ${conversations === 1 ? "conversation" : "conversations"}`;
}

/** Only staff see the order behind a conversation; a partner's page has no strip. */
const orderStrip = (conversation: ChatConversation) => <OrderStrip conversation={conversation} />;

/**
 * The message an arrival note, a pin, a saved message or a search hit asked to open at, and the conversation it was
 * left for. A note belongs to its conversation's address, so moving to another conversation drops it. (A thread it
 * names is `openThread`.) `jump` counts the picks, so picking the same message again goes back to it.
 */
interface Arrival {
  conversationId: string | null;
  messageId: string;
  jump: number;
}

/**
 * Puts focus on a message in `section` (its "3 replies" link, else the message itself), or on the messages when the
 * message isn't in the window on screen. False when the section has neither (still loading, or not there).
 */
function focusMessage(section: HTMLElement | null, messageId: string): boolean {
  if (!section) return false;
  const item = Array.from(section.querySelectorAll("[data-message-id]")).find((node) => node.getAttribute("data-message-id") === messageId);
  const target =
    item?.querySelector<HTMLElement>("[data-replies-link]") ??
    item?.querySelector<HTMLElement>('[role="group"]') ??
    section.querySelector<HTMLElement>('[role="region"][aria-label="Messages"]');
  target?.focus();
  return Boolean(target);
}

/**
 * `/chat/:conversationId` and, for a workshop, `/partner-portal/:partnerId/chat/:conversationId`: the title row, the
 * tiles, and the list beside the open conversation. The address says which conversation is open; the tab and the
 * threads list are React state, so a reload opens the default view. Below `lg` the list and the conversation take
 * turns, with a back arrow.
 */
export function ChatPage() {
  const { api, pageList, setPageList } = useChat();
  const { conversationId = null } = useParams<{ conversationId?: string }>();
  const { data: totals } = useUnreadTotals(api);
  const router = useRouter();
  const wide = useMediaQuery(LG_UP);

  const { tab, threads: showThreads } = pageList;
  const setTab = (next: Tab) => setPageList({ tab: next, threads: false });
  const [arrival, setArrival] = useState<Arrival | null>(null);
  // Search replaces the list and the conversation. React state: a reload opens the default view.
  const [searching, setSearching] = useState(false);
  // The New message panel: React state, like the rest of what is on screen.
  const [newMessage, setNewMessage] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  // The thread open beside the conversation: React state, never in the address. It belongs to its conversation, so
  // moving to another one closes it.
  const [openThread, setOpenThread] = useState<{ conversationId: string | null; rootId: string } | null>(null);

  // Lands the open conversation on a message; the same one picked again counts as a new jump.
  const landOn = (messageId: string) => setArrival((old) => ({ conversationId, messageId, jump: (old?.jump ?? 0) + 1 }));

  // A chat link or "Reply in thread" from the panel left a note for this conversation's address.
  useArrivalNote(api.pageHref(conversationId ?? undefined), (note) => {
    if (note.chatMessage === undefined && note.chatThread === undefined) return;
    if (note.chatMessage !== undefined) landOn(note.chatMessage);
    if (note.chatThread !== undefined) setOpenThread({ conversationId, rootId: note.chatThread });
  });
  const here = arrival?.conversationId === conversationId ? arrival : null;
  const threadRootId = conversationId !== null && openThread?.conversationId === conversationId ? openThread.rootId : null;

  const tabs = [
    ...(api.area === "partner" ? PARTNER_TABS : STAFF_TABS),
    ...(api.can.inbox && api.area === "staff" ? [{ value: "unanswered" as const, label: "Unanswered" }] : []),
  ];
  // With a thread open the list folds away on a desktop; below it the thread covers the conversation (full screen on a phone).
  const showList = conversationId === null || (wide && threadRootId === null);
  const showConversation = conversationId !== null ? wide || threadRootId === null : wide;
  const toList = () => router.push(api.pageHref());

  // Where focus goes once a view that held it has gone (WCAG 2.4.3): closing the thread or the search unmounts the
  // button that had it, and focus would fall to <body>. Set by the handler, run once after the next commit.
  const refocus = useRef<(() => void) | null>(null);
  const conversationSection = useRef<HTMLElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const run = refocus.current;
    refocus.current = null;
    run?.();
  });

  // Back to what opened the thread: its root's "3 replies" link (below `lg` the conversation comes back with it).
  const closeThread = () => {
    const rootId = threadRootId;
    if (rootId !== null) refocus.current = () => focusMessage(conversationSection.current, rootId);
    setOpenThread(null);
  };
  const closeSearch = () => {
    refocus.current = () => searchButton.current?.focus();
    setSearching(false);
  };

  const openTile = (tile: TileName) => {
    if (tile === "threads") setPageList({ tab, threads: true });
    else setTab(tile);
  };

  const openNewMessage = () => setNewMessage(true);
  const openSearch = () => setSearching(true);
  const openSaved = () => setSavedOpen(true);

  // A saved or pinned message in the open conversation is landed on here; in another one it is handed to that
  // conversation's address like a search result, and its page picks the note up. A thread reply opens its thread:
  // erp-api finds an `around` message on the main timeline only (`messages.service.ts:219, 225-226`), so landing on a
  // reply would fail for good.
  const openMessage = (message: ChatMessage) => {
    const rootId = message.thread_root_id;
    if (message.conversation_id === conversationId) {
      if (rootId !== null) setOpenThread({ conversationId, rootId });
      else landOn(message.id);
      return;
    }
    const href = api.pageHref(message.conversation_id);
    leaveArrivalNote(href, rootId !== null ? { chatThread: rootId } : { chatMessage: message.id });
    router.push(href);
  };

  return (
    <>
      <NewMessageSheet open={newMessage} onClose={() => setNewMessage(false)} onOpen={(conversation) => router.push(api.pageHref(conversation.id))} />
      <SavedSheet open={savedOpen} onClose={() => setSavedOpen(false)} onOpenMessage={openMessage} />
      {showList && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
          <h1 className="text-title font-semibold">Chat</h1>
          {totals && (
            <p role="status" className="text-sm text-ink-2">
              {summary(totals.messages, totals.conversations)}
            </p>
          )}
          <div className="flex-1" />
          <Button ref={searchButton} type="button" variant="secondary" onClick={openSearch}>
            <Search aria-hidden />
            Search
          </Button>
          <Button type="button" variant="secondary" onClick={openSaved}>
            <Bookmark aria-hidden />
            Saved
          </Button>
          <Button type="button" variant="primary" onClick={openNewMessage}>
            New message
          </Button>
        </div>
      )}

      {showList && totals && (
        <ChatTiles
          totals={totals}
          partner={api.area === "partner"}
          inbox={api.can.inbox}
          active={showThreads ? "threads" : tab === "need_you" || tab === "unanswered" ? tab : null}
          onOpen={openTile}
        />
      )}

      <div className="flex min-h-[28rem] flex-1 gap-3 lg:h-[calc(100dvh-15rem)] lg:flex-none">
        {searching && (
          <SearchView
            current={conversationId}
            onClose={closeSearch}
            onOpenHere={({ id, threadRootId }) => {
              // A hit in the conversation already open: land on it here, no trip. A thread's pane takes focus itself;
              // a message gets it once its window is on screen, else the messages do.
              if (threadRootId !== null) {
                setOpenThread({ conversationId, rootId: threadRootId });
              } else {
                landOn(id);
                refocus.current = () => focusMessage(conversationSection.current, id) || searchButton.current?.focus();
              }
              setSearching(false);
            }}
          />
        )}
        {!searching && showList && (
          <section aria-label="Conversations" className="flex min-h-0 w-full flex-col rounded-2xl bg-card lg:w-[400px] lg:shrink-0">
            <Tabs
              value={showThreads ? "" : tab}
              onValueChange={(value) => setTab(value as Tab)}
              className={showThreads || tab === "need_you" ? "gap-0" : "min-h-0 flex-1 gap-0"}
            >
              <TabsList variant="line" aria-label="Conversation types" className={`${TAB_ROW} px-3`}>
                {tabs.map((item) => (
                  <TabsTrigger key={item.value} value={item.value} className={TAB}>
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {tabs.map((item) => (
                <TabsContent key={item.value} value={item.value} className="min-h-0 overflow-y-auto">
                  <ConversationList
                    query={{ tab: item.value }}
                    selectedId={conversationId}
                    onSelect={(c) => router.push(api.pageHref(c.id))}
                    onNewMessage={openNewMessage}
                  />
                </TabsContent>
              ))}
            </Tabs>

            {/* Need you has no tab of its own: its tile filters the list, and says so. */}
            {!showThreads && tab === "need_you" && (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <div className="flex items-center gap-2 px-4 py-2 text-sm">
                  <span className="font-medium">Need you</span>
                  <Button type="button" variant="link" onClick={() => setTab("all")}>
                    Show all
                  </Button>
                </div>
                <ConversationList query={{ tab: "need_you" }} selectedId={conversationId} onSelect={(c) => router.push(api.pageHref(c.id))} />
              </div>
            )}
            {showThreads && (
              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                <ThreadsList
                  onOpen={(thread) => {
                    if (thread.conversation.id === conversationId) {
                      setOpenThread({ conversationId, rootId: thread.root.id });
                      return;
                    }
                    // Handed over like the panel's "Reply in thread": the conversation's page picks the note up.
                    const href = api.pageHref(thread.conversation.id);
                    leaveArrivalNote(href, { chatThread: thread.root.id });
                    router.push(href);
                  }}
                />
              </div>
            )}
          </section>
        )}

        {!searching && showConversation && (
          <section ref={conversationSection} aria-label="Conversation" className="flex min-h-0 min-w-0 flex-1 flex-col rounded-2xl bg-card">
            {conversationId === null ? (
              <p className="m-auto px-6 text-center text-sm text-ink-2">Choose a conversation to read it</p>
            ) : (
              // The header's back arrow, and the way out of "isn't available to you", lead to the list.
              <ConversationView
                id={conversationId}
                mode="page"
                messageId={here?.messageId}
                jumpKey={here?.jump}
                renderStrip={api.area === "staff" ? orderStrip : undefined}
                onBack={toList}
                onOpenThread={(rootId) => setOpenThread({ conversationId, rootId })}
                onOpenMessage={openMessage}
              />
            )}
          </section>
        )}

        {!searching && conversationId !== null && threadRootId !== null && (
          <section aria-label="Thread" className="flex min-h-0 min-w-0 flex-1 flex-col rounded-2xl bg-card lg:w-[420px] lg:flex-none lg:shrink-0">
            <ThreadPane conversationId={conversationId} rootId={threadRootId} onClose={closeThread} />
          </section>
        )}
      </div>
    </>
  );
}
