"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { formatDate, formatTime } from "@/lib/format/dates";
import { useFormat } from "@/lib/format/use-format";
import { useChat } from "@/lib/chat/provider";
import type { PendingMessage } from "@/lib/chat/outbox";
import { useAnchoredHistory, useHistory, useMarkRead, useSendMessage } from "@/lib/chat/queries";
import { buildTimeline, JOIN_WITHIN_MS, type TimelineItem } from "@/lib/chat/timeline";
import type { ChatConversation, ChatMessage } from "@/lib/chat/types";

import { MessageItem } from "./message-item";

/** Within this many pixels of the end counts as being at the bottom. */
const BOTTOM_SLACK = 24;
/** The server is told how far the person has read at most this often. */
export const READ_EVERY_MS = 1_000;

/**
 * A conversation's messages, oldest at the top. It opens at the New line (the first message the person hasn't read)
 * or at the bottom; when that message isn't on the newest page it opens a window around it instead. It pages back
 * while scrolling up, tells the server what has been read once the newest message is in view in a visible tab, and
 * says aloud, politely, when someone else writes.
 */
export function Timeline(props: TimelineProps) {
  // One conversation's scroll, window and read state never carry over to the next.
  return <TimelineOf key={props.conversation.id} {...props} />;
}

interface TimelineProps {
  conversation: ChatConversation;
  mode: "panel" | "page";
  /** Open at this message (a link or a notification named it) instead of at the first unread one. */
  anchorId?: string;
  /** Quote a message in the composer. */
  onReply?: (message: ChatMessage) => void;
  /** Open a thread (the root message's id) beside the timeline. */
  onOpenThread?: (rootId: string) => void;
}

const noop = () => {};

function TimelineOf({ conversation, mode, anchorId, onReply = noop, onOpenThread = noop }: TimelineProps) {
  const { api, outbox } = useChat();
  const { timeZone } = useFormat();
  const id = conversation.id;

  const latest = useHistory(api, id);
  // Where the person left off, as the server said when the conversation opened; kept so the New line stays after
  // reading moves the server's pointer. Null once seen that there is none.
  const [opened, setOpened] = useState<{ firstUnreadId: string | null } | null>(null);
  // The message an `around` window is opened at, when the first unread one isn't on the newest page.
  const [anchor, setAnchor] = useState<string | null>(anchorId ?? null);
  if (opened === null && latest.data) {
    const firstUnreadId = latest.firstUnreadId;
    setOpened({ firstUnreadId });
    // A message named by the caller wins over the first unread one.
    if (!anchorId && firstUnreadId && !latest.messages.some((message) => message.id === firstUnreadId)) setAnchor(firstUnreadId);
  }
  // The message to bring into view once, when the window it opens in has arrived.
  const wanted = useRef<string | null>(anchorId ?? null);
  const anchored = useAnchoredHistory(api, id, anchor ?? "", anchor !== null);

  const inWindow = anchor !== null;
  const view = inWindow ? anchored : latest;
  const messages = view.messages;
  // A window opened at an older message has the newest end out of sight until it has paged forward to it.
  const atLatestEnd = !inWindow || anchored.reachedLatest;

  const pending = useSyncExternalStore(
    outbox.subscribe,
    () => outbox.pending(id, null),
    () => outbox.pending(id, null),
  );
  const items = useMemo(
    () =>
      buildTimeline(messages, atLatestEnd ? pending : [], {
        firstUnreadId: opened?.firstUnreadId ?? null,
        joinWithinMs: JOIN_WITHIN_MS,
        timeZone,
      }),
    [messages, pending, atLatestEnd, opened, timeZone],
  );

  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);
  // How many times the view was sent to the latest message; each one places the scroll at the bottom once.
  const [jumps, setJumps] = useState(0);
  /** Which view the scroll was placed for, so it is placed once per view and not on every change. */
  const placedFor = useRef<string | null>(null);
  const measured = useRef<{ firstId: string | null; height: number }>({ firstId: null, height: 0 });

  // A message this person sends while an older window is open would be hidden (pending entries show only at the
  // latest end, and `message.created` isn't added to such a window), and so would its failure: go to the latest.
  const [pendingSeen, setPendingSeen] = useState(pending);
  if (pendingSeen !== pending) {
    setPendingSeen(pending);
    if (!atLatestEnd && pending.some((entry) => entry.state === "sending" && !pendingSeen.includes(entry))) {
      setAtBottom(true);
      setAnchor(null);
      setJumps((count) => count + 1);
    }
  }
  const viewKey = anchor ?? "latest";
  const ready = !view.isPending && !view.isError;

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !ready) return;
    const firstId = messages[0]?.id ?? null;
    const before = measured.current;
    measured.current = { firstId, height: element.scrollHeight };

    if (placedFor.current !== `${viewKey}|${jumps}`) {
      placedFor.current = `${viewKey}|${jumps}`;
      const target = wanted.current
        ? Array.from(element.querySelectorAll("[data-message-id]")).find((node) => node.getAttribute("data-message-id") === wanted.current)
        : null;
      wanted.current = null;
      // After "Jump to latest" (or a send from an older window) the view goes to the bottom, not back to the New line.
      const divider = jumps === 0 ? element.querySelector("[data-new-line]") : null;
      if (target) target.scrollIntoView({ block: "center" });
      else if (divider) divider.scrollIntoView({ block: "start" });
      else element.scrollTop = element.scrollHeight;
      // Where the scroll now stands, measured before this commit's effects run: the scroll event comes a frame later,
      // and until then the read mark below would take the New line in view for the bottom and mark it all read.
      const bottom = isAtBottom(element);
      atBottomRef.current = bottom;
      setAtBottom(bottom);
      return;
    }
    if (before.firstId !== null && firstId !== before.firstId && !atBottomRef.current) {
      // Older messages came in above: keep what the person was reading where it was.
      element.scrollTop += element.scrollHeight - before.height;
    } else if (atBottomRef.current && atLatestEnd) {
      element.scrollTop = element.scrollHeight;
    }
  }, [items, ready, viewKey, jumps, atLatestEnd, messages]);

  function onScroll() {
    const element = scroller.current;
    if (!element) return;
    const bottom = isAtBottom(element);
    atBottomRef.current = bottom;
    setAtBottom(bottom);
  }

  function jumpToLatest() {
    atBottomRef.current = true;
    setAtBottom(true);
    setAnchor(null);
    setJumps((count) => count + 1);
  }

  // Reading: the newest message the server has, once it is in view in a visible tab.
  const visible = useTabVisible();
  const markRead = useMarkRead(api);
  const newestId = messages[messages.length - 1]?.id ?? null;
  const canRead = atBottom && atLatestEnd && visible && newestId !== null;
  const lastRead = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  const { mutate } = markRead;
  useEffect(() => {
    // The ref too: the placement above measured the scroll in this same commit, before `atBottom` could follow it.
    if (!canRead || !atBottomRef.current || newestId === null || lastRead.current.id === newestId) return;
    const send = () => {
      lastRead.current = { id: newestId, at: Date.now() };
      mutate(
        { conversationId: id, messageId: newestId },
        {
          onError: () => {
            // Best effort: allow the next change to try again.
            if (lastRead.current.id === newestId) lastRead.current = { ...lastRead.current, id: null };
          },
        },
      );
    };
    const wait = lastRead.current.at + READ_EVERY_MS - Date.now();
    if (wait <= 0) {
      send();
      return;
    }
    const timer = setTimeout(send, wait);
    return () => clearTimeout(timer);
  }, [canRead, newestId, id, mutate]);

  // Announcing: a new newest message from someone else, in the same view as before (changing view isn't news).
  const [seen, setSeen] = useState<{ view: string; id: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const newest = messages[messages.length - 1] ?? null;
  if (newest && (seen === null || seen.id !== newest.id || seen.view !== viewKey)) {
    setSeen({ view: viewKey, id: newest.id });
    if (seen && seen.view === viewKey && !newest.system && newest.author && newest.author.id !== api.meId) {
      setAnnouncement(`${newest.author.name} sent a message`);
    }
  }

  const padding = mode === "panel" ? "px-3" : "px-6";
  // "Seen by" belongs under my newest message only.
  const lastOwnId = messages.findLast((item) => !item.system && item.author?.id === api.meId && item.deleted_at === null)?.id ?? null;

  if (view.isPending) {
    return (
      <div className={`flex flex-1 flex-col gap-3 py-4 ${padding}`}>
        <p role="status" className="sr-only">
          Loading messages…
        </p>
        {[0, 1, 2].map((n) => (
          <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
        ))}
      </div>
    );
  }

  if (view.isError && messages.length === 0) {
    return (
      <div className={`py-4 ${padding}`}>
        <LoadFailure error={view.error} fallback="The messages couldn't be loaded." onRetry={() => void view.refetch()} />
      </div>
    );
  }

  // Older messages: the newest window pages back with its cursor, an opened-at-a-message window with `before`.
  const older = inWindow
    ? {
        hasNextPage: anchored.hasPreviousPage,
        isFetchingNextPage: anchored.isFetchingPreviousPage,
        isFetchNextPageError: anchored.isFetchPreviousPageError,
        pageCount: 1,
        fetchNextPage: anchored.fetchPreviousPage,
      }
    : {
        hasNextPage: latest.hasNextPage,
        isFetchingNextPage: latest.isFetchingNextPage,
        isFetchNextPageError: latest.isFetchNextPageError,
        pageCount: 1,
        fetchNextPage: latest.fetchNextPage,
      };
  const newer = {
    hasNextPage: inWindow && anchored.hasNextPage,
    isFetchingNextPage: anchored.isFetchingNextPage,
    isFetchNextPageError: anchored.isFetchNextPageError,
    pageCount: 1,
    fetchNextPage: anchored.fetchNextPage,
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        role="region"
        aria-label="Messages"
        tabIndex={0}
        onScroll={onScroll}
        className={`min-h-0 flex-1 overflow-y-auto py-3 ${padding}`}
      >
        <ListEnd list={older} more="Show earlier messages" />
        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-2">No messages yet</p>
        ) : (
          <ol className="flex flex-col">
            {items.map((item, index) => (
              <TimelineRow
                key={rowKey(item, index)}
                item={item}
                timeZone={timeZone}
                mode={mode}
                lastOwnId={lastOwnId}
                onReply={onReply}
                onOpenThread={onOpenThread}
              />
            ))}
          </ol>
        )}
        <ListEnd list={newer} more="Show later messages" />
      </div>
      {(!atBottom || !atLatestEnd) && (
        <Button type="button" variant="secondary" onClick={jumpToLatest} className="absolute right-4 bottom-3 shadow-md">
          Jump to latest
        </Button>
      )}
      {/* Only what someone else writes is announced, never typing. */}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

/** Whether the end of the list is in view (within `BOTTOM_SLACK`). */
export function isAtBottom(element: HTMLElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK;
}

/** True while the tab is on screen; read marks and the announcements only matter then. */
export function useTabVisible(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
    () => document.visibilityState === "visible",
    () => true,
  );
}

function rowKey(item: TimelineItem, index: number): string {
  switch (item.type) {
    case "day":
      return `day-${item.date}`;
    case "new":
      return "new";
    case "message":
      return item.message.id;
    case "pending":
      return `pending-${item.pending.clientMessageId}`;
    default:
      return String(index);
  }
}

function TimelineRow({
  item,
  timeZone,
  mode,
  lastOwnId,
  onReply,
  onOpenThread,
}: {
  item: TimelineItem;
  timeZone: string;
  mode: "panel" | "page";
  lastOwnId: string | null;
  onReply: (message: ChatMessage) => void;
  onOpenThread: (rootId: string) => void;
}) {
  switch (item.type) {
    case "day":
      return (
        <li className="py-2 text-center text-caption text-ink-2">
          <time dateTime={item.date}>{formatDate(item.date, timeZone)}</time>
        </li>
      );
    case "new":
      return (
        <li data-new-line className="flex items-center gap-2 py-2 text-caption font-medium text-violet-ink" aria-label="New messages">
          <span aria-hidden className="h-px flex-1 bg-violet-ink/40" />
          New
          <span aria-hidden className="h-px flex-1 bg-violet-ink/40" />
        </li>
      );
    case "message":
      return (
        <li data-message-id={item.message.id}>
          <MessageItem
            message={item.message}
            joined={item.joined}
            mode={mode}
            onReply={onReply}
            onOpenThread={onOpenThread}
            isLastOwn={item.message.id === lastOwnId}
          />
        </li>
      );
    case "pending":
      return (
        <li>
          <PendingLine pending={item.pending} timeZone={timeZone} />
        </li>
      );
  }
}

/** A message of mine the server hasn't confirmed: sending, or it didn't go through. */
export function PendingLine({ pending, timeZone }: { pending: PendingMessage; timeZone: string }) {
  const { outbox } = useChat();
  const { retry } = useSendMessage(pending.conversationId);
  return (
    <div className="pt-2 pb-0.5 opacity-80">
      <p className="flex items-baseline gap-2 text-sm">
        <span className="font-medium text-ink">You</span>
        <time dateTime={pending.createdAt} className="text-caption text-ink-2">
          {formatTime(pending.createdAt, timeZone)}
        </time>
      </p>
      {/* The words as they were written ("@Ana Kola"), not the tokens that were sent. */}
      <p className="text-sm break-words whitespace-pre-wrap text-ink">{pending.shown?.text ?? pending.body.body ?? ""}</p>
      {pending.state === "sending" ? (
        <p className="text-caption text-ink-2">Sending</p>
      ) : (
        <>
          <p className="text-caption text-late-ink">
            <span>Not sent.</span>{" "}
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => void retry(pending)}>
              Try again
            </button>
            {/* For a refusal that trying again can't fix (too long, a file it won't take, a read-only conversation). */}
            <span aria-hidden> · </span>
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => outbox.discard(pending.clientMessageId)}>
              Remove
            </button>
          </p>
          {pending.error && <p className="text-caption text-ink-2">{pending.error}</p>}
        </>
      )}
    </div>
  );
}
