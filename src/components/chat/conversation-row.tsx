"use client";

import { AtSign, BellOff, Lock } from "lucide-react";
import Link from "next/link";
import type { MouseEvent } from "react";

import type { ChatArea, ChatConversation } from "@/lib/chat/types";
import { conversationAbout, conversationName } from "@/lib/chat/words";
import { timeAgo } from "@/lib/format/relative";
import { cn } from "@/lib/utils";

import { ChatAvatar } from "./chat-avatar";

/** What the last message says in a row: a deleted one, a file with no words, or its preview. */
export function previewOf(conversation: ChatConversation): string {
  const last = conversation.last_message;
  if (!last) return "No messages yet";
  if (last.deleted) return "Message deleted";
  if (last.preview.trim() === "" && last.has_attachments) return "Sent a file";
  return last.preview;
}

/** Muted until a time that hasn't come yet. */
function isMuted(conversation: ChatConversation, now: Date): boolean {
  return conversation.muted_until !== null && new Date(conversation.muted_until).getTime() > now.getTime();
}

/**
 * One conversation of the list, a real link to its page. A plain click calls `onSelect` instead of leaving (the panel
 * opens it in place); a click with a modifier key, or a middle click, keeps the link's own behaviour. The accessible
 * name is the row's own content, in the order it is shown (WCAG 2.5.3, Label in Name): the name, the unread count said
 * in words after it, the time, what it is about, the last message and the marks. A bare count badge is hidden.
 */
export function ConversationRow({
  conversation,
  area,
  workspaceName,
  href,
  selected,
  now,
  onSelect,
}: {
  conversation: ChatConversation;
  area: ChatArea;
  workspaceName: string;
  href: string;
  selected: boolean;
  now: Date;
  onSelect: (conversation: ChatConversation) => void;
}) {
  const name = conversationName(conversation, area, workspaceName);
  const about = conversationAbout(conversation, area);
  const unread = conversation.unread_count;
  const mentioned = conversation.mention_count > 0;
  const muted = isMuted(conversation, now);
  const time = conversation.last_message?.created_at ?? conversation.last_activity_at;

  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onSelect(conversation);
  };

  return (
    <Link
      href={href}
      aria-current={selected ? "page" : undefined}
      onClick={open}
      className="flex min-h-14 items-center gap-3 rounded-xl px-3 py-2 hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet aria-[current=page]:bg-ground"
    >
      <ChatAvatar
        name={name}
        round={conversation.kind === "direct"}
        tone={conversation.kind === "order_team" ? "dark" : conversation.kind === "order_customer" ? "soft" : "lilac"}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <span className={cn("truncate text-sm", unread > 0 ? "font-semibold" : "font-medium")}>{name}</span>
          {unread > 0 && <span className="sr-only">, {unread} unread</span>}
          <span className="ml-auto shrink-0 text-caption text-ink-2">{timeAgo(time, now)}</span>
        </span>
        {about && <span className="truncate text-caption text-ink-2">{about}</span>}
        <span className="truncate text-caption text-ink-2">{previewOf(conversation)}</span>
        {(conversation.read_only || conversation.following === false) && (
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-ink-2">
            {conversation.read_only && (
              <span className="inline-flex items-center gap-1">
                <Lock aria-hidden className="size-3" />
                Read only
              </span>
            )}
            {conversation.following === false && <span>Not followed</span>}
          </span>
        )}
      </span>
      {/* The marks are pictures, so each says what it means to a screen reader; the count is already said after the name. */}
      <span className="flex shrink-0 items-center gap-1.5">
        {muted && (
          <>
            <BellOff aria-hidden className="size-3.5 text-ink-2" />
            <span className="sr-only">muted</span>
          </>
        )}
        {mentioned && (
          <>
            <AtSign aria-hidden className="size-3.5 text-violet-ink" />
            <span className="sr-only">you were mentioned</span>
          </>
        )}
        {unread > 0 && (
          <span aria-hidden className="rounded-md bg-lilac px-1.5 text-caption font-medium text-violet-ink tabular-nums">{unread}</span>
        )}
      </span>
    </Link>
  );
}
