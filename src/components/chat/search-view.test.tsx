import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { chatMessageId, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "../../../test/fake-erp-api/seed";
import { renderAs, WithMe } from "../../../test/render";
import { usePartnerChatApi } from "@/lib/chat-api/partner";
import { useStaffChatApi } from "@/lib/chat-api/staff";
import type { ChatApi, ConversationQuery, SearchQuery } from "@/lib/chat/chat-api";
import { ChatProvider } from "@/lib/chat/provider";
import { resetArrivalNotes, useArrivalNote } from "@/lib/navigation/arrival-note";

import { SearchView, snippetParts } from "./search-view";

const nav = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
}));

beforeEach(() => nav.push.mockClear());
afterEach(resetArrivalNotes);

/** The seeded partner room, where the foundry writes about porosity (message 5). */
const ROOM = CHAT_CONVERSATION_IDS.northcast;
const POROSITY = chatMessageId(5);

/** `wrap` must be a stable function (the tests pass one defined outside the render). */
function Staff({ wrap, children }: { wrap?: (api: ChatApi) => ChatApi; children: ReactNode }) {
  const staff = useStaffChatApi();
  const api = useMemo(() => (wrap ? wrap(staff) : staff), [staff, wrap]);
  return <ChatProvider api={api}>{children}</ChatProvider>;
}

function Partner({ children }: { children: ReactNode }) {
  return <ChatProvider api={usePartnerChatApi(NORTHCAST_ID)}>{children}</ChatProvider>;
}

function showStaff(wrap?: (api: ChatApi) => ChatApi, extra: ReactNode = null) {
  return renderAs(
    STAFF,
    <WithMe>
      <Staff wrap={wrap}>
        <SearchView onClose={() => {}} />
        {extra}
      </Staff>
    </WithMe>,
  );
}

/** The words of a filter's choices, read from the list on screen now. */
function optionsOf(name: string): (string | null)[] {
  return within(screen.getByRole("combobox", { name }))
    .getAllByRole("option")
    .map((option) => option.textContent);
}

describe("snippetParts", () => {
  it("splits on << and >> and keeps everything else as text", () => {
    expect(snippetParts("a <<b>> c <<d>>")).toEqual([
      { text: "a ", marked: false },
      { text: "b", marked: true },
      { text: " c ", marked: false },
      { text: "d", marked: true },
    ]);
    expect(snippetParts("no marks")).toEqual([{ text: "no marks", marked: false }]);
    expect(snippetParts("open <<rest")).toEqual([
      { text: "open ", marked: false },
      { text: "rest", marked: true },
    ]);
  });
});

describe("SearchView", () => {
  it("marks the matches from << and >> without HTML", async () => {
    // The server's snippet, with markup in the message itself.
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      search: async (query, cursor) => {
        const page = await api.search(query, cursor);
        return { ...page, data: page.data.map((hit) => ({ ...hit, snippet: "A band with <<porosity>> <b>bold</b>" })) };
      },
    });
    showStaff(wrap);

    // WithMe shows the view once the signed-in person has loaded.
    await userEvent.type(await screen.findByRole("searchbox", { name: "Search messages" }), "porosity");
    const results = await screen.findByRole("list", { name: "Results" });

    const marks = results.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent("porosity");
    // The tag stays words: nothing became an element.
    expect(results.querySelector("b")).toBeNull();
    expect(results).toHaveTextContent("<b>bold</b>");
  });

  it("shows a hit's snippet in words, as erp-api cuts it from the text the reader sees", async () => {
    showStaff();

    // Ana's reply in the Casting floor thread mentions the owner (Dana): the snippet names her, never the token.
    const box = await screen.findByRole("searchbox", { name: "Search messages" });
    await userEvent.type(box, "batch");
    const results = () => screen.getByRole("list", { name: "Results" });
    await waitFor(() => expect(results()).toHaveTextContent("@Dana can you move the tree batch to kiln 2?"));
    expect(results().querySelector("mark")).toHaveTextContent("batch");
    expect(results().textContent).not.toContain("<@");

    // The team's message names order #1048 as a token: staff who may read orders get its number.
    await userEvent.clear(box);
    await userEvent.type(box, "matte");
    await waitFor(() => expect(results()).toHaveTextContent("stay matte on #1048."));
    expect(results().textContent).not.toContain("<#order");
  });

  it("asks the server for the people of the From filter, and says to type when it has more", async () => {
    const asked: (string | undefined)[] = [];
    // One page with more behind it until a name is typed.
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      people: async (q, cursor) => {
        asked.push(q);
        const page = await api.people(q, cursor);
        return { ...page, next_cursor: q ? null : "more" };
      },
    });
    const user = userEvent.setup();
    showStaff(wrap);

    expect(await screen.findByText("Type to find more")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "From" }), "Ruiz");

    // Read afresh each time: the list is replaced when the typed name's answer comes.
    await waitFor(() => expect(optionsOf("Matching people")).toEqual(["Anyone", "Ana Ruiz"]));
    expect(asked).toContain("Ruiz");
    expect(screen.queryByText("Type to find more")).not.toBeInTheDocument();
  });

  it("finds a conversation for the filter with what was typed, and searches in it", async () => {
    const asked: ConversationQuery[] = [];
    const searched: SearchQuery[] = [];
    const wrap = (api: ChatApi): ChatApi => ({
      ...api,
      conversations: (query, cursor) => {
        asked.push(query);
        return api.conversations(query, cursor);
      },
      search: (query, cursor) => {
        searched.push(query);
        return api.search(query, cursor);
      },
    });
    const user = userEvent.setup();
    showStaff(wrap);

    await user.type(await screen.findByRole("searchbox", { name: "Conversation" }), "Casting");
    await waitFor(() => expect(optionsOf("Matching conversations")).toEqual(["Any conversation", "Casting floor"]));
    // The server is asked with `q`, never read whole.
    expect(asked).toContainEqual({ tab: "all", q: "Casting" });

    await user.selectOptions(screen.getByRole("combobox", { name: "Matching conversations" }), "Casting floor");
    await user.type(screen.getByRole("searchbox", { name: "Search messages" }), "kiln");

    await waitFor(() => expect(searched).toContainEqual(expect.objectContaining({ q: "kiln", conversationId: CHAT_CONVERSATION_IDS.casting })));
  });

  it("opens a result at its message", async () => {
    const handed: (string | undefined)[] = [];
    // Stands for the conversation's page, which reads the note left for its address.
    function Destination() {
      useArrivalNote(`/chat/${ROOM}`, (note) => handed.push(note.chatMessage));
      return null;
    }
    showStaff(undefined, <Destination />);

    await userEvent.type(await screen.findByRole("searchbox", { name: "Search messages" }), "porosity");
    const results = await screen.findByRole("list", { name: "Results" });
    // Where it was said: who, and in which conversation.
    expect(within(results).getByText(/Nora in Northcast Foundry/)).toBeInTheDocument();
    await userEvent.click(within(results).getByRole("button"));

    expect(nav.push).toHaveBeenCalledWith(`/chat/${ROOM}`);
    expect(handed).toEqual([POROSITY]);
  });

  it("has no order filter for partners", async () => {
    renderAs(
      PARTNER,
      <WithMe>
        <Partner>
          <SearchView onClose={() => {}} />
        </Partner>
      </WithMe>,
    );

    expect(await screen.findByLabelText("From")).toBeInTheDocument();
    expect(screen.queryByLabelText("Order")).not.toBeInTheDocument();
  });

  it("offers the order filter to staff", async () => {
    showStaff();

    expect(await screen.findByLabelText("Order")).toBeInTheDocument();
  });
});
