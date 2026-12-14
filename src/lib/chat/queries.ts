"use client";

import { useQuery } from "@tanstack/react-query";

import { useCursorList } from "@/lib/query/use-cursor-list";

import type { ChatApi, ConversationQuery } from "./chat-api";
import { chatKeys } from "./keys";
import type { ChatConversation, ChatUnreadTotals } from "./types";

/**
 * The unread numbers of the badge, the tiles and the list tabs, as the server counts them. AMI never counts unread
 * itself: the socket's `unread.changed` replaces this entry and nothing else writes it.
 */
export function useUnreadTotals(api: ChatApi, enabled = true) {
  return useQuery({
    queryKey: chatKeys(api.scope).totals,
    queryFn: (): Promise<ChatUnreadTotals> => api.totals(),
    enabled,
  });
}

/**
 * The conversations of one tab, most recent activity first, a page at a time. Changing the tab or the search keeps the
 * last list on screen until the new one's first page comes (`isPlaceholderData`).
 */
export function useConversations(api: ChatApi, query: ConversationQuery, enabled = true) {
  return useCursorList<ChatConversation>({
    queryKey: chatKeys(api.scope).list(query),
    fetchPage: (cursor) => api.conversations(query, cursor),
    enabled,
    keepPrevious: true,
  });
}

/** One conversation, as the header, the read-only bar and the settings read it. */
export function useConversation(api: ChatApi, id: string, enabled = true) {
  return useQuery({
    queryKey: chatKeys(api.scope).conversation(id),
    queryFn: (): Promise<ChatConversation> => api.conversation(id),
    enabled,
  });
}
