import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ANA, CHAT_CONVERSATION_IDS, CHAT_SEED_ORDER } from "../../../test/fake-erp-api/chat-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { REAL_UPLOAD, REAL_UPLOAD_TEST_MS } from "../../../test/wait";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import { useConversation } from "@/lib/chat/queries";
import type { ChatMessage, ChatPerson, ChatSendBody } from "@/lib/chat/types";

import { Composer } from "./composer";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const TEAM = CHAT_CONVERSATION_IDS.team;
const DIRECT = CHAT_CONVERSATION_IDS.direct;
const NORTHCAST = CHAT_CONVERSATION_IDS.northcast;
const ME = { id: STAFF.id, kind: "staff", name: "Dana", active: true, online: true, last_seen_at: null };
const SLOW = REAL_UPLOAD_TEST_MS;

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

function PartnerApi({ over, children }: { over: Partial<ChatApi>; children: ReactNode }) {
  const partner = usePartnerChatApi(NORTHCAST_ID);
  const api = useMemo<ChatApi>(() => ({ ...partner, ...over }), [partner, over]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function Open({ id }: { id: string }) {
  const { api } = useChat();
  const conversation = useConversation(api, id);
  return conversation.data ? <Composer conversation={conversation.data} /> : null;
}

function show(id: string, over: Partial<ChatApi> = {}) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff over={over}>
        <Open id={id} />
      </Staff>
    </WithMe>,
  );
}

/** The staff api changed by `wrap`, for a change that needs the real call underneath. */
function Wrapped({ wrap, children }: { wrap: (api: ChatApi) => ChatApi; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo(() => wrap(staff), [staff, wrap]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

/** The Team room with one more person in it who has Ana's name, and `send` in place of the real one. */
function withTwin(twin: ChatPerson, send: ChatApi["send"]) {
  return (api: ChatApi): ChatApi => ({
    ...api,
    send,
    conversation: async (id) => {
      const conversation = await api.conversation(id);
      return { ...conversation, participants: [...conversation.participants, twin] };
    },
  });
}

const png = (name = "ring.png") => new File(["pixels"], name, { type: "image/png" });
const echo = () => vi.fn(async (id: string, body: ChatSendBody) => sentAs(id, body));

describe("Composer attachments", () => {
  it(
    "sends an uploaded file's version id",
    async () => {
      const send = echo();
      const user = userEvent.setup();
      show(TEAM, { send });
      await screen.findByRole("textbox", { name: "Message" });
      // The attach button only appears once /me has said the person may write files.
      await screen.findByRole("button", { name: "Attach files" });

      await user.upload(screen.getByLabelText("Choose files"), png());
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(), REAL_UPLOAD);
      await user.click(screen.getByRole("button", { name: "Send" }));

      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      const body = send.mock.calls[0]?.[1];
      expect(body?.attachments).toHaveLength(1);
      expect(body?.attachments?.[0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(screen.queryByText("ring.png")).not.toBeInTheDocument();
    },
    SLOW,
  );

  it(
    "holds Send while a file uploads",
    async () => {
      const user = userEvent.setup();
      show(TEAM, { send: echo() });
      const box = await screen.findByRole("textbox", { name: "Message" });
      await screen.findByRole("button", { name: "Attach files" });
      await user.type(box, "Here it is");
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();

      await user.upload(screen.getByLabelText("Choose files"), png());

      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
      expect(screen.getByText("ring.png")).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(), REAL_UPLOAD);
    },
    SLOW,
  );

  it(
    "lets a partner attach a PDF, not only photos",
    async () => {
      const send = echo();
      const user = userEvent.setup();
      renderAs(
        PARTNER,
        <WithMe>
          <PartnerApi over={{ send }}>
            <Open id={NORTHCAST} />
          </PartnerApi>
        </WithMe>,
      );
      await screen.findByRole("textbox", { name: "Message" });
      await screen.findByRole("button", { name: "Attach files" });

      await user.upload(screen.getByLabelText("Choose files"), new File(["%PDF-1.7"], "spec.pdf", { type: "application/pdf" }));
      expect(screen.queryByText(/can be attached/)).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(), REAL_UPLOAD);
      await user.click(screen.getByRole("button", { name: "Send" }));

      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(send.mock.calls[0]?.[1].attachments).toHaveLength(1);
    },
    SLOW,
  );

  it("has no attach button when canAttach is false", async () => {
    show(TEAM, { canAttach: false });
    await screen.findByRole("textbox", { name: "Message" });

    expect(screen.queryByRole("button", { name: "Attach files" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Choose files")).not.toBeInTheDocument();
  });

  it("refuses files beyond ten with a sentence", async () => {
    const user = userEvent.setup();
    show(TEAM);
    await screen.findByRole("textbox", { name: "Message" });
    await screen.findByRole("button", { name: "Attach files" });

    await user.upload(
      screen.getByLabelText("Choose files"),
      Array.from({ length: 11 }, (_, n) => png(`ring-${n}.png`)),
    );

    expect(await screen.findByText("You can attach up to 10 files. 1 file wasn't added.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Attached files" })).getAllByRole("listitem")).toHaveLength(10);
  });
});

describe("Composer mentions", () => {
  it("inserts a mention and sends <@id>", async () => {
    const send = echo();
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "hi @An");
    expect(box).toHaveAttribute("role", "combobox");
    const list = await screen.findByRole("listbox", { name: "Mention someone" });
    expect(within(list).getByRole("option", { name: "Ana Ruiz" })).toBeInTheDocument();
    // Never offers me.
    expect(within(list).queryByRole("option", { name: /Dana/ })).not.toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(box).toHaveValue("hi @Ana Ruiz ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.type(box, "please look{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[1].body).toBe(`hi <@${ANA.id}> please look`);
  });

  it("picks with the arrow keys and closes with Escape", async () => {
    const send = echo();
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "@");
    const list = await screen.findByRole("listbox", { name: "Mention someone" });
    const options = within(list).getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(box).toHaveAttribute("aria-activedescendant", options[1]?.id);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends a mention whose name was edited as plain text", async () => {
    const send = echo();
    const user = userEvent.setup();
    show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "@An");
    await user.keyboard("{Tab}");
    await user.keyboard("{Backspace}{Backspace}{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[1].body).toBe("@Ana Rui");
  });

  it("offers @everyone except in a direct conversation", async () => {
    const user = userEvent.setup();
    const first = show(TEAM);
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "@");
    expect(await screen.findByRole("option", { name: /everyone/ })).toBeInTheDocument();
    first.unmount();

    show(DIRECT);
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "@");
    expect(await screen.findByRole("option", { name: "Ana Ruiz" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /everyone/ })).not.toBeInTheDocument();
  });

  it("sends @everyone as its token", async () => {
    const send = echo();
    const user = userEvent.setup();
    show(TEAM, { send });
    await user.type(await screen.findByRole("textbox", { name: "Message" }), "@every{Enter}heads up{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[1].body).toBe("<!everyone> heads up");
  });

  it("counts what is sent: a picked mention's token counts toward 4,000", async () => {
    const user = userEvent.setup();
    show(TEAM);
    const box = await screen.findByRole("textbox", { name: "Message" });
    await user.type(box, "@An");
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("@Ana Ruiz ");

    // 3,990 characters on screen; sent, "@Ana Ruiz" is the 39-character `<@uuid>`, so 4,020.
    fireEvent.change(box, { target: { value: `@Ana Ruiz ${"a".repeat(3980)}` } });

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.getByText("Use at most 4,000 characters.")).toBeInTheDocument();
  });

  it("keeps two people with the same name as two mentions", async () => {
    const twin = { id: "00000000-0000-4000-8000-0000000000c1", kind: "staff" as const, name: "Ana Ruiz", active: true, online: false, last_seen_at: null };
    const send = echo();
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Wrapped wrap={withTwin(twin, send)}>
          <Open id={TEAM} />
        </Wrapped>
      </WithMe>,
    );
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, "@Ana");
    const first = await screen.findAllByRole("option", { name: "Ana Ruiz" });
    expect(first).toHaveLength(2);
    await user.click(first[0]!);
    await user.keyboard("and @Ana");
    const second = await screen.findAllByRole("option", { name: "Ana Ruiz" });
    await user.click(second[1]!);

    // The second one is told apart in the box.
    expect(box).toHaveValue("@Ana Ruiz and @Ana Ruiz (2) ");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const sent = send.mock.calls[0]?.[1].body ?? "";
    const ids = [...sent.matchAll(/<@([0-9a-f-]{36})>/g)].map((match) => match[1]);
    expect(ids.toSorted()).toEqual([ANA.id, twin.id].toSorted());
  });

  it("offers # orders to staff only", async () => {
    const send = echo();
    const user = userEvent.setup();
    const first = show(TEAM, { send });
    const box = await screen.findByRole("textbox", { name: "Message" });

    await user.type(box, `see #${CHAT_SEED_ORDER}`);
    const option = await screen.findByRole("option", { name: `#${CHAT_SEED_ORDER}` });
    await user.click(option);
    expect(box).toHaveValue(`see #${CHAT_SEED_ORDER} `);
    await user.type(box, "now{Enter}");

    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[1].body).toMatch(/^see <#order:[0-9a-f-]{36}> now$/);
    first.unmount();

    // A partner's api has no order search, so the same text opens nothing.
    show(TEAM, { searchOrders: undefined });
    await user.type(await screen.findByRole("textbox", { name: "Message" }), `see #${CHAT_SEED_ORDER}`);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Searching…")).not.toBeInTheDocument();
  });
});
