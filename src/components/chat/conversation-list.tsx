"use client";

import { useRef, type KeyboardEvent } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import type { ConversationQuery } from "@/lib/chat/chat-api";
import { useChat } from "@/lib/chat/provider";
import { useConversations } from "@/lib/chat/queries";
import type { ChatConversation } from "@/lib/chat/types";

import { ConversationRow } from "./conversation-row";

/**
 * The conversations of one tab, most recent activity first, a page at a time. Rows are links: Up and Down move focus
 * between them, Enter opens the focused one through `onSelect`. `onNewMessage` shows the "New message" button of the
 * empty All tab; without it there is no button.
 */
export function ConversationList({
  query,
  selectedId,
  onSelect,
  onNewMessage,
}: {
  query: ConversationQuery;
  selectedId: string | null;
  onSelect: (conversation: ChatConversation) => void;
  onNewMessage?: () => void;
}) {
  const { api } = useChat();
  const list = useConversations(api, query);
  const container = useRef<HTMLUListElement>(null);

  if (list.isPending) {
    return (
      <div className="flex flex-col gap-2 p-3">
        <p role="status" className="sr-only">
          Loading conversations…
        </p>
        {[0, 1, 2, 3].map((n) => (
          <div key={n} aria-hidden className="h-14 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
        ))}
      </div>
    );
  }

  if (list.isError && list.items.length === 0) {
    return (
      <div className="p-4">
        <LoadFailure error={list.error} fallback="Your conversations couldn't be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  }

  if (list.items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
        <p className="text-sm text-ink-2">Nothing here yet</p>
        {query.tab === "all" && onNewMessage && (
          <Button type="button" onClick={onNewMessage}>
            New message
          </Button>
        )}
      </div>
    );
  }

  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = Array.from(container.current?.querySelectorAll<HTMLAnchorElement>("a") ?? []);
    const at = links.findIndex((link) => link === document.activeElement);
    if (at === -1) return;
    event.preventDefault();
    links[Math.max(0, Math.min(links.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  const now = new Date();
  return (
    <>
      {/* The arrow keys are a convenience on top of the links; Tab and Enter work without them. */}
      <ul ref={container} onKeyDown={move} aria-busy={list.isPlaceholderData} className="flex flex-col p-1.5">
        {list.items.map((conversation) => (
          <li key={conversation.id}>
            <ConversationRow
              conversation={conversation}
              area={api.area}
              workspaceName={api.workspaceName}
              href={api.pageHref(conversation.id)}
              selected={conversation.id === selectedId}
              now={now}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
      <ListEnd list={list} />
    </>
  );
}
