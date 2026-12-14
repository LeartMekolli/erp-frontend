import { act, waitFor } from "@testing-library/react";
import { useMemo } from "react";
import { describe, expect, it } from "vitest";

import { useStaffChatApi } from "../chat-api/staff";
import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { renderHookAs } from "../../../test/render";

import { applyChatEvent } from "./apply-event";
import type { ChatApi } from "./chat-api";
import { chatKeys } from "./keys";
import { useAnchoredHistory, useConversation, useConversations, useUnreadTotals } from "./queries";
import type { ChatHistoryPage, ChatMessage } from "./types";

describe("chat queries", () => {
  it("useUnreadTotals returns the server's totals", async () => {
    const { result, client } = renderHookAs(STAFF, () => useUnreadTotals(useStaffChatApi()));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data).toEqual(fakeState().chat.totals({ userId: STAFF.id, kind: "staff", permissions: STAFF.permissions }));
    expect(client.getQueryData(chatKeys("staff").totals)).toEqual(result.current.data);
  });

  it("useConversations lists a tab's conversations", async () => {
    const { result } = renderHookAs(STAFF, () => useConversations(useStaffChatApi(), { tab: "people" }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.items.length).toBeGreaterThan(0);
    expect(result.current.items.every((conversation) => conversation.kind === "direct")).toBe(true);
  });

  it("useConversation reads one conversation", async () => {
    const { result } = renderHookAs(STAFF, () => useConversation(useStaffChatApi(), CHAT_CONVERSATION_IDS.team));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.id).toBe(CHAT_CONVERSATION_IDS.team);
  });

  it("rebuilds an anchored window with a page in front on a refetch, every message once and in order", async () => {
    const at = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const all = Array.from({ length: 40 }, (_, i) => ({ id: at(i + 1) }) as ChatMessage);
    const history = async (_id: string, query: { around?: string; before?: string; after?: string }): Promise<ChatHistoryPage> => {
      const base = { first_unread_message_id: null };
      if (query.around) return { ...base, data: all.slice(4, 36), next_cursor: null };
      if (query.before) return { ...base, data: all.filter((m) => m.id < query.before!).toReversed().slice(0, 30), next_cursor: null };
      const newer = all.filter((m) => m.id > query.after!);
      return { ...base, data: newer.slice(0, 30), next_cursor: newer.length > 30 ? "more" : null };
    };
    const { result } = renderHookAs(STAFF, () => {
      const staff = useStaffChatApi();
      const api = useMemo<ChatApi>(() => ({ ...staff, history }), [staff]);
      return useAnchoredHistory(api, CHAT_CONVERSATION_IDS.team, at(20));
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await act(() => result.current.fetchPreviousPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.messages.map((m) => m.id)).toEqual(all.slice(0, 36).map((m) => m.id));

    await act(() => result.current.refetch());

    // The pages are asked again from the oldest forward: the page in front (1 to 4), then `after` it one page of 30
    // (5 to 34). Each message is there once, oldest first, with no gap. TanStack hands the refetched data to React on
    // a `setTimeout(0)` (its `notifyManager`), after `refetch()` resolves, so the new window is awaited.
    await waitFor(() => expect(result.current.messages.map((m) => m.id)).toEqual(all.slice(0, 34).map((m) => m.id)));
  });

  it("a refetched window that no longer ends at the latest message says so, and takes no live message", async () => {
    const at = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const make = (n: number) => ({ id: at(n), conversation_id: CHAT_CONVERSATION_IDS.team, thread_root_id: null, client_message_id: null, reactions: [] }) as unknown as ChatMessage;
    // 30 messages; the window opens at message 20, ten from the end, so its `around` page reaches the latest.
    const all = Array.from({ length: 30 }, (_, i) => make(i + 1));
    const history = async (_id: string, query: { around?: string; before?: string; after?: string }): Promise<ChatHistoryPage> => {
      const base = { first_unread_message_id: null };
      if (query.around) {
        const index = all.findIndex((m) => m.id === query.around);
        return { ...base, data: all.slice(Math.max(0, index - 15), index + 16), next_cursor: null };
      }
      const newer = all.filter((m) => m.id > query.after!);
      return { ...base, data: newer.slice(0, 30), next_cursor: newer.length > 30 ? "more" : null };
    };
    const { result, client } = renderHookAs(STAFF, () => {
      const staff = useStaffChatApi();
      const api = useMemo<ChatApi>(() => ({ ...staff, history }), [staff]);
      return useAnchoredHistory(api, CHAT_CONVERSATION_IDS.team, at(20));
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.reachedLatest).toBe(true);

    // While the tab was away, 20 more were written; the resume refetches the window.
    all.push(...Array.from({ length: 20 }, (_, i) => make(31 + i)));
    await act(() => result.current.refetch());

    // The opening page now holds 15 newer messages, not all 30: the window ends short of the latest. The refetched
    // data reaches React a `setTimeout(0)` after `refetch()` resolves (TanStack's `notifyManager`), so it is awaited.
    await waitFor(() => expect(result.current.messages.at(-1)?.id).toBe(at(35)));
    expect(result.current.reachedLatest).toBe(false);
    expect(result.current.hasNextPage).toBe(true);

    // So a live message isn't glued on after the gap (36 to 50 are missing). The cache is read directly: it is what
    // `applyChatEvent` writes, and it holds the answer at once, with no render to wait for.
    applyChatEvent(client, "staff", STAFF.id, { type: "message.created", conversation_id: CHAT_CONVERSATION_IDS.team, data: { message: make(51) } });
    const cached = client.getQueryData<{ pages: ChatHistoryPage[] }>(chatKeys("staff").anchored(CHAT_CONVERSATION_IDS.team, at(20)));
    const cachedIds = cached?.pages.flatMap((page) => page.data.map((m) => m.id)) ?? [];
    expect(cachedIds.at(-1)).toBe(at(35));
    expect(cachedIds).not.toContain(at(51));
  });

  it("keys every query under the chat area", () => {
    const keys = chatKeys("partner:northcast");

    expect(keys.all).toEqual(["chat", "partner:northcast"]);
    for (const key of [keys.totals, keys.lists, keys.list({ tab: "all" }), keys.history("c"), keys.anchored("c", "m"), keys.saved, keys.threads(true)]) {
      expect(key.slice(0, 2)).toEqual(["chat", "partner:northcast"]);
    }
    expect(keys.anchored("c", "m").slice(0, 4)).toEqual(keys.history("c"));
  });
});
