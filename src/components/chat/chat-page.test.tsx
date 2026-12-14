import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANA, chatMessageId, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { uuid } from "../../../test/fake-erp-api/orders-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { setScreenWidth } from "../../../test/media";
import { renderAs, WithMe } from "../../../test/render";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi, HistoryQuery } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";
import type { ChatMessage, ChatUnreadTotals } from "@/lib/chat/types";
import { leaveArrivalNote, resetArrivalNotes, useArrivalNote } from "@/lib/navigation/arrival-note";

import { ChatPage } from "./chat-page";

const TEAM = CHAT_CONVERSATION_IDS.team;

// `useParams` and the router are the test's to steer: which conversation the address names, and where a click goes.
const nav = vi.hoisted(() => ({ params: {} as { conversationId?: string }, push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useParams: () => nav.params,
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
}));

beforeEach(() => {
  nav.params = {};
  nav.push.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetArrivalNotes();
});

/** The seeded thread on Ana's question in her conversation with the owner, and its first reply. */
const DIRECT = CHAT_CONVERSATION_IDS.direct;
const THREAD_ROOT = chatMessageId(7);
const REPLY = chatMessageId(9);

/** The reply as the server answers it, read from the fake's thread. */
async function replyFrom(api: ChatApi): Promise<ChatMessage> {
  const page = await api.thread(THREAD_ROOT);
  return page.data.find((message) => message.id === REPLY)!;
}

/** Records the windows the timeline asks for, so a test can tell whether an `around` was asked. */
function recordHistory(asked: HistoryQuery[]) {
  return (api: ChatApi): ChatApi => ({
    ...api,
    history: (id, query) => {
      asked.push(query);
      return api.history(id, query);
    },
  });
}

/**
 * The staff area's chat, with the unread totals replaced when `totals` is given (what is left out is 0), without
 * `chat.inbox` when `inbox` is false, and with `wrap` for anything else.
 */
function Staff({
  totals,
  inbox = true,
  wrap,
  children,
}: {
  totals?: Partial<ChatUnreadTotals>;
  inbox?: boolean;
  wrap?: (api: ChatApi) => ChatApi;
  children: ReactNode;
}) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => {
    let next: ChatApi = staff;
    if (totals) next = { ...next, totals: async () => ({ messages: 0, conversations: 0, mentions: 0, threads: 0, unanswered: 0, waiting: 0, ...totals }) };
    if (!inbox) next = { ...next, can: { ...next.can, inbox: false } };
    return wrap ? wrap(next) : next;
  }, [staff, totals, inbox, wrap]);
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

  it("has the tabs All, Orders, People, Groups and Unanswered", async () => {
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    // The tabs show before the person's permissions arrive; Unanswered joins them once `chat.inbox` is known.
    await screen.findByRole("tab", { name: "Unanswered" });
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["All", "Orders", "People", "Groups", "Unanswered"]);
  });

  it("hides Unanswered without chat.inbox", async () => {
    renderAs(
      STAFF,
      <Staff inbox={false} totals={{ messages: 1, conversations: 1, unanswered: 4, mentions: 1 }}>
        <ChatPage />
      </Staff>,
    );

    expect(await screen.findByRole("tab", { name: "Groups" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Unanswered" })).not.toBeInTheDocument();
    // Nor does the tile: the others are still there, once the counts have arrived.
    expect(await screen.findByRole("button", { name: /Need you/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Unanswered/ })).not.toBeInTheDocument();
  });

  it("shows Unanswered as a tile and a tab with chat.inbox", async () => {
    renderAs(
      STAFF,
      <Staff totals={{ messages: 3, conversations: 2, unanswered: 2 }}>
        <ChatPage />
      </Staff>,
    );

    expect(await screen.findByRole("button", { name: /Unanswered/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Unanswered" })).toBeInTheDocument();
  });

  it("describes Need you in words", async () => {
    renderAs(
      STAFF,
      <Staff totals={{ messages: 3, conversations: 2, mentions: 2, waiting: 1 }}>
        <ChatPage />
      </Staff>,
    );

    const tile = await screen.findByRole("button", { name: /Need you/ });
    expect(within(tile).getByText("2 mentions and 1 partner waiting")).toBeInTheDocument();
    // The count is mentions plus partners waiting.
    expect(within(tile).getByText("3")).toBeInTheDocument();
  });

  it("keeps a quiet tile at 0 while another has something", async () => {
    renderAs(
      STAFF,
      <Staff totals={{ messages: 1, conversations: 1, threads: 2 }}>
        <ChatPage />
      </Staff>,
    );

    const needYou = await screen.findByRole("button", { name: /Need you/ });
    expect(within(needYou).getByText("Nothing waiting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Threads/ })).toBeInTheDocument();
  });

  it("hides the tiles on a new workspace", async () => {
    renderAs(
      STAFF,
      <Staff totals={{}}>
        <ChatPage />
      </Staff>,
    );

    expect(await screen.findByText("Nothing unread")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "What needs you" })).not.toBeInTheDocument();
  });

  it("filters the list to Need you from its tile, and goes back to All", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <Staff totals={{ messages: 2, conversations: 1, mentions: 1 }}>
        <ChatPage />
      </Staff>,
    );

    const tile = await screen.findByRole("button", { name: /Need you/ });
    await user.click(tile);

    expect(tile).toHaveAttribute("aria-pressed", "true");
    await user.click(await screen.findByRole("button", { name: "Show all" }));
    expect(screen.getByRole("button", { name: /Need you/ })).toHaveAttribute("aria-pressed", "false");
    expect(await screen.findByRole("tab", { name: "All", selected: true })).toBeInTheDocument();
  });

  it("opens the threads list from the Threads tile and a thread's conversation from a row", async () => {
    const user = userEvent.setup();
    const handed: (string | undefined)[] = [];
    // Stands for the conversation's page, which reads the note left for its address.
    function Destination() {
      useArrivalNote(`/chat/${CHAT_CONVERSATION_IDS.direct}`, (note) => handed.push(note.chatThread));
      return null;
    }
    renderAs(
      STAFF,
      <WithMe>
        <Staff totals={{ messages: 1, conversations: 1, threads: 1 }}>
          <ChatPage />
          <Destination />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: /Threads/ }));
    // The seeded thread on Ana's question: choosing it goes to her conversation with the thread handed over.
    await user.click(await screen.findByRole("button", { name: /Do you have a minute to look at the casting schedule\?/ }));
    expect(nav.push).toHaveBeenCalledWith(`/chat/${CHAT_CONVERSATION_IDS.direct}`);
    expect(handed).toEqual([chatMessageId(7)]);
  });

  it("opens /chat/<id> on that conversation", async () => {
    nav.params = { conversationId: TEAM };
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    expect(await screen.findByRole("heading", { name: "Team" })).toBeInTheDocument();
    expect(await screen.findByText("Confirmed, I'll tell Northcast.")).toBeInTheDocument();
  });

  it("shows the list beside the conversation on a wide screen, with the open row marked", async () => {
    setScreenWidth(1280);
    nav.params = { conversationId: TEAM };
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    const list = await screen.findByRole("region", { name: "Conversations" });
    expect(await within(list).findByRole("link", { name: /^Team/ })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("heading", { name: "Team" })).toBeInTheDocument();
  });

  it('shows "This conversation isn\'t available to you" for a 404 with a way back', async () => {
    const user = userEvent.setup();
    nav.params = { conversationId: "00000000-0000-4000-8000-00000000dead" };
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    expect(await screen.findByText("This conversation isn't available to you")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to conversations" }));
    expect(nav.push).toHaveBeenCalledWith("/chat");
  });

  it("lands on the message from an arrival note", async () => {
    nav.params = { conversationId: TEAM };
    leaveArrivalNote(`/chat/${TEAM}`, { chatMessage: chatMessageId(2) });
    const history = vi.fn<ChatApi["history"]>();
    const wrap = (api: ChatApi): ChatApi => {
      history.mockImplementation((id, query) => api.history(id, query));
      return { ...api, history };
    };
    renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap}>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    expect(await screen.findByText("Confirmed, I'll tell Northcast.")).toBeInTheDocument();
    expect(history).toHaveBeenCalledWith(TEAM, { around: chatMessageId(2) });
  });

  it("covers the conversation with the thread on a narrow screen", async () => {
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.direct };
    leaveArrivalNote(`/chat/${CHAT_CONVERSATION_IDS.direct}`, { chatThread: chatMessageId(7) });
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    expect(await screen.findByRole("region", { name: "Thread" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Conversation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Conversations" })).not.toBeInTheDocument();
  });

  it("opens the thread an arrival note names beside the conversation", async () => {
    setScreenWidth(1280);
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.direct };
    leaveArrivalNote(`/chat/${CHAT_CONVERSATION_IDS.direct}`, { chatThread: chatMessageId(7) });
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    const thread = await screen.findByRole("region", { name: "Thread" });
    expect(await within(thread).findByText("Kiln 2 is booked until 14:00.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Conversation" })).toBeInTheDocument();
    // On a desktop the list folds away while the thread is open.
    expect(screen.queryByRole("region", { name: "Conversations" })).not.toBeInTheDocument();
  });

  it("opens a thread from its replies link and closes it to bring the list back", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.direct };
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: "3 replies" }));
    const thread = await screen.findByRole("region", { name: "Thread" });
    expect(await within(thread).findByText("Done.")).toBeInTheDocument();

    await user.click(within(thread).getByRole("button", { name: "Close thread" }));

    expect(screen.queryByRole("region", { name: "Thread" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Conversations" })).toBeInTheDocument();
  });

  it("opens a followed thread from the Threads list in the conversation that is already open", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.direct };
    renderAs(
      STAFF,
      <WithMe>
        <Staff totals={{ messages: 1, conversations: 1, threads: 1 }}>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: /Threads/ }));
    await user.click(await screen.findByRole("button", { name: /Do you have a minute to look at the casting schedule\?/ }));

    expect(await screen.findByRole("region", { name: "Thread" })).toBeInTheDocument();
    // Already on that conversation: no move, the pane just opens.
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("goes to the conversation's address when a row is chosen", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    await user.click(await screen.findByRole("link", { name: /^Team/ }));
    expect(nav.push).toHaveBeenCalledWith(`/chat/${TEAM}`);
  });

  it("opens New message and goes to the conversation it starts", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <Staff>
        <ChatPage />
      </Staff>,
    );

    await user.click(await screen.findByRole("button", { name: "New message" }));
    await user.click(await screen.findByRole("button", { name: /^Ana Ruiz/ }));
    await user.click(await screen.findByRole("button", { name: "Message Ana Ruiz" }));

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/chat/${CHAT_CONVERSATION_IDS.direct}`));
  });

  it("gives a partner the tabs All, Jobs and People, and no Unanswered tile", async () => {
    renderAs(
      PARTNER,
      <Partner>
        <ChatPage />
      </Partner>,
    );

    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["All", "Jobs", "People"]);
    expect(screen.queryByRole("button", { name: /Unanswered/ })).not.toBeInTheDocument();
  });

  it("opens a saved thread reply's thread, without asking for a window around it", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    nav.params = { conversationId: DIRECT };
    const asked: HistoryQuery[] = [];
    const record = recordHistory(asked);
    const wrap = (api: ChatApi): ChatApi => ({ ...record(api), saved: async () => ({ data: [{ ...(await replyFrom(api)), saved: true }], next_cursor: null }) });
    renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap}>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: "Saved" }));
    await user.click(await within(await screen.findByRole("list", { name: "Saved messages" })).findByRole("button", { name: /Kiln 2 is booked until 14:00/ }));

    const thread = await screen.findByRole("region", { name: "Thread" });
    expect(await within(thread).findByText("Kiln 2 is booked until 14:00.")).toBeInTheDocument();
    // erp-api answers 404 for an `around` a thread reply: it is never asked.
    expect(asked.some((query) => query.around !== undefined)).toBe(false);
  });

  it("hands a saved thread reply in another conversation over as its thread", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    nav.params = { conversationId: TEAM };
    const handed: { thread?: string; message?: string }[] = [];
    // Stands for the reply's conversation page, which reads the note left for its address.
    function Destination() {
      useArrivalNote(`/chat/${DIRECT}`, (note) => handed.push({ thread: note.chatThread, message: note.chatMessage }));
      return null;
    }
    const wrap = (api: ChatApi): ChatApi => ({ ...api, saved: async () => ({ data: [{ ...(await replyFrom(api)), saved: true }], next_cursor: null }) });
    renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap}>
          <ChatPage />
          <Destination />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: "Saved" }));
    await user.click(await within(await screen.findByRole("list", { name: "Saved messages" })).findByRole("button", { name: /Kiln 2 is booked until 14:00/ }));

    expect(nav.push).toHaveBeenCalledWith(`/chat/${DIRECT}`);
    expect(handed).toEqual([{ thread: THREAD_ROOT, message: undefined }]);
  });

  it("opens a pinned thread reply's thread, without asking for a window around it", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    nav.params = { conversationId: DIRECT };
    const asked: HistoryQuery[] = [];
    const record = recordHistory(asked);
    const wrap = (api: ChatApi): ChatApi => ({ ...record(api), pins: async () => ({ data: [{ ...(await replyFrom(api)), pinned: true }], next_cursor: null }) });
    renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap}>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: /^Pins/ }));
    await user.click(await within(await screen.findByRole("list", { name: "Pinned messages" })).findByRole("button", { name: /Kiln 2 is booked until 14:00/ }));

    const thread = await screen.findByRole("region", { name: "Thread" });
    expect(await within(thread).findByText("Kiln 2 is booked until 14:00.")).toBeInTheDocument();
    expect(asked.some((query) => query.around !== undefined)).toBe(false);
  });

  it("goes back to a pinned message picked a second time", async () => {
    setScreenWidth(1280);
    const user = userEvent.setup();
    nav.params = { conversationId: CHAT_CONVERSATION_IDS.casting };
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    // The seeded pin in Casting floor: "Kiln 2 is free from 14:00 today."
    const pinned = chatMessageId(13);
    const jumpsTo = () => scrollIntoView.mock.contexts.filter((element) => (element as Element).getAttribute("data-message-id") === pinned).length;
    const pickPin = async () => {
      await user.click(await screen.findByRole("button", { name: /^Pins/ }));
      await user.click(await within(await screen.findByRole("list", { name: "Pinned messages" })).findByRole("button", { name: /Kiln 2 is free from 14:00 today/ }));
    };
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );
    await screen.findByRole("heading", { name: "Casting floor" });

    await pickPin();
    await waitFor(() => expect(jumpsTo()).toBe(1));

    // The person scrolled away meanwhile; the same pin again brings the message back into view.
    await pickPin();
    await waitFor(() => expect(jumpsTo()).toBe(2));
  });

  it("words a followed thread's root in the Threads list, never its raw tokens", async () => {
    const user = userEvent.setup();
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      threads: async (unread, cursor) => {
        const page = await api.threads(unread, cursor);
        return {
          ...page,
          data: page.data.map((item) =>
            item.root.id === THREAD_ROOT
              ? { ...item, root: { ...item.root, body: `<@${ANA.id}> asked: <!everyone> look at <#order:${uuid("22222222", 1048)}>`, mentions: [{ user_id: ANA.id, name: ANA.name }] } }
              : item,
          ),
        };
      },
    });
    renderAs(
      STAFF,
      <WithMe>
        <Staff wrap={wrap} totals={{ messages: 1, conversations: 1, threads: 1 }}>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: /Threads/ }));
    const list = await screen.findByRole("list", { name: "Threads" });
    expect(await within(list).findByText("@Ana Ruiz asked: @everyone look at an order")).toBeInTheDocument();
    expect(list.textContent).not.toContain("<@");
    expect(list.textContent).not.toContain("<!everyone>");
  });

  it("moves focus into the thread and back to its replies link with the keyboard on a narrow screen", async () => {
    const user = userEvent.setup();
    nav.params = { conversationId: DIRECT };
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    (await screen.findByRole("button", { name: "3 replies" })).focus();
    await user.keyboard("{Enter}");

    // The conversation that held the button is gone below `lg`; focus is in the thread, not on <body>.
    const thread = await screen.findByRole("region", { name: "Thread" });
    expect(within(thread).getByRole("heading", { name: "Thread" })).toHaveFocus();

    within(thread).getByRole("button", { name: "Close thread" }).focus();
    await user.keyboard("{Enter}");

    const conversation = await screen.findByRole("region", { name: "Conversation" });
    await waitFor(() => expect(within(conversation).getByRole("button", { name: "3 replies" })).toHaveFocus());
  });

  it("puts focus back on Search when the search closes", async () => {
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff>
          <ChatPage />
        </Staff>
      </WithMe>,
    );

    await user.click(await screen.findByRole("button", { name: "Search" }));
    await user.click(await screen.findByRole("button", { name: "Back to chat" }));

    expect(screen.getByRole("button", { name: "Search" })).toHaveFocus();
  });
});
