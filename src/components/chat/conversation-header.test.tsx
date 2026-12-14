import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHAT_CONVERSATION_IDS, CHAT_SEED_GROUP_ID } from "../../../test/fake-erp-api/chat-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";

import { ChatPage } from "./chat-page";

// The page reads the open conversation from the address, and the conversation view reaches for the router.
const nav = vi.hoisted(() => ({ params: {} as { conversationId?: string } }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useParams: () => nav.params,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeEach(() => {
  nav.params = {};
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The staff chat, with `wrap` to watch what the header sends. */
function Staff({ wrap, children }: { wrap?: (api: ChatApi) => ChatApi; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo(() => (wrap ? wrap(staff) : staff), [staff, wrap]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function Partner({ children }: { children: ReactNode }) {
  return <ChatProvider api={usePartnerChatApi(NORTHCAST_ID)}>{children}</ChatProvider>;
}

async function openHeader(id: string) {
  nav.params = { conversationId: id };
  const conversation = await screen.findByRole("region", { name: "Conversation" });
  await within(conversation).findByRole("heading", { level: 2 });
  return conversation;
}

describe("ConversationHeader on the page", () => {
  it("follows an order conversation", async () => {
    const user = userEvent.setup();
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.luna };
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.luna);
    // The owner doesn't follow the customer room yet (only Ana does).
    await user.click(await within(conversation).findByRole("button", { name: "Follow" }));

    expect(await within(conversation).findByRole("button", { name: "Following" })).toBeInTheDocument();
  });

  it("has no Follow for partners", async () => {
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.northcast };
    renderAs(
      PARTNER,
      <Partner>
        <ChatPage />
      </Partner>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.northcast);

    expect(within(conversation).getByRole("button", { name: "More for this conversation" })).toBeInTheDocument();
    expect(within(conversation).queryByRole("button", { name: /^Follow/ })).not.toBeInTheDocument();
    // Never an order number in the header.
    expect(conversation.querySelector("header")?.textContent).not.toContain("1048");
  });

  it("links the job from a partner's header", async () => {
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.northcast };
    renderAs(
      PARTNER,
      <Partner>
        <ChatPage />
      </Partner>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.northcast);

    const link = await within(conversation).findByRole("link", { name: /^Job/ });
    expect(link).toHaveAttribute("href", `/partner-portal/${NORTHCAST_ID}/jobs/${CHAT_SEED_GROUP_ID}`);
  });

  it("mutes until I unmute with a far date", async () => {
    const user = userEvent.setup();
    const until: (string | null)[] = [];
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      mute: (id, when) => {
        until.push(when);
        return api.mute(id, when);
      },
    });
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.team };
    renderAs(
      STAFF,
      <Staff wrap={wrap}>
        <ChatPage />
      </Staff>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.team);
    await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mute until I unmute" }));

    expect(until).toHaveLength(1);
    const far = new Date(until[0]!).getFullYear();
    expect(far).toBeGreaterThanOrEqual(new Date().getFullYear() + 99);
    expect(await within(conversation).findByText("Muted")).toBeInTheDocument();

    // A muted conversation offers Unmute, which lifts it with null.
    await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));
    await user.click(await screen.findByRole("menuitem", { name: "Unmute" }));
    expect(until).toHaveLength(2);
    expect(until[1]).toBeNull();
  });

  it("shows online in words", async () => {
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.team };
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.team);

    // Ana follows the room and is online in the seed; the words say it, not only a dot.
    expect(await within(conversation).findByText("Ana Ruiz online")).toBeInTheDocument();
  });

  it("archives and unarchives from the More menu", async () => {
    const user = userEvent.setup();
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.team };
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.team);
    await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));

    await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));
    expect(await screen.findByRole("menuitem", { name: "Unarchive" })).toBeInTheDocument();
  });

  it("offers Rename, People and Leave for a group and tells the hook points", async () => {
    const user = userEvent.setup();
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.casting };
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.casting);
    await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));

    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "People" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Leave" })).toBeInTheDocument();
  });

  it("shows the pins with their count", async () => {
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.casting };
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    const conversation = await openHeader(CHAT_CONVERSATION_IDS.casting);

    // The seeded group has one pinned message.
    expect(await within(conversation).findByRole("button", { name: "Pins 1" })).toBeInTheDocument();
  });
});
