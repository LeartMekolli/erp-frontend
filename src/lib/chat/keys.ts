import type { ConversationQuery, SearchQuery } from "./chat-api";
import type { ChatScope } from "./types";

/**
 * The query keys of one scope's chat (staff, or one workshop). Every key starts `["chat", scope]`, so `["chat"]`
 * reaches all chat caches (sign-out), invalidating `all` reaches one scope, and a key is a prefix of the ones under
 * it: `history(id)` also reaches `anchored(id, ...)`. The scope is one part, so a key's kind is always at index 2.
 */
export function chatKeys(scope: ChatScope) {
  const root = ["chat", scope] as const;
  return {
    all: root,
    totals: [...root, "totals"] as const,
    lists: [...root, "list"] as const,
    list: (query: ConversationQuery) => [...root, "list", query] as const,
    conversation: (id: string) => [...root, "conversation", id] as const,
    history: (id: string) => [...root, "history", id] as const,
    anchored: (id: string, messageId: string) => [...root, "history", id, "around", messageId] as const,
    thread: (rootId: string) => [...root, "thread", rootId] as const,
    pins: (id: string) => [...root, "pins", id] as const,
    saved: [...root, "saved"] as const,
    search: (query: SearchQuery) => [...root, "search", query] as const,
    people: (q: string | undefined) => [...root, "people", q ?? ""] as const,
    /** Staff: the composer's `#` menu. */
    orderSearch: (q: string) => [...root, "order-search", q] as const,
    seenBy: (messageId: string) => [...root, "seen-by", messageId] as const,
    threads: (unread: boolean) => [...root, "threads", unread] as const,
    mentions: (unread: boolean) => [...root, "mentions", unread] as const,
    /** Staff: every conversation of one order. */
    orderConversations: (orderId: string) => [...root, "order", orderId] as const,
    /** A partner: the conversation of one of its jobs. */
    jobConversation: (groupId: string) => [...root, "job", groupId] as const,
  };
}
