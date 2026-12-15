import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import { ChatProvider, useChat } from "@/lib/chat/provider";

import { OrderConversationsPanel } from "./order-conversations-panel";

const ORDER_ID = uuid("22222222", 1048);

/** What the panel was asked to open, written out so a test can read it. */
function PanelProbe() {
  const { panel } = useChat();
  return <p data-testid="panel">{panel.open ? (panel.target?.conversationId ?? "open") : "closed"}</p>;
}

function show() {
  function Staff() {
    const api = useStaffChatApi();
    return (
      <ChatProvider api={api}>
        <OrderConversationsPanel orderId={ORDER_ID} />
        <PanelProbe />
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

describe("OrderConversationsPanel", () => {
  it("lists Team, the customer and the partner in order", async () => {
    show();

    const section = await screen.findByRole("region", { name: "Conversations" });
    // Each row's name is its own content, which starts with the conversation's name.
    const rows = await within(section).findAllByRole("button", { name: /^(Team|Luna Jewels|Northcast Foundry)/ });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveAccessibleName(/^Team/);
    expect(rows[1]).toHaveAccessibleName(/^Luna Jewels/);
    expect(rows[2]).toHaveAccessibleName(/^Northcast Foundry/);
  });

  it("shows unread only for followed ones", async () => {
    show();

    const section = await screen.findByRole("region", { name: "Conversations" });
    // Dana follows Team and Northcast, not the customer's; Northcast holds two messages she hasn't read.
    expect(await within(section).findByRole("button", { name: /^Northcast Foundry, 2 unread/ })).toBeInTheDocument();
    expect(within(section).getAllByRole("button", { name: /unread/ })).toHaveLength(1);
    // The follow switch says where each stands, in words: its visible word first, then whose it is.
    expect(within(section).getByRole("button", { name: "Follow Luna Jewels" })).toHaveAttribute("aria-pressed", "false");
    expect(within(section).getByRole("button", { name: "Following Team" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows Following once Follow is pressed, through the conversation's update", async () => {
    const user = userEvent.setup();
    show();

    const section = await screen.findByRole("region", { name: "Conversations" });
    await user.click(await within(section).findByRole("button", { name: "Follow Luna Jewels" }));

    // The card has no refetch of its own: `conversation.updated` reads it again.
    expect(await within(section).findByRole("button", { name: "Following Luna Jewels" })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the panel on a conversation", async () => {
    const user = userEvent.setup();
    show();

    // WithMe shows its children once the signed-in person has loaded.
    expect(await screen.findByTestId("panel")).toHaveTextContent("closed");
    await user.click(await screen.findByRole("button", { name: /^Northcast Foundry/ }));

    expect(screen.getByTestId("panel")).toHaveTextContent(CHAT_CONVERSATION_IDS.northcast);
  });
});
