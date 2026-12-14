import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";
import type { ChatConversation } from "@/lib/chat/types";

import { ConversationList } from "./conversation-list";

/** The staff area's chat, with `conversations` replaced when given. */
function Staff({
  rows,
  edit,
  children,
}: {
  rows?: ChatConversation[];
  /** Changes the rows the fake api answers with. */
  edit?: (row: ChatConversation) => ChatConversation;
  children: ReactNode;
}) {
  const staff = useStaffChatApi();
  const api = useMemo<ChatApi>(() => {
    if (rows) return { ...staff, conversations: async () => ({ data: rows, next_cursor: null }) };
    if (edit) {
      return {
        ...staff,
        conversations: async (query, cursor) => {
          const page = await staff.conversations(query, cursor);
          return { ...page, data: page.data.map(edit) };
        },
      };
    }
    return staff;
  }, [staff, rows, edit]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

const ALL = { tab: "all" } as const;

/** Defined once so `Staff` keeps the same api between renders. */
const readOnly = (row: ChatConversation): ChatConversation =>
  row.partner?.name === "Northcast Foundry" ? { ...row, read_only: true, read_only_reason: "job_ended" } : row;

describe("ConversationList", () => {
  it("names a row with its unread count", async () => {
    renderAs(
      STAFF,
      <Staff>
        <ConversationList query={ALL} selectedId={null} onSelect={vi.fn()} />
      </Staff>,
    );

    // The seeded Northcast room has two messages staff haven't read.
    const row = await screen.findByRole("link", { name: /Northcast Foundry/ });
    expect(row).toHaveAccessibleName(/2 unread/);
    expect(row).toHaveAttribute("href", expect.stringMatching(/^\/chat\/[0-9a-f-]+$/));
  });

  it("moves with the arrow keys", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <Staff>
        <ConversationList query={ALL} selectedId={null} onSelect={onSelect} />
      </Staff>,
    );

    await screen.findAllByRole("link");
    const links = screen.getAllByRole("link");
    expect(links.length).toBeGreaterThan(1);
    links[0]!.focus();
    await user.keyboard("{ArrowDown}");
    expect(links[1]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(links[0]).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ id: expect.any(String) });
  });

  it("shows Read only with words", async () => {
    renderAs(
      STAFF,
      <Staff edit={readOnly}>
        <ConversationList query={ALL} selectedId={null} onSelect={vi.fn()} />
      </Staff>,
    );

    const row = await screen.findByRole("link", { name: /Northcast Foundry/ });
    expect(within(row).getByText("Read only")).toBeInTheDocument();
    expect(row).toHaveAccessibleName(/read only/);
  });

  it("shows the empty state with New message on All", async () => {
    const onNewMessage = vi.fn();
    const user = userEvent.setup();
    renderAs(
      STAFF,
      <Staff rows={[]}>
        <ConversationList query={ALL} selectedId={null} onSelect={vi.fn()} onNewMessage={onNewMessage} />
      </Staff>,
    );

    expect(await screen.findByText("Nothing here yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New message" }));
    expect(onNewMessage).toHaveBeenCalledTimes(1);
  });

  it("has no New message on another tab", async () => {
    renderAs(
      STAFF,
      <Staff rows={[]}>
        <ConversationList query={{ tab: "groups" }} selectedId={null} onSelect={vi.fn()} onNewMessage={vi.fn()} />
      </Staff>,
    );

    expect(await screen.findByText("Nothing here yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New message" })).not.toBeInTheDocument();
  });
});
