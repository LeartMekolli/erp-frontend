import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";
import { staffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider, useChat } from "@/lib/chat/provider";

import { ChatButton, ChatEntry } from "./chat-button";

const push = vi.fn();
// The Chat page itself: the button there only marks it, unless a panel is still open over it.
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ push, replace: vi.fn() }),
}));

/** Opens the panel and says whether it is open. */
function PanelState() {
  const { panel, openPanel } = useChat();
  return (
    <>
      <button type="button" onClick={() => openPanel()}>
        Open the panel
      </button>
      <p>{panel.open ? "Panel open" : "Panel closed"}</p>
    </>
  );
}

/** An api that answers a fixed number of unread messages. With no `/me` it has no one to connect for: no socket. */
function apiWith(messages: number): ChatApi {
  return {
    ...staffChatApi(undefined),
    totals: async () => ({ conversations: 0, messages, mentions: 0, threads: 0, unanswered: 0, waiting: 0 }),
  };
}

function renderButton(messages: number, current = false) {
  renderAs(
    STAFF,
    <ChatProvider api={apiWith(messages)}>
      <ChatButton onActivate={vi.fn()} current={current} />
    </ChatProvider>,
  );
}

describe("ChatButton", () => {
  it('names itself "Chat, 5 unread"', async () => {
    renderButton(5);
    expect(await screen.findByRole("button", { name: "Chat, 5 unread" })).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
  });

  it("shows 9+ above nine", async () => {
    renderButton(12);
    expect(await screen.findByRole("button", { name: "Chat, 12 unread" })).toBeInTheDocument();
    expect(screen.getByText("9+")).toBeInTheDocument();
  });

  it("shows no count at zero", async () => {
    renderButton(0);
    const button = await screen.findByRole("button", { name: "Chat" });
    expect(button).toHaveTextContent(/^Chat$/);
  });

  it("marks the Chat page as current", async () => {
    renderButton(0, true);
    expect(await screen.findByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  });

  it("closes a panel still open on the Chat page", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <ChatProvider api={apiWith(0)}>
        <PanelState />
        <ChatEntry />
      </ChatProvider>,
    );
    const button = await screen.findByRole("button", { name: "Chat" });
    // On the Chat page with nothing open, the button only marks the page.
    expect(button).not.toHaveAttribute("aria-expanded");

    await user.click(screen.getByRole("button", { name: "Open the panel" }));
    expect(button).toHaveAttribute("aria-expanded", "true");

    await user.click(button);

    expect(screen.getByText("Panel closed")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(button).not.toHaveAttribute("aria-expanded");
  });
});
