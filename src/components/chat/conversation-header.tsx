"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useChat } from "@/lib/chat/provider";
import type { ChatConversation } from "@/lib/chat/types";
import { conversationAbout, conversationName } from "@/lib/chat/words";

import { ChatAvatar } from "./chat-avatar";

/**
 * The top of an open conversation: who or what it is, what it is about, and, for a direct message, whether the
 * other person is online (in words). In the panel it also carries the back arrow and "Open in Chat"; `trailing` is
 * where the panel puts its close button.
 */
export function ConversationHeader({
  conversation,
  mode,
  onBack,
  trailing,
}: {
  conversation: ChatConversation;
  mode: "panel" | "page";
  onBack?: () => void;
  trailing?: ReactNode;
}) {
  const { api, presenceOf, closePanel } = useChat();
  const name = conversationName(conversation, api.area, api.workspaceName);
  const about = conversationAbout(conversation, api.area);
  const other = conversation.kind === "direct" ? conversation.other_person : null;
  const online = other ? presenceOf(other).online : false;

  return (
    <header className="flex items-center gap-2 px-3 py-2">
      {onBack && (
        <Button type="button" variant="ghost" size="icon" onClick={onBack}>
          <ArrowLeft aria-hidden />
          <span className="sr-only">Back to conversations</span>
        </Button>
      )}
      <ChatAvatar name={name} round={conversation.kind === "direct"} tone={conversation.kind === "order_team" ? "dark" : "lilac"} />
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="text-sm font-semibold break-words text-ink">{name}</h2>
        {about && <p className="truncate text-caption text-ink-2">{about}</p>}
        {other && (
          <p className="inline-flex items-center gap-1.5 text-caption text-ink-2">
            <span aria-hidden className={online ? "size-2 rounded-full bg-ship" : "size-2 rounded-full bg-line"} />
            {online ? `${other.name} online` : `${other.name} offline`}
          </p>
        )}
      </div>
      {mode === "panel" && (
        <Link
          href={api.pageHref(conversation.id)}
          onClick={closePanel}
          className="shrink-0 rounded-md px-1 text-sm font-medium text-violet-ink underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-violet"
        >
          Open in Chat
        </Link>
      )}
      {trailing}
    </header>
  );
}
