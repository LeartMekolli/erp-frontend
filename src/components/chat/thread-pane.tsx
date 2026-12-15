"use client";

import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/use-format";
import { useChat } from "@/lib/chat/provider";
import { useConversation, useReadThread, useThread } from "@/lib/chat/queries";
import type { ChatMessage } from "@/lib/chat/types";

import { Composer } from "./composer";
import { MessageItem } from "./message-item";
import { isAtBottom, PendingLine, READ_EVERY_MS, useTabVisible } from "./timeline";

/**
 * One thread beside its conversation: the root message, its replies oldest first (paging forward), and a composer of
 * its own that sends replies (`threadRootId`). Like the timeline, it tells the server how far the person has read once
 * the newest reply is in view in a visible tab, which also follows the thread. Live replies reach it through
 * `applyChatEvent`, so nothing is polled here.
 */
export function ThreadPane({ conversationId, rootId, onClose }: { conversationId: string; rootId: string; onClose: () => void }) {
  // Nothing of one thread (the scroll, a quote being written) carries over to the next.
  return <PaneOf key={rootId} conversationId={conversationId} rootId={rootId} onClose={onClose} />;
}

const noop = () => {};

function PaneOf({ conversationId, rootId, onClose }: { conversationId: string; rootId: string; onClose: () => void }) {
  const { api, outbox } = useChat();
  const { timeZone } = useFormat();
  const conversation = useConversation(api, conversationId);
  const thread = useThread(api, rootId);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);

  const root = thread.messages[0] ?? null;
  const replies = useMemo(() => thread.messages.slice(1), [thread.messages]);
  const pending = useSyncExternalStore(
    outbox.subscribe,
    () => outbox.pending(conversationId, rootId),
    () => outbox.pending(conversationId, rootId),
  );

  // Focus starts on the pane's heading when it opens: below `lg` the button that opened it has just gone (the pane
  // covers the conversation), and at any size the keyboard should land where the thread is (WCAG 2.4.3).
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);
  const placed = useRef(false);
  const ready = !thread.isPending && !thread.isError;

  // The thread opens at its end, where the newest reply is; later replies keep it there while it stays at the end.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !ready) return;
    if (!placed.current) {
      placed.current = true;
      element.scrollTop = element.scrollHeight;
      atBottomRef.current = isAtBottom(element);
      setAtBottom(atBottomRef.current);
      return;
    }
    if (atBottomRef.current) element.scrollTop = element.scrollHeight;
  }, [ready, replies, pending]);

  function onScroll() {
    const element = scroller.current;
    if (!element) return;
    atBottomRef.current = isAtBottom(element);
    setAtBottom(atBottomRef.current);
  }

  // Reading: the newest reply, once every page is in and the end is in view in a visible tab.
  const visible = useTabVisible();
  const readThread = useReadThread(api);
  const { mutate } = readThread;
  const newestId = replies[replies.length - 1]?.id ?? null;
  const canRead = atBottom && visible && !thread.hasNextPage && newestId !== null;
  const lastRead = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  useEffect(() => {
    if (!canRead || !atBottomRef.current || newestId === null || lastRead.current.id === newestId) return;
    const send = () => {
      lastRead.current = { id: newestId, at: Date.now() };
      mutate(
        { rootId, messageId: newestId },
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
  }, [canRead, newestId, rootId, mutate]);

  const forward = {
    hasNextPage: thread.hasNextPage,
    isFetchingNextPage: thread.isFetchingNextPage,
    isFetchNextPageError: thread.isFetchNextPageError,
    fetchNextPage: thread.fetchNextPage,
  };
  // The root says how many replies there are, however many pages have been read.
  const replyCount = Math.max(root?.thread?.reply_count ?? 0, replies.length);
  const lastOwnId = thread.messages.findLast((item) => !item.system && item.author?.id === api.meId && item.deleted_at === null)?.id ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 pt-3 pb-2">
        <h2 ref={heading} tabIndex={-1} className="rounded-md text-base font-semibold focus-visible:outline-2 focus-visible:outline-violet">
          Thread
        </h2>
        <div className="flex-1" />
        <Button type="button" variant="ghost" size="icon" onClick={onClose}>
          <X aria-hidden />
          <span className="sr-only">Close thread</span>
        </Button>
      </div>

      {thread.isPending ? (
        <div className="flex flex-1 flex-col gap-3 px-4 py-3">
          <p role="status" className="sr-only">
            Loading the thread…
          </p>
          {[0, 1].map((n) => (
            <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
          ))}
        </div>
      ) : thread.isError && thread.messages.length === 0 ? (
        <div className="px-4 py-3">
          <LoadFailure error={thread.error} fallback="The thread couldn't be loaded." onRetry={() => void thread.refetch()} />
        </div>
      ) : (
        <div ref={scroller} role="region" aria-label="Replies" tabIndex={0} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {root && (
            <MessageItem message={root} joined={false} mode="page" onReply={setReplyTo} onOpenThread={noop} isLastOwn={root.id === lastOwnId} inThread />
          )}
          <p className="my-2 flex items-center gap-2 text-caption text-ink-2">
            <span aria-hidden className="h-px flex-1 bg-line" />
            {replyCount === 0 ? "No replies yet" : replyCount === 1 ? "1 reply" : `${replyCount} replies`}
            <span aria-hidden className="h-px flex-1 bg-line" />
          </p>
          <ol className="flex flex-col">
            {replies.map((reply) => (
              <li key={reply.id} data-message-id={reply.id}>
                <MessageItem message={reply} joined={false} mode="page" onReply={setReplyTo} onOpenThread={noop} isLastOwn={reply.id === lastOwnId} inThread />
              </li>
            ))}
            {pending.map((entry) => (
              <li key={`pending-${entry.clientMessageId}`}>
                <PendingLine pending={entry} timeZone={timeZone} />
              </li>
            ))}
          </ol>
          <ListEnd list={{ ...forward, pageCount: 1 }} more="Show more replies" />
        </div>
      )}

      {conversation.data && (
        <Composer conversation={conversation.data} threadRootId={rootId} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} />
      )}
    </div>
  );
}
