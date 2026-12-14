import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";
import type { ChatConversation } from "@/lib/chat/types";

import { NewMessageSheet } from "./new-message-sheet";

/** `wrap` must be a stable function (the tests pass one defined outside the render). */
function Staff({ wrap, children }: { wrap?: (api: ChatApi) => ChatApi; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo(() => (wrap ? wrap(staff) : staff), [staff, wrap]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function Partner({ children }: { children: ReactNode }) {
  return <ChatProvider api={usePartnerChatApi(NORTHCAST_ID)}>{children}</ChatProvider>;
}

function showStaff(onOpen: (conversation: ChatConversation) => void, wrap?: (api: ChatApi) => ChatApi, onClose: () => void = () => {}) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff wrap={wrap}>
        <NewMessageSheet open onClose={onClose} onOpen={onOpen} />
      </Staff>
    </WithMe>,
  );
}

const person = (name: string) => screen.findByRole("button", { name: new RegExp(`^${name}`) });

/** Kai is written as inactive; everything else is the fake's answer. */
const withInactiveKai = (api: ChatApi): ChatApi => ({
  ...api,
  people: async (q, cursor) => {
    const page = await api.people(q, cursor);
    return { ...page, data: page.data.map((item) => (item.name === "Kai" ? { ...item, active: false } : item)) };
  },
});

describe("NewMessageSheet", () => {
  it("opens an existing direct conversation for one person", async () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    showStaff(onOpen, undefined, onClose);

    await user.click(await person("Ana Ruiz"));
    await user.click(await screen.findByRole("button", { name: "Message Ana Ruiz" }));

    // The seeded conversation between the owner and Ana, not a second one.
    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({ id: CHAT_CONVERSATION_IDS.direct, kind: "direct" });
    expect(onClose).toHaveBeenCalled();
  });

  it("needs a name for a group", async () => {
    const created: { title: string; memberIds: string[] }[] = [];
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      groups: {
        ...api.groups!,
        create: (title, memberIds) => {
          created.push({ title, memberIds });
          return api.groups!.create(title, memberIds);
        },
      },
    });
    const onOpen = vi.fn();
    const user = userEvent.setup();
    showStaff(onOpen, wrap);

    await user.click(await person("Ana Ruiz"));
    await user.click(await person("Kai"));
    await user.click(await screen.findByRole("button", { name: "Create group" }));

    expect(await screen.findByText("Enter a name for the group.")).toBeInTheDocument();
    expect(created).toHaveLength(0);

    await user.type(screen.getByRole("textbox", { name: "Group name" }), "Kiln crew");
    await user.click(screen.getByRole("button", { name: "Create group" }));

    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect(created).toHaveLength(1);
    expect(created[0]?.title).toBe("Kiln crew");
    expect(created[0]?.memberIds).toHaveLength(2);
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({ kind: "group", title: "Kiln crew" });
  });

  it("can't pick an inactive person", async () => {
    const user = userEvent.setup();
    showStaff(vi.fn(), withInactiveKai);

    const kai = await person("Kai");
    expect(kai).toBeDisabled();
    expect(kai).toHaveTextContent("Inactive");

    await user.click(kai);
    expect(screen.queryByRole("button", { name: "Message Kai" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create group" })).not.toBeInTheDocument();
  });

  it("doesn't offer partner people for a group", async () => {
    const user = userEvent.setup();
    showStaff(vi.fn());

    await user.click(await person("Ana Ruiz"));

    const nora = await person("Nora");
    expect(nora).toBeDisabled();
    expect(nora).toHaveTextContent("Can't join a group");

    // Nor once there are two staff in the group.
    await user.click(await person("Kai"));
    expect(await person("Nora")).toBeDisabled();
  });

  it("messages a partner person on their own", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    showStaff(onOpen);

    await user.click(await person("Nora"));
    await user.click(await screen.findByRole("button", { name: "Message Nora" }));

    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({ kind: "direct" });
  });

  it("says to type when the server has more people than one page, and asks with what was typed", async () => {
    const asked: (string | undefined)[] = [];
    // erp-api answers one page ordered by id; here there is more behind it until a name is typed.
    const withMore = (api: ChatApi): ChatApi => ({
      ...api,
      people: async (q, cursor) => {
        asked.push(q);
        const page = await api.people(q, cursor);
        return { ...page, next_cursor: q ? null : "more" };
      },
    });
    const user = userEvent.setup();
    showStaff(vi.fn(), withMore);

    expect(await screen.findByText("Type to find more")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "To" }), "Kai");

    await waitFor(() => expect(asked).toContain("Kai"));
    expect(await person("Kai")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Type to find more")).not.toBeInTheDocument());
  });

  it("starts a direct conversation at once for a partner, with no group", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderAs(
      PARTNER,
      <WithMe>
        <Partner>
          <NewMessageSheet open onClose={() => {}} onOpen={onOpen} />
        </Partner>
      </WithMe>,
    );

    await user.click(await person("Dana"));

    await waitFor(() => expect(onOpen).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Create group" })).not.toBeInTheDocument();
  });
});
