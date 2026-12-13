"use client";

import { useQuery } from "@tanstack/react-query";

import { chatKeys } from "@/lib/chat/keys";
import { useOptionalChat } from "@/lib/chat/provider";
import type { ChatUnreadTotals } from "@/lib/chat/types";

/**
 * The unread messages the server counts for this person (`totals.messages`, kept live by `unread.changed`), for a
 * sidebar link. Zero outside a `ChatProvider`, where nothing is asked. It shares the badge's query, so it costs no
 * second call.
 */
export function useUnreadMessages(): number {
  const chat = useOptionalChat();
  const { data } = useQuery({
    queryKey: chatKeys(chat?.api.scope ?? "staff").totals,
    queryFn: (): Promise<ChatUnreadTotals> => chat!.api.totals(),
    enabled: chat !== null,
  });
  return chat ? (data?.messages ?? 0) : 0;
}
