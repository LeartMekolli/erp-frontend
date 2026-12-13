import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";
import { staffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";

import { ChatButton } from "./chat-button";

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
});
