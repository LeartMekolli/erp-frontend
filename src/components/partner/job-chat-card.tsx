"use client";

import { MessageSquare } from "lucide-react";

import { previewOf } from "@/components/chat/conversation-row";
import { useChat, useOptionalChat } from "@/lib/chat/provider";
import { useJobConversation } from "@/lib/chat-api/partner";
import { cn } from "@/lib/utils";

import { useWorkshop } from "./use-workshop";

/**
 * "Message <workspace>" on an accepted job's page: the unread count and the last message of the job's conversation,
 * and a click opens it in the chat panel. An offered job has no conversation yet (erp-api answers 404,
 * `partner-chat.controller.ts:519`), so the card shows nothing then, and nothing while it loads or if it fails: the
 * job's comments below still work. After a hand-over the room stays, read-only with its history; the panel's composer
 * says so, from the server's `read_only`.
 */
export function JobChatCard({ groupId }: { groupId: string }) {
  // Outside the partner shell's chat (a page rendered on its own) there is nothing to open the conversation in.
  const chat = useOptionalChat();
  if (!chat) return null;
  return <Card groupId={groupId} />;
}

function Card({ groupId }: { groupId: string }) {
  const { partnerId } = useWorkshop();
  const { api, openPanel } = useChat();
  const query = useJobConversation(partnerId, groupId);
  const conversation = query.data;
  if (!conversation) return null;

  const unread = conversation.unread_count;
  const title = `Message ${api.workspaceName}`;
  const preview = previewOf(conversation);

  return (
    <div className="flex flex-col rounded-[20px] bg-card px-5 py-4">
      <button
        type="button"
        onClick={() => openPanel({ conversationId: conversation.id })}
        className="flex min-h-11 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-violet"
      >
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-lilac text-violet-ink">
          <MessageSquare className="size-4" />
        </span>
        {/* The name is the button's own content, in the order shown (WCAG 2.5.3); the count is said after the title. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("truncate text-sm", unread > 0 ? "font-semibold" : "font-medium")}>
            {title}
            {unread > 0 && <span className="sr-only">, {unread} unread</span>}
          </span>
          <span className="truncate text-caption text-ink-2">{preview}</span>
        </span>
        {unread > 0 && (
          <span aria-hidden className="shrink-0 rounded-md bg-lilac px-1.5 text-caption font-medium text-violet-ink tabular-nums">
            {unread}
          </span>
        )}
      </button>
    </div>
  );
}
