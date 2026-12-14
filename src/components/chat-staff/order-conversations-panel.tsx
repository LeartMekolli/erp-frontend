"use client";

import { ChatAvatar } from "@/components/chat/chat-avatar";
import { previewOf } from "@/components/chat/conversation-row";
import { LoadFailure } from "@/components/data/load-failure";
import { Panel } from "@/components/order-detail/payment-panel";
import { useCan } from "@/lib/auth/permissions";
import { useChat, useOptionalChat } from "@/lib/chat/provider";
import { useFollow } from "@/lib/chat/queries";
import type { ChatConversation } from "@/lib/chat/types";
import { conversationName } from "@/lib/chat/words";
import { useOrderConversations } from "@/lib/chat-api/staff";
import { cn } from "@/lib/utils";

/**
 * The order page's Conversations: the team's, the customer's and one for each partner that holds a line, each with
 * what was said last. Choosing one opens it in the chat panel. A partner's conversation is there once that partner has
 * accepted a job; erp-api decides (`conversations.service.ts`), so this lists whatever it answers. Someone who can't
 * read orders gets nothing, not an empty card (the route needs `order.read`).
 */
export function OrderConversationsPanel({ orderId }: { orderId: string }) {
  const mayRead = useCan("order.read");
  // Outside the staff shell's chat (a page rendered on its own) there is nothing to open a conversation in.
  const chat = useOptionalChat();
  if (!mayRead || !chat) return null;
  return <Conversations orderId={orderId} />;
}

function Conversations({ orderId }: { orderId: string }) {
  const query = useOrderConversations(orderId);
  // A failed load says so; while it loads, and when erp-api answers with none, there is nothing to show.
  if (query.isPending || (query.data && query.data.length === 0)) return null;
  if (!query.data) {
    return (
      <Panel title="Conversations">
        <LoadFailure error={query.error} fallback="The conversations couldn't be loaded." onRetry={() => void query.refetch()} />
      </Panel>
    );
  }
  return (
    <Panel title="Conversations">
      <ul className="flex flex-col">
        {query.data.map((conversation) => (
          <Row key={conversation.id} conversation={conversation} />
        ))}
      </ul>
    </Panel>
  );
}

function Row({ conversation }: { conversation: ChatConversation }) {
  const { api, openPanel } = useChat();
  const follow = useFollow(api);
  const name = conversationName(conversation, "staff", api.workspaceName);
  const following = conversation.following === true;
  // erp-api counts unread for every conversation (`read-state.counts.ts:37-58`). Showing it only on the ones the person
  // follows is AMI's choice: an order's other rooms are there to look into, not to keep up with.
  const unread = following ? conversation.unread_count : 0;

  // The answer goes through `applyChatEvent`'s `conversation.updated`, which also reads this card's list again.
  const toggle = () => follow.mutate({ id: conversation.id, on: !following });

  return (
    <li className="flex items-center gap-2 border-t border-line first:border-t-0">
      <button
        type="button"
        onClick={() => openPanel({ conversationId: conversation.id })}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet"
      >
        <ChatAvatar name={name} round={false} tone={conversation.kind === "order_team" ? "dark" : conversation.kind === "order_customer" ? "soft" : "lilac"} />
        {/* The name is the button's own content, in the order shown (WCAG 2.5.3); the count is said after the name. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("truncate text-sm", unread > 0 ? "font-semibold" : "font-medium")}>
            {name}
            {unread > 0 && <span className="sr-only">, {unread} unread</span>}
          </span>
          <span className="truncate text-caption text-ink-2">{previewOf(conversation)}</span>
        </span>
        {unread > 0 && (
          <span aria-hidden className="shrink-0 rounded-md bg-lilac px-1.5 text-caption font-medium text-violet-ink tabular-nums">
            {unread}
          </span>
        )}
      </button>
      {api.can.follow && (
        <button
          type="button"
          onClick={toggle}
          disabled={follow.isPending}
          aria-pressed={following}
          className="min-h-11 shrink-0 rounded-lg px-2 text-caption font-medium text-ink-2 hover:bg-ground hover:text-ink focus-visible:outline-2 focus-visible:outline-violet disabled:opacity-50"
        >
          {/* The visible word first, then whose it is, for a screen reader (WCAG 2.5.3). */}
          {following ? "Following" : "Follow"}
          {/* The space is outside the span: a name computed from content drops a space at the edge of an inner span. */}{" "}
          <span className="sr-only">{name}</span>
        </button>
      )}
    </li>
  );
}
