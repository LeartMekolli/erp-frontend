import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { memoryChatSocket, type MemoryChatSocket } from "../../../test/chat-socket";
import { chatMessageId, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { renderAs, WithMe } from "../../../test/render";
import { AppShell } from "@/components/shell/app-shell";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import { conversationFilters, type ChatApi, type ConversationQuery } from "@/lib/chat/chat-api";
import { chatKeys } from "@/lib/chat/keys";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import type { ChatEvent } from "@/lib/chat/types";
import type { SocketLike } from "@/lib/chat/socket";

import { ChatEntry } from "./chat-button";
import { ChatPanel } from "./chat-panel";

// The button reads the path, and a message's "Reply in thread" and the panel's "New message" use the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/orders",
}));

const TEAM = CHAT_CONVERSATION_IDS.team;

type Listener = (...args: unknown[]) => void;

/**
 * The sockets the provider opened; a later one doesn't become ready until `release`, so a lost connection stays lost
 * until the test lets the server answer.
 */
function socketRecorder() {
  const sockets: { socket: MemoryChatSocket; listeners: Map<string, Listener[]> }[] = [];
  let held: (() => void) | null = null;
  return {
    sockets,
    open(auth: { token: string }): SocketLike {
      const socket = memoryChatSocket(auth.token);
      const listeners = new Map<string, Listener[]>();
      const on = socket.on.bind(socket);
      socket.on = (event, listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        on(event, listener);
      };
      if (sockets.length > 0) {
        const connect = socket.connect.bind(socket);
        socket.connect = () => {
          held = connect;
        };
      }
      sockets.push({ socket, listeners });
      return socket;
    },
    /** The latest held socket connects (the server answers it with `ready`). */
    release() {
      const connect = held;
      held = null;
      connect?.();
    },
    play(event: ChatEvent) {
      const last = sockets[sockets.length - 1]!;
      for (const listener of last.listeners.get("event") ?? []) listener(event);
    },
  };
}

function Staff({
  wrap,
  open,
  children,
}: {
  wrap?: (api: ChatApi) => ChatApi;
  open?: (auth: { token: string }) => SocketLike;
  children: ReactNode;
}) {
  const staff = useStaffChatApi();
  const api = useMemo(() => (wrap ? wrap(staff) : staff), [staff, wrap]);
  return (
    <ChatProvider api={api} open={open}>
      {children}
    </ChatProvider>
  );
}

/** Opens the panel on the Team room at its second message, as a link or a notification would. */
function OpenAtMessage() {
  const { openPanel } = useChat();
  return (
    <button type="button" onClick={() => openPanel({ conversationId: TEAM, messageId: chatMessageId(2) })}>
      Open at message
    </button>
  );
}

function Status() {
  return <p>Status: {useChat().status}</p>;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ChatPanel", () => {
  it("opens from the button and closes on Esc, returning focus", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatEntry />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );

    const button = await screen.findByRole("button", { name: /^Chat/ });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(button);

    const dialog = screen.getByRole("dialog", { name: "Chat" });
    // Not modal: the page behind it stays usable.
    expect(dialog).toHaveAttribute("aria-modal", "false");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(await within(dialog).findByRole("tab", { name: "Orders" })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("starts a conversation from New message without leaving the panel", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <OpenAtMessage />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    await user.click(await screen.findByRole("button", { name: "Open at message" }));
    const dialog = await screen.findByRole("dialog", { name: "Chat" });
    await user.click(await within(dialog).findByRole("button", { name: "Back to conversations" }));

    await user.click(await within(dialog).findByRole("button", { name: "New message" }));
    await user.click(await screen.findByRole("button", { name: /^Ana Ruiz/ }));
    await user.click(await screen.findByRole("button", { name: "Message Ana Ruiz" }));

    // The panel now shows the conversation with her, in place.
    expect(await within(dialog).findByRole("heading", { name: "Ana Ruiz" })).toBeInTheDocument();
  });

  it("opens straight on a conversation at a message", async () => {
    const user = userEvent.setup();
    const history = vi.fn<ChatApi["history"]>();
    const wrap = (api: ChatApi): ChatApi => {
      history.mockImplementation((id, query) => api.history(id, query));
      return { ...api, history };
    };
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap}>
          <OpenAtMessage />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: "Open at message" }));

    const dialog = await screen.findByRole("dialog", { name: "Chat" });
    expect(await within(dialog).findByRole("heading", { name: "Team" })).toBeInTheDocument();
    expect(await within(dialog).findByText("Confirmed, I'll tell Northcast.")).toBeInTheDocument();
    // The window was opened around that message, and brought it into view.
    expect(history).toHaveBeenCalledWith(TEAM, { around: chatMessageId(2) });
    expect(scrollIntoView.mock.contexts.some((element) => (element as HTMLElement).dataset?.messageId === chatMessageId(2))).toBe(true);
    // The back arrow leads to the list.
    await user.click(within(dialog).getByRole("button", { name: "Back to conversations" }));
    expect(await within(dialog).findByRole("tab", { name: "All" })).toBeInTheDocument();
  });

  it("stays open across a page change", async () => {
    const user = userEvent.setup();
    function App() {
      const [page, setPage] = useState(1);
      return (
        <Staff>
          <OpenAtMessage />
          <button type="button" onClick={() => setPage(2)}>
            Go to page 2
          </button>
          {/* The page is the part that changes; the panel belongs to the shell around it. */}
          <p key={page}>Page {page}</p>
          <ChatPanel />
        </Staff>
      );
    }
    renderAs(
      STAFF,
      <WithMe>
        <App />
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: "Open at message" }));
    const dialog = await screen.findByRole("dialog", { name: "Chat" });
    await within(dialog).findByRole("heading", { name: "Team" });

    await user.click(screen.getByRole("button", { name: "Go to page 2" }));

    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Chat" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog", { name: "Chat" })).getByRole("heading", { name: "Team" })).toBeInTheDocument();
  });

  it("closes a conversation removed while it is open", async () => {
    const user = userEvent.setup();
    const recorder = socketRecorder();
    renderAs(
      STAFF,
      <WithMe>
        <Staff open={recorder.open}>
          <Status />
          <OpenAtMessage />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    await screen.findByText("Status: live");
    await user.click(screen.getByRole("button", { name: "Open at message" }));
    const dialog = await screen.findByRole("dialog", { name: "Chat" });
    await within(dialog).findByRole("textbox");

    act(() => recorder.play({ type: "conversation.removed", conversation_id: TEAM, data: {} }));

    expect(await within(dialog).findByText("You no longer have access to this conversation")).toBeInTheDocument();
    // No box to write in, and a way back to the list.
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Back to conversations" })).toBeInTheDocument();
  });

  it("shows Reconnecting… after three seconds", async () => {
    const user = userEvent.setup();
    const recorder = socketRecorder();
    renderAs(
      STAFF,
      <WithMe>
        <Staff open={recorder.open}>
          <Status />
          <OpenAtMessage />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    await screen.findByText("Status: live");
    await user.click(screen.getByRole("button", { name: "Open at message" }));
    const dialog = await screen.findByRole("dialog", { name: "Chat" });
    await within(dialog).findByRole("textbox");

    // The connection is lost; the retry opens a socket that never answers.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    await act(async () => {
      recorder.sockets[0]!.socket.drop();
      await vi.advanceTimersByTimeAsync(2_900);
    });
    expect(screen.getByText("Status: reconnecting")).toBeInTheDocument();
    expect(within(dialog).queryByText("Reconnecting…")).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(within(dialog).getByText("Reconnecting…")).toBeInTheDocument();

    // The server answers the retry: the line goes.
    await act(async () => {
      recorder.release();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Status: live")).toBeInTheDocument();
    expect(within(dialog).queryByText("Reconnecting…")).not.toBeInTheDocument();
  });

  it("keeps focus in the panel after choosing a conversation with the keyboard, so Esc still closes it", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatEntry />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    const button = await screen.findByRole("button", { name: /^Chat/ });
    await user.click(button);
    const dialog = screen.getByRole("dialog", { name: "Chat" });

    // As Tab would leave it on the Team row; Enter opens it, and the row it was on goes away.
    const row = await within(dialog).findByRole("link", { name: /^Team/ });
    act(() => row.focus());
    await user.keyboard("{Enter}");

    expect(await within(dialog).findByRole("heading", { name: "Team" })).toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it("shows no access when a refetch of the open conversation answers 404", async () => {
    const user = userEvent.setup();
    let gone = false;
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      conversation: async (id) => {
        if (gone) throw { type: "urn:problem:not-found", title: "Not Found", status: 404, detail: "Conversation not found" };
        return api.conversation(id);
      },
    });
    const { client } = renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap}>
          <OpenAtMessage />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    await user.click(await screen.findByRole("button", { name: "Open at message" }));
    const dialog = await screen.findByRole("dialog", { name: "Chat" });
    await within(dialog).findByRole("textbox");

    // Access goes; the minute's refresh (or a resume) reads the conversation again.
    gone = true;
    await act(() => client.invalidateQueries({ queryKey: chatKeys("staff").conversation(TEAM), exact: true }));

    expect(await within(dialog).findByText("You no longer have access to this conversation")).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("comes back from a conversation to the tab it was opened from", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatEntry />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    await user.click(await screen.findByRole("button", { name: /^Chat/ }));
    const dialog = screen.getByRole("dialog", { name: "Chat" });

    await user.click(within(dialog).getByRole("tab", { name: "People" }));
    await user.click(await within(dialog).findByRole("link", { name: /^Ana Ruiz/ }));
    await within(dialog).findByRole("heading", { name: "Ana Ruiz" });
    await user.click(within(dialog).getByRole("button", { name: "Back to conversations" }));

    expect(await within(dialog).findByRole("tab", { name: "People" })).toHaveAttribute("aria-selected", "true");
  });

  it("takes the page out of the Tab order on a phone, and gives it back on close", async () => {
    setScreenWidth(375);
    const user = userEvent.setup();
    const { container } = renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <AppShell sidebar={() => null} topBar={() => <ChatEntry />}>
            <button type="button">An order</button>
          </AppShell>
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    const button = await screen.findByRole("button", { name: /^Chat/ });
    const page = container.querySelector("[data-app-shell]");

    await user.click(button);

    expect(screen.getByRole("dialog", { name: "Chat" })).toBeInTheDocument();
    expect(page).toHaveAttribute("inert");

    await user.click(within(screen.getByRole("dialog", { name: "Chat" })).getAllByRole("button", { name: "Close chat" })[0]!);

    expect(page).not.toHaveAttribute("inert");
    expect(button).toHaveFocus();
  });

  it("leaves the page usable beside the panel on a desktop", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    const { container } = renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <AppShell sidebar={() => null} topBar={() => <ChatEntry />}>
            <button type="button">An order</button>
          </AppShell>
          <ChatPanel />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: /^Chat/ }));

    expect(screen.getByRole("dialog", { name: "Chat" })).toBeInTheDocument();
    expect(container.querySelector("[data-app-shell]")).not.toHaveAttribute("inert");
  });

  it("lists a partner's conversations under All, Jobs and People, with no Groups and no Unanswered", async () => {
    const user = userEvent.setup();
    const asked: ConversationQuery[] = [];
    function Partner({ children }: { children: ReactNode }) {
      const partner = usePartnerChatApi(NORTHCAST_ID);
      const api = useMemo<ChatApi>(
        () => ({
          ...partner,
          // Even with the inbox allowed, a partner has no Unanswered.
          can: { ...partner.can, inbox: true },
          totals: async () => ({ conversations: 1, messages: 1, mentions: 1, threads: 0, unanswered: 4, waiting: 2 }),
          conversations: (query, cursor) => {
            asked.push(query);
            return partner.conversations(query, cursor);
          },
        }),
        [partner],
      );
      return <ChatProvider api={api}>{children}</ChatProvider>;
    }
    renderAs(
      PARTNER,
      <Partner>
        <ChatEntry />
        <ChatPanel />
      </Partner>,
    );

    await user.click(await screen.findByRole("button", { name: /^Chat/ }));
    const dialog = screen.getByRole("dialog", { name: "Chat" });

    expect(within(dialog).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["All", "Jobs", "People"]);
    // Need you is mentions alone for a partner; there is no Unanswered count.
    const counts = await within(dialog).findByRole("list", { name: "What needs you" });
    expect(counts).toHaveTextContent("Need you 1");
    expect(within(dialog).queryByText(/Unanswered/)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("tab", { name: "Jobs" }));

    // Jobs asks for the order conversations (`kind=order`), and the job room is there, with no order number.
    expect(await within(dialog).findByRole("link", { name: /Job · / })).toBeInTheDocument();
    expect(asked).toContainEqual({ tab: "orders" });
    expect(conversationFilters({ tab: "orders" }, false)).toEqual({ kind: "order" });
    expect(dialog.textContent).not.toContain("1048");
  });

  it("lists the conversations under the staff tabs", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatEntry />
          <ChatPanel />
        </Staff>
      </WithMe>,
    );
    await user.click(await screen.findByRole("button", { name: /^Chat/ }));
    const dialog = screen.getByRole("dialog", { name: "Chat" });

    expect(within(dialog).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["All", "Orders", "People", "Groups"]);
    // Choosing a row opens that conversation in place.
    await user.click(await within(dialog).findByRole("link", { name: /^Team/ }));
    expect(await within(dialog).findByRole("heading", { name: "Team" })).toBeInTheDocument();
    expect(await within(dialog).findByRole("textbox")).toBeInTheDocument();
  });
});
