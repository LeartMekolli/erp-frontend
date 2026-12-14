import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { chatKeys } from "@/lib/chat/keys";
import { ChatProvider, useChat } from "@/lib/chat/provider";
import { useHistory } from "@/lib/chat/queries";
import type { ChatMessage } from "@/lib/chat/types";

import { MessageItem } from "./message-item";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const TEAM = CHAT_CONVERSATION_IDS.team;
const ME = { id: STAFF.id, kind: "staff" as const, name: "Dana", active: true, online: true, last_seen_at: null };
const ANA = { id: "00000000-0000-4000-8000-00000000000b", kind: "staff" as const, name: "Ana", active: true, online: true, last_seen_at: null };

function message(over: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    conversation_id: TEAM,
    kind: "user",
    author: ANA,
    body: "Polish stays matte",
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
    created_at: "2026-12-13T08:00:00.000Z",
    ...over,
  } as ChatMessage;
}

function Staff({ over, children }: { over: Partial<ChatApi>; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => ({ ...staff, ...over }), [staff, over]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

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

/** The first message of the cached history, so what an action writes into the cache is what shows. */
function Live({ mode }: { mode: "panel" | "page" }) {
  const { api } = useChat();
  const { messages } = useHistory(api, TEAM);
  const [first] = messages;
  return first ? <MessageItem message={first} joined={false} mode={mode} onReply={() => {}} onOpenThread={() => {}} isLastOwn={false} /> : null;
}

function show(shown: ChatMessage, over: Partial<ChatApi> = {}, mode: "panel" | "page" = "page") {
  const history: ChatApi["history"] = async () => ({ data: [shown], next_cursor: null, first_unread_message_id: null });
  const apiOver = { history, ...over };
  return renderAs(
    STAFF,
    <WithMe>
      <Staff over={apiOver}>
        <Live mode={mode} />
      </Staff>
    </WithMe>,
  );
}

describe("MessageItem", () => {
  it("shows Message deleted for a deleted message", async () => {
    show(message({ body: "", deleted_at: "2026-12-13T09:00:00.000Z" }));

    expect(await screen.findByText("Message deleted")).toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  });

  it("toggles my reaction with aria-pressed", async () => {
    const react = vi.fn(async () => {});
    show(message({ reactions: [{ emoji: "👍", count: 1, mine: false, user_ids: [ANA.id] }] }), { react });
    const user = userEvent.setup();

    const pill = await screen.findByRole("button", { name: "👍 1" });
    expect(pill).toHaveAttribute("aria-pressed", "false");

    await user.click(pill);

    expect(react).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000001", "👍", true);
    const pressed = await screen.findByRole("button", { name: "👍 2" });
    expect(pressed).toHaveAttribute("aria-pressed", "true");

    await user.click(pressed);

    expect(react).toHaveBeenLastCalledWith("00000000-0000-4000-8000-000000000001", "👍", false);
    expect(await screen.findByRole("button", { name: "👍 1" })).toHaveAttribute("aria-pressed", "false");
  });

  it("edits in place and shows (edited)", async () => {
    const mine = message({ author: ME });
    const edit = vi.fn(async (_id: string, body: string) => ({ ...mine, body, edited_at: "2026-12-13T08:05:00.000Z" }));
    show(mine, { edit });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const box = screen.getByRole("textbox", { name: "Edit message" });
    await user.clear(box);
    await user.type(box, "Polish goes glossy{Enter}");

    expect(edit).toHaveBeenCalledWith(mine.id, "Polish goes glossy");
    expect(await screen.findByText("Polish goes glossy")).toBeInTheDocument();
    expect(screen.getByText("(edited)")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Edit message" })).not.toBeInTheDocument();
  });

  it("edits with names in the box and sends the mention's token back", async () => {
    const mine = message({
      author: ME,
      body: `<@${ANA.id}> polish stays matte`,
      mentions: [{ user_id: ANA.id, name: "Ana" }],
    });
    const edit = vi.fn(async (_id: string, body: string) => ({ ...mine, body, edited_at: "2026-12-13T08:05:00.000Z" }));
    show(mine, { edit });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const box = screen.getByRole("textbox", { name: "Edit message" });
    expect(box).toHaveValue("@Ana polish stays matte");

    await user.clear(box);
    await user.type(box, "@Ana polish stays matte, please{Enter}");

    expect(edit).toHaveBeenCalledWith(mine.id, `<@${ANA.id}> polish stays matte, please`);
  });

  it("closes the panel when an order link in a message is followed", async () => {
    const orderId = "00000000-0000-4000-8000-0000000000f1";
    const withOrder = message({ body: `see <#order:${orderId}>`, references: [{ type: "order", id: orderId, number: 1042 }] });
    const history: ChatApi["history"] = async () => ({ data: [withOrder], next_cursor: null, first_unread_message_id: null });
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <WithMe>
        <Staff over={{ history }}>
          <PanelState />
          <Live mode="panel" />
        </Staff>
      </WithMe>,
    );
    await user.click(await screen.findByRole("button", { name: "Open the panel" }));
    expect(screen.getByText("Panel open")).toBeInTheDocument();

    const link = await screen.findByRole("link", { name: "#1042" });
    expect(link).toHaveAttribute("href", `/orders/${orderId}`);
    // jsdom can't navigate: the click only runs what the link does on the way.
    link.addEventListener("click", (event) => event.preventDefault());
    await user.click(link);

    expect(screen.getByText("Panel closed")).toBeInTheDocument();
  });

  it("asks for a picture's link once, not on the minute's refresh or on focus", async () => {
    const attachmentUrl = vi.fn(async () => "https://files.example.test/ring.png");
    const withPicture = message({ attachments: [{ file_version_id: "00000000-0000-4000-8000-0000000000e1", name: "ring.png", content_type: "image/png", size: 2048 }] });
    const { client } = show(withPicture, { attachmentUrl });

    expect(await screen.findByRole("img", { name: "ring.png" })).toBeInTheDocument();
    const key = [...chatKeys("staff").all, "attachment", withPicture.id, "00000000-0000-4000-8000-0000000000e1"];
    const options = client.getQueryCache().find({ queryKey: key, exact: true })?.observers[0]?.options;
    expect(options?.refetchInterval).toBe(false);
    expect(options?.refetchOnWindowFocus).toBe(false);
    expect(attachmentUrl).toHaveBeenCalledTimes(1);
  });

  it("leaves the text alone when Esc cancels an edit", async () => {
    const mine = message({ author: ME });
    const edit = vi.fn();
    show(mine, { edit });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    await user.type(screen.getByRole("textbox", { name: "Edit message" }), " changed{Escape}");

    expect(edit).not.toHaveBeenCalled();
    expect(screen.getByText("Polish stays matte")).toBeInTheDocument();
  });

  it("asks before deleting", async () => {
    const mine = message({ author: ME });
    const remove = vi.fn(async () => {});
    show(mine, { remove });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));

    expect(screen.getByRole("dialog", { name: "Delete this message?" })).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(remove).toHaveBeenCalledWith(mine.id);
    await waitFor(() => expect(screen.getByText("Message deleted")).toBeInTheDocument());
  });

  it("offers delete on another's message only with moderate", async () => {
    const staff = renderMenuOf({ can: { inbox: false, moderate: false, groups: true, follow: true, orderLinks: true } });
    await staff.open();
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("offers delete on another's message with moderate in an order conversation", async () => {
    const withModerate = renderMenuOf({ can: { inbox: false, moderate: true, groups: true, follow: true, orderLinks: true } });
    await withModerate.open();
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
  });

  it("hides pin in the panel", async () => {
    const panel = renderMenuOf({}, "panel");
    await panel.open();
    expect(screen.getByRole("menuitem", { name: "Copy link" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Pin" })).not.toBeInTheDocument();
  });

  it("offers pin on the page", async () => {
    const page = renderMenuOf({}, "page");
    await page.open();
    expect(screen.getByRole("menuitem", { name: "Pin" })).toBeInTheDocument();
  });
});

/** Another person's message with its More menu's api changed by `over`; `open` opens the menu. */
function renderMenuOf(over: Partial<ChatApi>, mode: "panel" | "page" = "page") {
  show(message(), over, mode);
  const user = userEvent.setup();
  return {
    async open() {
      await user.click(await screen.findByRole("button", { name: "More" }));
      await screen.findByRole("menu");
    },
  };
}
