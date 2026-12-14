import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ANA, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs } from "../../../test/render";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";

import { ChatPage } from "./chat-page";

const nav = vi.hoisted(() => ({ params: {} as { conversationId?: string } }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useParams: () => nav.params,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeEach(() => {
  nav.params = { conversationId: CHAT_CONVERSATION_IDS.casting };
});

type Groups = NonNullable<ChatApi["groups"]>;

/** `wrap` must be a stable function (the tests pass one defined before the render). */
function Staff({ wrap, children }: { wrap?: (api: ChatApi) => ChatApi; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo(() => (wrap ? wrap(staff) : staff), [staff, wrap]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

/** The seeded group "Casting floor", with `over` replacing some of its group routes. */
async function openGroup(over: Partial<Groups> = {}) {
  const wrap = (api: ChatApi): ChatApi => ({ ...api, groups: { ...api.groups!, ...over } });
  renderAs(
    STAFF,
    <Staff wrap={wrap}>
      <ChatPage />
    </Staff>,
  );
  const conversation = await screen.findByRole("region", { name: "Conversation" });
  await within(conversation).findByRole("heading", { level: 2, name: "Casting floor" });
  return conversation;
}

async function choose(conversation: HTMLElement, item: string) {
  const user = userEvent.setup();
  await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
  return user;
}

describe("GroupSettings", () => {
  it("asks before leaving", async () => {
    const leave = vi.fn(async () => {
      throw new Error("not reached");
    });
    const conversation = await openGroup({ leave });
    const user = await choose(conversation, "Leave");

    const dialog = await screen.findByRole("alertdialog", { name: "Leave Casting floor?" });
    expect(leave).not.toHaveBeenCalled();

    // Staying changes nothing.
    await user.click(within(dialog).getByRole("button", { name: "Stay" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(leave).not.toHaveBeenCalled();
  });

  it("leaves after the question is answered, and the group turns read-only", async () => {
    const conversation = await openGroup();
    const user = await choose(conversation, "Leave");

    await user.click(await screen.findByRole("button", { name: "Leave group" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // Read-only: the header no longer offers Leave.
    await user.click(within(conversation).getByRole("button", { name: "More for this conversation" }));
    await screen.findByRole("menuitem", { name: "Rename" });
    expect(screen.queryByRole("menuitem", { name: "Leave" })).not.toBeInTheDocument();
  });

  it("renames the group, with the name's rules said in place", async () => {
    const conversation = await openGroup();
    const user = await choose(conversation, "Rename");

    const field = await screen.findByRole("textbox", { name: "Group name" });
    expect(field).toHaveValue("Casting floor");
    expect(screen.getByRole("button", { name: "Save name" })).toBeDisabled();

    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText("Enter a name for the group.")).toBeInTheDocument();

    await user.type(field, "x".repeat(81));
    await user.click(screen.getByRole("button", { name: "Save name" }));
    expect(await screen.findByText("Use at most 80 characters.")).toBeInTheDocument();

    await user.clear(field);
    await user.type(field, "Kiln crew");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    // The panel is modal on a narrow screen, so the page behind it is hidden from the role queries: read it by text.
    expect(await within(conversation).findByText("Kiln crew")).toBeInTheDocument();
  });

  it("says in place what the server refused when renaming", async () => {
    const conversation = await openGroup({
      rename: async () => {
        throw new Error("refused");
      },
    });
    const user = await choose(conversation, "Rename");

    const field = await screen.findByRole("textbox", { name: "Group name" });
    await user.clear(field);
    await user.type(field, "Kiln crew");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("removes someone only after asking", async () => {
    const remove = vi.fn<(id: string, userId: string) => void>();
    const conversation = await openGroup({
      remove: async (id, userId) => {
        remove(id, userId);
        throw new Error("refused");
      },
    });
    const user = await choose(conversation, "People");

    await user.click(await screen.findByRole("button", { name: /^Remove Ana Ruiz/ }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove Ana Ruiz?" });
    expect(remove).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith(CHAT_CONVERSATION_IDS.casting, ANA.id));
    // The refusal is said in the dialog, which stays.
    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
  });

  it("offers no Remove to someone who may not remove", async () => {
    // erp-api's `can_remove_members` is false for a member who is neither the creator nor a moderator.
    const wrap = (api: ChatApi): ChatApi => ({ ...api, conversation: async (id) => ({ ...(await api.conversation(id)), can_remove_members: false }) });
    renderAs(
      STAFF,
      <Staff wrap={wrap}>
        <ChatPage />
      </Staff>,
    );
    const conversation = await screen.findByRole("region", { name: "Conversation" });
    await within(conversation).findByRole("heading", { level: 2, name: "Casting floor" });
    await choose(conversation, "People");

    expect(await screen.findByText("People in the group (2)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
  });

  it("lists the people and adds staff but not partner people", async () => {
    const added: string[][] = [];
    const conversation = await openGroup({
      add: async (_id, userIds) => {
        added.push(userIds);
        throw new Error("refused");
      },
    });
    const user = await choose(conversation, "People");

    expect(await screen.findByText("People in the group (2)")).toBeInTheDocument();
    // Ana is in already; a partner person can't join.
    expect(await screen.findByRole("button", { name: /^Ana Ruiz/ })).toBeDisabled();
    expect(await screen.findByRole("button", { name: /^Nora/ })).toBeDisabled();

    await user.click(await screen.findByRole("button", { name: /^Kai/ }));
    await user.click(screen.getByRole("button", { name: "Add Kai" }));

    await waitFor(() => expect(added).toHaveLength(1));
    expect(added[0]).toHaveLength(1);
  });
});
