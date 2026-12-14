import { screen, within } from "@testing-library/react";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";

import { ChatPage } from "./chat-page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

/** The staff area's chat, with the unread totals replaced when `totals` is given. */
function Staff({ totals, children }: { totals?: { messages: number; conversations: number }; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(
    () =>
      totals
        ? { ...staff, totals: async () => ({ mentions: 0, threads: 0, unanswered: 0, waiting: 0, ...totals }) }
        : staff,
    [staff, totals],
  );
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function Partner({ children }: { children: ReactNode }) {
  return <ChatProvider api={usePartnerChatApi(NORTHCAST_ID)}>{children}</ChatProvider>;
}

describe("ChatPage", () => {
  it("lists the staff member's conversations with their unread counts", async () => {
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    const list = await screen.findByRole("region", { name: "Conversations" });
    // The seeded Northcast room has two messages staff haven't read.
    const northcast = await within(list).findByRole("link", { name: /Northcast Foundry/ });
    expect(northcast).toHaveAccessibleName(/2 unread/);
    expect(northcast).toHaveAttribute("href", expect.stringMatching(/^\/chat\/[0-9a-f-]+$/));
    // A row's name now carries what it is about ("Team, #1042 · Luna Jewels"), so these match its start.
    expect(within(list).getByRole("link", { name: /^Team/ })).toBeInTheDocument();
    // erp-api lists only the order conversations a staff member follows (conversations.controller.ts:47); only Ana follows
    // this one, so no row is named after the customer (the Team row only mentions it in its about line).
    expect(within(list).queryByRole("link", { name: /^Luna Jewels/ })).not.toBeInTheDocument();
    expect(within(list).getByRole("link", { name: /Ana Ruiz/ })).toBeInTheDocument();
    expect(within(list).getByRole("link", { name: /Casting floor/ })).toBeInTheDocument();
  });

  it('says "5 unread in 3 conversations"', async () => {
    renderAs(
      STAFF,
      <Staff totals={{ messages: 5, conversations: 3 }}>
        <ChatPage />
      </Staff>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Chat" })).toBeInTheDocument();
    expect(await screen.findByText("5 unread in 3 conversations")).toBeInTheDocument();
  });

  it("says so when nothing is unread", async () => {
    renderAs(
      STAFF,
      <Staff totals={{ messages: 0, conversations: 0 }}>
        <ChatPage />
      </Staff>,
    );

    expect(await screen.findByText("Nothing unread")).toBeInTheDocument();
  });

  it("partner page lists the job room titled by its job, with no order number", async () => {
    renderAs(
      PARTNER,
      <Partner>
        <ChatPage />
      </Partner>,
    );

    const list = await screen.findByRole("region", { name: "Conversations" });
    const room = await within(list).findByRole("link", { name: /Job · / });
    expect(room).toHaveAttribute("href", expect.stringMatching(new RegExp(`^/partner-portal/${NORTHCAST_ID}/chat/[0-9a-f-]+$`)));

    const text = document.body.textContent ?? "";
    expect(text).not.toContain("#1048");
    expect(text).not.toContain("1048");
    expect(text).not.toContain("Luna Jewels");
  });
});
