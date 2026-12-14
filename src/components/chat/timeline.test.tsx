import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useMemo, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { chatKeys } from "@/lib/chat/keys";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import { useConversation } from "@/lib/chat/queries";
import type { ChatHistoryPage, ChatMessage } from "@/lib/chat/types";

import { Timeline } from "./timeline";

// A message's "Reply in thread" can move to the full page, so each message reads the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const TEAM = CHAT_CONVERSATION_IDS.team;
const ANA = { id: "00000000-0000-4000-8000-00000000000b", kind: "staff", name: "Ana", active: true, online: true, last_seen_at: null };

/** Message `n` of a conversation: ids and times count up with `n`, as erp-api's do. */
function message(n: number): ChatMessage {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    conversation_id: TEAM,
    kind: "user",
    author: ANA,
    body: `message ${n}`,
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
    client_message_id: null,
    edited_at: null,
    deleted_at: null,
    created_at: new Date(Date.UTC(2026, 11, 13, 8, n)).toISOString(),
  } as ChatMessage;
}

/** A fake `history` over messages 1..count that answers the way erp-api does, whatever the conversation. */
function historyOf(count: number, firstUnread: number | null) {
  const all = Array.from({ length: count }, (_, i) => message(i + 1));
  const first_unread_message_id = firstUnread === null ? null : message(firstUnread).id;
  return vi.fn(async (_id: string, query: { around?: string; after?: string; before?: string; cursor?: string }): Promise<ChatHistoryPage> => {
    if (query.around) {
      const at = all.findIndex((item) => item.id === query.around);
      return { data: all.slice(Math.max(0, at - 15), at + 16), next_cursor: null, first_unread_message_id };
    }
    if (query.before) {
      // Older than `before`, newest first.
      const older = all.filter((item) => item.id < query.before!).toReversed();
      return { data: older.slice(0, 30), next_cursor: older.length > 30 ? "older" : null, first_unread_message_id };
    }
    // The newest 30, newest first, with a cursor while older ones remain.
    const newest = all.slice(-30).toReversed();
    return { data: newest, next_cursor: count > 30 ? "older" : null, first_unread_message_id };
  });
}

function Staff({ over, children }: { over: Partial<ChatApi>; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => ({ ...staff, ...over }), [staff, over]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function Open() {
  const { api } = useChat();
  const conversation = useConversation(api, TEAM);
  return conversation.data ? <Timeline conversation={conversation.data} mode="page" /> : null;
}

function show(over: Partial<ChatApi>) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff over={over}>
        <Open />
      </Staff>
    </WithMe>,
  );
}

/** jsdom has no layout: give the message list a height and a place in it. */
function scrollTo(top: number) {
  const scroller = screen.getByRole("region", { name: "Messages" });
  Object.defineProperties(scroller, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 200, configurable: true },
    scrollTop: { value: top, configurable: true, writable: true },
  });
  fireEvent.scroll(scroller);
}

afterEach(() => vi.restoreAllMocks());

describe("Timeline", () => {
  it("opens at the first unread with around when it isn't on the first page", async () => {
    const history = historyOf(60, 5);
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");

    show({ history });

    expect(await screen.findByText("message 5")).toBeInTheDocument();
    expect(history).toHaveBeenCalledWith(TEAM, { around: message(5).id });
    const line = screen.getByLabelText("New messages");
    expect(scrollIntoView.mock.contexts).toContain(line);
    // A window that hasn't reached the newest message says so.
    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeInTheDocument();
  });

  it("pages back from an anchored window with before", async () => {
    const history = historyOf(60, 20);
    show({ history });
    // The window around message 20 holds 5 to 36; 1 to 4 are older.
    await screen.findByText("message 20");
    expect(screen.queryByText("message 4")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));

    const four = await screen.findByText("message 4");
    expect(history).toHaveBeenCalledWith(TEAM, { before: message(5).id });
    // Oldest first: 4 sits above 5.
    expect(four.compareDocumentPosition(screen.getByText("message 5")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens at the bottom with no New line when everything is read", async () => {
    show({ history: historyOf(5, null) });

    expect(await screen.findByText("message 5")).toBeInTheDocument();
    expect(screen.queryByLabelText("New messages")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
  });

  it("shows Jump to latest when scrolled up", async () => {
    show({ history: historyOf(5, null) });
    await screen.findByText("message 5");
    expect(screen.queryByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();

    scrollTo(100);

    expect(await screen.findByRole("button", { name: "Jump to latest" })).toBeInTheDocument();
  });

  it("marks read once when scrolled to the newest in a visible tab", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const read = vi.fn(async () => {});

    show({ history: historyOf(5, null), read });
    await screen.findByText("message 5");

    await waitFor(() => expect(read).toHaveBeenCalledWith(TEAM, message(5).id));
    // Scrolling about at the bottom doesn't post the same message again.
    scrollTo(800);
    scrollTo(800);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not mark read when it opens at a New line far above the bottom, until scrolled down", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    // A tall list in a short region: opening at the New line near the top leaves the newest message out of view.
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(2000);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(400);
    const read = vi.fn(async () => {});

    show({ history: historyOf(25, 3), read });
    await screen.findByText("message 25");
    expect(screen.getByLabelText("New messages")).toBeInTheDocument();
    // Give a mark that would wrongly be sent its chance (and the throttle its second).
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeInTheDocument();

    scrollTo(800);

    await waitFor(() => expect(read).toHaveBeenCalledWith(TEAM, message(25).id));
  });

  it("does not mark read in a hidden tab", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const read = vi.fn(async () => {});

    show({ history: historyOf(5, null), read });
    await screen.findByText("message 5");

    expect(read).not.toHaveBeenCalled();
  });

  it("does not refetch the history on a timer or when the tab regains focus", async () => {
    const { client } = show({ history: historyOf(5, null) });
    await screen.findByText("message 5");

    const options = client.getQueryCache().find({ queryKey: chatKeys("staff").history(TEAM), exact: true })?.observers[0]?.options;

    expect(options?.refetchInterval).toBe(false);
    expect(options?.refetchOnWindowFocus).toBe(false);
  });
});
