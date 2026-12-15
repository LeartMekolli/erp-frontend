"use client";

import { BookmarkIcon, MessageSquareReplyIcon, MessagesSquareIcon, MoreHorizontalIcon, QuoteIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/api/error-message";
import { useChat } from "@/lib/chat/provider";
import { useMarkUnread, usePin, useSave } from "@/lib/chat/queries";
import type { ChatConversation, ChatMessage } from "@/lib/chat/types";

import { EmojiPicker } from "./emoji-picker";

/**
 * What can be done with one message: react, quote it, reply in its thread, save it, and under More edit, delete, pin,
 * copy its link and mark the conversation unread from it. It shows on hover and on keyboard focus (the message is a
 * tab stop and the toolbar follows it), and a long press on a touch screen holds it open. A failed action says why in
 * the message, in the server's words (`onError`).
 */
export function MessageActions({
  message,
  conversation,
  mode,
  shown,
  onReact,
  onQuote,
  onThread,
  onEdit,
  onDelete,
  onError,
  onNote,
}: {
  message: ChatMessage;
  conversation: ChatConversation | undefined;
  mode: "panel" | "page";
  shown: boolean;
  onReact: (emoji: string) => void;
  onQuote: () => void;
  /** Opens the message's thread; left out inside an open thread, where the pane's own box already replies in it. */
  onThread?: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onError: (text: string) => void;
  onNote: (text: string) => void;
}) {
  const { api } = useChat();
  const save = useSave(api);
  const pin = usePin(api);
  const markUnread = useMarkUnread(api);

  const mine = message.author?.id === api.meId;
  // Another person's message goes only with `chat.moderate`, and never in a direct conversation (`messages.controller.ts:157`).
  const canDelete = mine || (api.can.moderate && conversation !== undefined && conversation.kind !== "direct");
  // Pinning belongs to the full page; the panel is for reading and answering.
  const canPin = mode === "page";

  const fail = (failure: unknown) => onError(errorMessage(failure));

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${api.pageHref(message.conversation_id)}`);
      onNote("Link copied");
    } catch {
      onError("The link couldn't be copied.");
    }
  }

  return (
    <div
      role="toolbar"
      aria-label="Message actions"
      data-shown={shown}
      className="absolute -top-3 right-2 flex items-center rounded-lg border border-line bg-card opacity-0 shadow-sm group-focus-within:opacity-100 group-hover:opacity-100 data-[shown=true]:opacity-100 motion-reduce:transition-none"
    >
      <EmojiPicker onPick={onReact} />
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Quote reply" onClick={onQuote}>
        <QuoteIcon aria-hidden />
      </Button>
      {onThread && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Reply in thread" onClick={onThread}>
          <MessageSquareReplyIcon aria-hidden />
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={message.saved ? "Unsave" : "Save"}
        aria-pressed={message.saved}
        onClick={() => save.mutate({ message, on: !message.saved }, { onError: fail })}
      >
        <BookmarkIcon aria-hidden className={message.saved ? "fill-current" : undefined} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="More">
            <MoreHorizontalIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {mine && <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>}
          {canPin && (
            <DropdownMenuItem onSelect={() => pin.mutate({ message, on: !message.pinned }, { onError: fail })}>
              {message.pinned ? "Unpin" : "Pin"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void copyLink()}>Copy link</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => markUnread.mutate({ message }, { onError: fail })}>
            <MessagesSquareIcon aria-hidden />
            Mark unread from here
          </DropdownMenuItem>
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
