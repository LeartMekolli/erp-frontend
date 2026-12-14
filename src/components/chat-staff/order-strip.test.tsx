import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { STAFF, WORKFLOW_EDITOR } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import { useConversation } from "@/lib/chat/queries";

import { OrderStrip } from "./order-strip";

function Strip({ id }: { id: string }) {
  const { api } = useChat();
  const conversation = useConversation(api, id);
  return conversation.data ? <OrderStrip conversation={conversation.data} /> : null;
}

function show(id: string) {
  function Staff() {
    const api = useStaffChatApi();
    return (
      <ChatProvider api={api}>
        <Strip id={id} />
      </ChatProvider>
    );
  }
  return renderAs(
    STAFF,
    <WithMe>
      <Staff />
    </WithMe>,
  );
}

describe("OrderStrip", () => {
  it("shows the order's status in words and Open order", async () => {
    show(CHAT_CONVERSATION_IDS.team);

    expect(await screen.findByText("#1048")).toBeInTheDocument();
    // The status is a word next to the dot, never the dot alone.
    expect(screen.getByText(/In production/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open order" })).toHaveAttribute("href", `/orders/${uuid("22222222", 1048)}`);
  });

  it("shows nothing to someone who can't read orders", async () => {
    // erp-api doesn't show such a person order conversations at all (`chat-access.ts:72`); the strip holds even so.
    const answer = fakeState().chat.get({ userId: STAFF.id, kind: "staff", permissions: STAFF.permissions }, CHAT_CONVERSATION_IDS.team);
    if (!answer.ok) throw new Error("the Team room should be there");
    const team = answer.body;
    function NoOrders() {
      const api = useStaffChatApi();
      return (
        <ChatProvider api={api}>
          <p>Ready</p>
          <OrderStrip conversation={team} />
        </ChatProvider>
      );
    }
    renderAs(
      WORKFLOW_EDITOR,
      <WithMe>
        <NoOrders />
      </WithMe>,
    );

    // Once /me is in, the permissions are known.
    expect(await screen.findByText("Ready")).toBeInTheDocument();
    expect(screen.queryByText("#1048")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open order" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading the order" })).not.toBeInTheDocument();
  });

  it("names the partner and what it holds in the partner's room", async () => {
    show(CHAT_CONVERSATION_IDS.northcast);

    expect(await screen.findByText(/Northcast Foundry · Accepted/)).toBeInTheDocument();
  });
});
