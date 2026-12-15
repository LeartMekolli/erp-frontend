import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { chatMessageId, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";
import type { ChatMessage, ChatSendBody } from "@/lib/chat/types";

import { ThreadPane } from "./thread-pane";

// A message's "Reply in thread" can move to the full page, so each message reads the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const DIRECT = CHAT_CONVERSATION_IDS.direct;
/** The seeded thread: Ana's question in her conversation with the owner, with three replies (the owner has read two). */
const ROOT = chatMessageId(7);
const ME = { id: STAFF.id, kind: "staff" as const, name: "Dana", active: true, online: true, last_seen_at: null };

function Staff({ over, children }: { over: Partial<ChatApi>; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => ({ ...staff, ...over }), [staff, over]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function show(over: Partial<ChatApi> = {}, onClose: () => void = () => {}) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff over={over}>
        <ThreadPane conversationId={DIRECT} rootId={ROOT} onClose={onClose} />
      </Staff>
    </WithMe>,
  );
}

/** The message the server answers a thread reply with. */
function repliedAs(conversationId: string, body: ChatSendBody): ChatMessage {
  return {
    id: chatMessageId(99),
    conversation_id: conversationId,
    kind: "user",
    author: ME,
    body: body.body ?? "",
    mentions: [],
    mentions_everyone: false,
    references: [],
    attachments: [],
    reply_to: null,
    thread_root_id: body.thread_root_id ?? null,
    thread: null,
    reactions: [],
    pinned: false,
    saved: false,
    seen_count: 0,
    system: null,
    client_message_id: body.client_message_id ?? null,
    edited_at: null,
    deleted_at: null,
    created_at: new Date().toISOString(),
  } as ChatMessage;
}

describe("ThreadPane", () => {
  it("shows the root then replies", async () => {
    show();

    const root = await screen.findByText("Do you have a minute to look at the casting schedule?");
    const first = await screen.findByText("Kiln 2 is booked until 14:00.");
    const second = screen.getByText("Then let's move the tree to kiln 1.");
    const third = screen.getByText("Done.");

    expect(root.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(second.compareDocumentPosition(third) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("3 replies")).toBeInTheDocument();
  });

  it("sends a reply into the thread", async () => {
    const send = vi.fn(async (id: string, body: ChatSendBody) => repliedAs(id, body));
    const user = userEvent.setup();
    show({ send });

    await screen.findByText("Done.");
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "Moved it{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(DIRECT, expect.objectContaining({ body: "Moved it", thread_root_id: ROOT }));
    // The answer is written into the thread's own list, after the last reply.
    const sent = await screen.findByText("Moved it");
    expect(screen.getByText("Done.").compareDocumentPosition(sent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("marks the thread read at the newest reply", async () => {
    const readThread = vi.fn(async () => {});
    show({ readThread });

    await screen.findByText("Done.");

    await waitFor(() => expect(readThread).toHaveBeenCalledWith(ROOT, chatMessageId(11)));
    expect(readThread).toHaveBeenCalledTimes(1);
  });

  it("offers no Reply in thread inside the thread, on the root or a reply", async () => {
    show();

    await screen.findByText("Done.");

    // Every message keeps its other actions (Quote reply on the root and the three replies)...
    expect(screen.getAllByRole("button", { name: "Quote reply" })).toHaveLength(4);
    // ...but not one that would lead to where the person already is.
    expect(screen.queryByRole("button", { name: "Reply in thread" })).not.toBeInTheDocument();
  });

  it("takes focus on its heading when it opens", async () => {
    show();

    expect(await screen.findByRole("heading", { name: "Thread" })).toHaveFocus();
  });

  it("closes from its button", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    show({}, onClose);

    await user.click(await screen.findByRole("button", { name: "Close thread" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
