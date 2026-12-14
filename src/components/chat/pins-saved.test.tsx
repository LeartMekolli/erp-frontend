import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { chatMessageId, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";
import type { ChatMessage } from "@/lib/chat/types";

import { PinsSheet } from "./pins-sheet";
import { SavedSheet } from "./saved-sheet";

const CASTING = CHAT_CONVERSATION_IDS.casting;
const TEAM = CHAT_CONVERSATION_IDS.team;
const ANA = { id: "55555555-0000-4000-8000-000000000001", kind: "staff" as const, name: "Ana Ruiz", active: true, online: false, last_seen_at: null };

function Staff({ over, children }: { over: Partial<ChatApi>; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => ({ ...staff, ...over }), [staff, over]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function show(over: Partial<ChatApi>, children: ReactNode) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff over={over}>{children}</Staff>
    </WithMe>,
  );
}

/** A message as the server answers it. */
function message(n: number, conversationId: string, body: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: chatMessageId(n),
    conversation_id: conversationId,
    kind: "user",
    author: ANA,
    body,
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
    created_at: new Date().toISOString(),
    ...extra,
  } as ChatMessage;
}

describe("PinsSheet", () => {
  it("lists pins newest first and jumps to one", async () => {
    const newest = message(90, CASTING, "Casting starts at 09:00.", { pinned: true });
    const older = message(91, CASTING, "Kiln 2 is free from 14:00 today.", { pinned: true });
    const over: Partial<ChatApi> = { pins: async () => ({ data: [newest, older], next_cursor: null }) };
    const onOpenMessage = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    show(over, <PinsSheet open conversationId={CASTING} onClose={onClose} onOpenMessage={onOpenMessage} />);

    const list = await screen.findByRole("list", { name: "Pinned messages" });
    const rows = within(list).getAllByRole("button");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Casting starts at 09:00.");
    expect(rows[1]).toHaveTextContent("Kiln 2 is free from 14:00 today.");

    await user.click(rows[1]!);
    // The whole message, so the page can tell a thread reply (which opens its thread) from a timeline message.
    expect(onOpenMessage).toHaveBeenCalledWith(expect.objectContaining({ id: older.id, thread_root_id: null }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says in words when nothing is pinned", async () => {
    show({ pins: async () => ({ data: [], next_cursor: null }) }, <PinsSheet open conversationId={CASTING} onClose={() => {}} onOpenMessage={() => {}} />);
    expect(await screen.findByText(/Nothing is pinned in this conversation yet/)).toBeInTheDocument();
  });
});

describe("SavedSheet", () => {
  it("lists saved messages and removes one", async () => {
    const kept = [
      message(92, CASTING, "Check the kiln log before Friday.", { saved: true }),
      message(93, TEAM, "The courier collects at noon.", { saved: true }),
    ];
    const over: Partial<ChatApi> = {
      saved: async () => ({ data: [...kept], next_cursor: null }),
      save: async (messageId, on) => {
        if (on) return;
        kept.splice(
          kept.findIndex((item) => item.id === messageId),
          1,
        );
      },
    };
    const user = userEvent.setup();
    show(over, <SavedSheet open onClose={() => {}} onOpenMessage={() => {}} />);

    const list = await screen.findByRole("list", { name: "Saved messages" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    // Each one says which conversation it is in (read from the seeded conversations).
    expect(await within(list).findByText(/in Casting floor/)).toBeInTheDocument();

    await user.click(within(list).getAllByRole("button", { name: /^Remove the message from Ana Ruiz from saved$/ })[0]!);

    // The removed row goes once the list is read again, however long that takes; the other one stays. (Not
    // `waitForElementToBeRemoved`: it throws when the row is already gone, which would race the other way.)
    await waitFor(() => expect(screen.queryByText(/Check the kiln log/)).not.toBeInTheDocument());
    expect(screen.getByText(/The courier collects at noon/)).toBeInTheDocument();
  });

  it("opens a saved message in its conversation", async () => {
    const saved = message(94, CASTING, "Check the kiln log before Friday.", { saved: true });
    const onOpenMessage = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    show({ saved: async () => ({ data: [saved], next_cursor: null }) }, <SavedSheet open onClose={onClose} onOpenMessage={onOpenMessage} />);

    await user.click(await screen.findByRole("button", { name: /Check the kiln log/ }));

    expect(onOpenMessage).toHaveBeenCalledWith(expect.objectContaining({ id: saved.id, conversation_id: CASTING }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says in words when nothing is saved", async () => {
    show({ saved: async () => ({ data: [], next_cursor: null }) }, <SavedSheet open onClose={() => {}} onOpenMessage={() => {}} />);
    expect(await screen.findByText(/You haven't saved any messages yet/)).toBeInTheDocument();
  });
});
