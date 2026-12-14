"use client";

import { useParams, useRouter } from "next/navigation";

import { useChat } from "@/lib/chat/provider";
import { useUnreadTotals } from "@/lib/chat/queries";

import { ConversationList } from "./conversation-list";

/** Every conversation, most recent activity first; the tabs come with the list (Task 11). */
const ALL = { tab: "all" } as const;

/** "5 unread in 3 conversations", or "Nothing unread". The numbers are the server's (`GET .../unread`). */
function summary(messages: number, conversations: number): string {
  if (messages === 0) return "Nothing unread";
  return `${messages} unread in ${conversations} ${conversations === 1 ? "conversation" : "conversations"}`;
}

/**
 * `/chat` and `/partner-portal/:partnerId/chat`: the title row and, for now, a plain list of the conversations with
 * their unread counts. The list's tabs, the open conversation and the tiles come in Part 2; the address of a
 * conversation (`.../chat/:conversationId`) already shows this page with that row marked.
 */
export function ChatPage() {
  const { api } = useChat();
  const { conversationId } = useParams<{ conversationId?: string }>();
  const { data: totals } = useUnreadTotals(api);
  const router = useRouter();

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1">
        <h1 className="text-title font-semibold">Chat</h1>
        {totals && (
          <p role="status" className="text-sm text-ink-2">
            {summary(totals.messages, totals.conversations)}
          </p>
        )}
      </div>

      <section aria-label="Conversations" className="rounded-2xl bg-card">
        <ConversationList query={ALL} selectedId={conversationId ?? null} onSelect={(c) => router.push(api.pageHref(c.id))} />
      </section>
    </>
  );
}

