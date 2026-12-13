import { waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useStaffChatApi } from "../chat-api/staff";
import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { renderHookAs } from "../../../test/render";

import { chatKeys } from "./keys";
import { useConversation, useConversations, useUnreadTotals } from "./queries";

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

  it("keys every query under the chat area", () => {
    const keys = chatKeys("partner:northcast");

    expect(keys.all).toEqual(["chat", "partner:northcast"]);
    for (const key of [keys.totals, keys.lists, keys.list({ tab: "all" }), keys.history("c"), keys.anchored("c", "m"), keys.saved, keys.threads(true)]) {
      expect(key.slice(0, 2)).toEqual(["chat", "partner:northcast"]);
    }
    expect(keys.anchored("c", "m").slice(0, 4)).toEqual(keys.history("c"));
  });
});
