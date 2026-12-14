import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ANA, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import { applyChatEvent } from "@/lib/chat/apply-event";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import { useConversation } from "@/lib/chat/queries";
import type { ChatMessage, ChatSendBody } from "@/lib/chat/types";

import { Composer } from "./composer";
import { Timeline } from "./timeline";

// A message's "Reply in thread" can move to the full page, so each message reads the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const TEAM = CHAT_CONVERSATION_IDS.team;
const NORTHCAST = CHAT_CONVERSATION_IDS.northcast;
const ME = { id: STAFF.id, kind: "staff" as const, name: "Dana", active: true, online: true, last_seen_at: null };

/** The message the server answers a send with. */
function sentAs(conversationId: string, body: ChatSendBody): ChatMessage {
  return {
    id: "00000000-0000-4000-8000-0000000000aa",
    conversation_id: conversationId,
    kind: "user",
    author: ME,
    body: body.body ?? "",
    mentions: [],
    mentions_everyone: false,
    references: [],
    attachments: [],
    reply_to: null,
    thread_root_id: null,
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

function Staff({ over, children }: { over: Partial<ChatApi>; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => ({ ...staff, ...over }), [staff, over]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

/** The timeline and the composer of one conversation, with buttons to switch between two. */
function Open({ first }: { first: string }) {
  const { api } = useChat();
  const [id, setId] = useState(first);
  const conversation = useConversation(api, id);
  return (
    <>
      <button type="button" onClick={() => setId(TEAM)}>
        Go to team
      </button>
      <button type="button" onClick={() => setId(NORTHCAST)}>
        Go to Northcast
      </button>
      {conversation.data && (
        <>
          <Timeline conversation={conversation.data} mode="page" />
          <Composer conversation={conversation.data} />
        </>
      )}
    </>
  );
}

/** Message `n` of the Team room, written by Ana: ids and times count up with `n`. */
function older(n: number): ChatMessage {
  return {
    ...sentAs(TEAM, { body: `message ${n}` }),
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    author: { ...ME, id: ANA.id, name: "Ana Ruiz" },
    client_message_id: null,
    created_at: new Date(Date.UTC(2026, 11, 13, 8, n)).toISOString(),
  };
}

/** A Team room of 60 messages, answered the way erp-api pages them (`around` 15 either side, newest 30 by default). */
function sixty(): ChatApi["history"] {
  const all = Array.from({ length: 60 }, (_, i) => older(i + 1));
  return async (_id, query) => {
    if (query.around) {
      const at = all.findIndex((item) => item.id === query.around);
      return { data: all.slice(Math.max(0, at - 15), at + 16), next_cursor: null, first_unread_message_id: null };
    }
    if (query.after) {
      const newer = all.filter((item) => item.id > query.after!);
      return { data: newer.slice(0, 30), next_cursor: newer.length > 30 ? "newer" : null, first_unread_message_id: null };
    }
    return { data: all.slice(-30).toReversed(), next_cursor: "older", first_unread_message_id: null };
  };
}

/** The Team room opened at one message, as a link or a notification opens it, with its composer. */
function OpenAt({ messageId }: { messageId: string }) {
  const { api } = useChat();
  const conversation = useConversation(api, TEAM);
  return conversation.data ? (
    <>
      <Timeline conversation={conversation.data} mode="page" anchorId={messageId} />
      <Composer conversation={conversation.data} />
    </>
  ) : null;
}

/** The composer of a conversation with a message quoted. */
function Quoting({ quoted }: { quoted: ChatMessage }) {
  const { api } = useChat();
  const conversation = useConversation(api, TEAM);
  return conversation.data ? <Composer conversation={conversation.data} replyTo={quoted} /> : null;
}

function show(first: string, over: Partial<ChatApi> = {}) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff over={over}>
        <Open first={first} />
      </Staff>
    </WithMe>,
  );
}

describe("Composer", () => {
  it('shows "Northcast Foundry will read this" above the box', async () => {
    show(NORTHCAST);

    expect(await screen.findByText("Northcast Foundry will read this")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("sends on Enter and adds a line on Shift+Enter", async () => {
    const send = vi.fn(async (id: string, body: ChatSendBody) => sentAs(id, body));
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "first line{Shift>}{Enter}{/Shift}second line");
    expect(box).toHaveValue("first line\nsecond line");
    expect(send).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(TEAM, expect.objectContaining({ body: "first line\nsecond line" }));
    expect(box).toHaveValue("");
  });

  it("does not send on Enter while an input method is composing", async () => {
    const send = vi.fn(async (id: string, body: ChatSendBody) => sentAs(id, body));
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    fireEvent.change(box, { target: { value: "konnichiwa" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });

    expect(send).not.toHaveBeenCalled();
    expect(box).toHaveValue("konnichiwa");
  });

  it("shows Sending, then the sent message once", async () => {
    let finish: () => void = () => {};
    const send = vi.fn(
      (id: string, body: ChatSendBody) =>
        new Promise<ChatMessage>((resolve) => {
          finish = () => resolve(sentAs(id, body));
        }),
    );
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "On my way{Enter}");

    expect(await screen.findByText("Sending")).toBeInTheDocument();
    expect(screen.getByText("On my way")).toBeInTheDocument();

    await act(async () => finish());

    await waitFor(() => expect(screen.queryByText("Sending")).not.toBeInTheDocument());
    expect(screen.getAllByText("On my way")).toHaveLength(1);
  });

  it("a retried send reuses its client_message_id and shows one message", async () => {
    const send = vi
      .fn<(id: string, body: ChatSendBody) => Promise<ChatMessage>>()
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockImplementation(async (id, body) => sentAs(id, body));
    const user = userEvent.setup();
    const { client } = show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "Please confirm{Enter}");
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const [first, second] = send.mock.calls.map(([, body]) => body);
    expect(first?.client_message_id).toBeTruthy();
    expect(second?.client_message_id).toBe(first?.client_message_id);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument());
    expect(screen.getAllByText("Please confirm")).toHaveLength(1);

    // The live event for the same message arrives after the answer: still one.
    const message = sentAs(TEAM, second ?? {});
    act(() => applyChatEvent(client, "staff", STAFF.id, { type: "message.created", conversation_id: TEAM, data: { message } }));
    expect(screen.getAllByText("Please confirm")).toHaveLength(1);
  });

  it("a 409 read-only on send turns the composer into the read-only bar", async () => {
    const send = vi.fn(async () => {
      throw { type: "urn:problem:conflict", title: "Conflict", status: 409, code: "conversation_read_only", reason: "job_ended" };
    });
    const user = userEvent.setup();
    show(NORTHCAST, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "One more thing{Enter}");

    const bar = "You can read this, but no longer write in it: the job moved on.";
    expect(await screen.findByText(bar)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
    // The message stays as unsent, and it is never sent anywhere else.
    expect(screen.getByText("Not sent.")).toBeInTheDocument();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says so on a 429", async () => {
    const send = vi.fn(async () => {
      throw { type: "about:blank", title: "Too Many Requests", status: 429 };
    });
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "Hello{Enter}");

    expect(await screen.findByText("You're sending too fast. Try again in a moment.")).toBeInTheDocument();
  });

  it("keeps the draft when switching conversations", async () => {
    const user = userEvent.setup();
    show(TEAM);
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "half a thought");

    await user.click(screen.getByRole("button", { name: "Go to Northcast" }));
    await screen.findByText("Northcast Foundry will read this");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Go to team" }));

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("half a thought"));
  });

  it("disables Send above 4000 characters", async () => {
    show(TEAM);
    const box = await screen.findByRole("textbox", { name: "Message" });

    fireEvent.change(box, { target: { value: "a".repeat(4000) } });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.getByText("4,000 / 4,000")).toBeInTheDocument();

    fireEvent.change(box, { target: { value: "a".repeat(4001) } });

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByText("Use at most 4,000 characters.")).toBeInTheDocument();
  });

  it("a message sent while an older window is open goes to the latest, shows Sending, then the message once", async () => {
    let finish: () => void = () => {};
    const send = vi.fn(
      (id: string, body: ChatSendBody) =>
        new Promise<ChatMessage>((resolve) => {
          finish = () => resolve(sentAs(id, body));
        }),
    );
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff over={{ history: sixty(), send }}>
          <OpenAt messageId={older(5).id} />
        </Staff>
      </WithMe>,
    );
    expect(await screen.findByText("message 5")).toBeInTheDocument();
    // The window around message 5 ends at 20: the newest messages are out of it.
    expect(screen.queryByText("message 60")).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Message" }), "On it{Enter}");

    expect(await screen.findByText("Sending")).toBeInTheDocument();
    expect(screen.getByText("On it")).toBeInTheDocument();
    expect(await screen.findByText("message 60")).toBeInTheDocument();
    expect(screen.queryByText("message 5")).not.toBeInTheDocument();

    await act(async () => finish());

    await waitFor(() => expect(screen.queryByText("Sending")).not.toBeInTheDocument());
    expect(screen.getAllByText("On it")).toHaveLength(1);
  });

  it("a 404 that names a file keeps the box and says the server's words", async () => {
    const send = vi.fn(async () => {
      throw {
        type: "urn:problem:not-found",
        title: "Not Found",
        status: 404,
        detail: "File not found",
        errors: [{ path: "attachments.0", message: "not found" }],
      };
    });
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "The photo{Enter}");

    expect(await screen.findByText("File not found")).toBeInTheDocument();
    expect(screen.queryByText("You no longer have access to this conversation.")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("a 404 with no field says access was lost", async () => {
    const send = vi.fn(async () => {
      throw { type: "urn:problem:not-found", title: "Not Found", status: 404, detail: "Conversation not found" };
    });
    const user = userEvent.setup();
    show(TEAM, { send });

    await user.type(await screen.findByRole("textbox", { name: "Message" }), "Hello{Enter}");

    expect(await screen.findByText("You no longer have access to this conversation.")).toBeInTheDocument();
  });

  it("removes a message that wasn't sent and puts its words, mentions and all, back in the box", async () => {
    const send = vi
      .fn<(id: string, body: ChatSendBody) => Promise<ChatMessage>>()
      .mockRejectedValueOnce({ type: "urn:problem:validation", title: "Validation failed", status: 400, detail: "The message is too long" })
      .mockImplementation(async (id, body) => sentAs(id, body));
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "@An");
    await user.keyboard("{Enter}please check{Enter}");
    expect(await screen.findByText("The message is too long")).toBeInTheDocument();
    // The unsent line reads as it was written, never as tokens.
    expect(screen.getByText("@Ana Ruiz please check")).toBeInTheDocument();
    expect(box).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(screen.queryByText("Not sent.")).not.toBeInTheDocument();
    expect(box).toHaveValue("@Ana Ruiz please check");
    // Sent again, the name is still a mention.
    await user.click(box);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]?.[1].body).toBe(`<@${ANA.id}> please check`);
  });

  it("quotes a message in plain words, with names for mentions", async () => {
    const quoted: ChatMessage = {
      ...older(7),
      body: `<@${STAFF.id}> can you check <#order:00000000-0000-4000-8000-0000000000f1>?`,
      mentions: [{ user_id: STAFF.id, name: "Dana" }],
      references: [{ type: "order", id: "00000000-0000-4000-8000-0000000000f1", number: 1042 }],
    };
    renderAs(
      STAFF,
      <WithMe>
        <Staff over={{}}>
          <Quoting quoted={quoted} />
        </Staff>
      </WithMe>,
    );

    expect(await screen.findByText("@Dana can you check an order?")).toBeInTheDocument();
    expect(screen.queryByText(/<@/)).not.toBeInTheDocument();
  });

  it("adds a failed entry without asking the server when offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const send = vi.fn(async (id: string, body: ChatSendBody) => sentAs(id, body));
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "Later{Enter}");

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
