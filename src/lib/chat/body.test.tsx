import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MessageBody, parseBody } from "./body";
import type { ChatMessage } from "./types";

const ME = "00000000-0000-4000-8000-00000000000a";
const ANA = "00000000-0000-4000-8000-00000000000b";
const ORDER = "00000000-0000-4000-8000-0000000000d1";

function message(body: string, overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    conversation_id: "00000000-0000-4000-8000-0000000000c1",
    kind: "user",
    author: null,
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
    created_at: "2026-12-13T10:00:00.000Z",
    ...overrides,
  } as ChatMessage;
}

function show(body: string, overrides: Partial<ChatMessage> = {}, orderHref: ((id: string) => string) | null = null) {
  return render(<MessageBody message={message(body, overrides)} meId={ME} orderHref={orderHref} />);
}

describe("MessageBody", () => {
  it("renders bold, italic, code and lists", () => {
    const { container } = show("**strong** and _slanted_ and *also* and `code`\n\n- one\n- two\n\n1. first\n2. second\n\n```\nlet a = 1;\n```");
    expect(container.querySelector("strong")?.textContent).toBe("strong");
    expect(Array.from(container.querySelectorAll("em")).map((e) => e.textContent)).toEqual(["slanted", "also"]);
    expect(container.querySelector("p code")?.textContent).toBe("code");
    expect(Array.from(container.querySelectorAll("ul li")).map((e) => e.textContent)).toEqual(["one", "two"]);
    expect(Array.from(container.querySelectorAll("ol li")).map((e) => e.textContent)).toEqual(["first", "second"]);
    expect(container.querySelector("pre")?.textContent).toBe("let a = 1;");
  });

  it("turns a URL into a link opening in a new tab with noopener noreferrer", () => {
    show("See https://example.com/a?b=1, then (http://example.org).");
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["https://example.com/a?b=1", "http://example.org"]);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(document.body.textContent).toBe("See https://example.com/a?b=1, then (http://example.org).");
  });

  it("does not link other schemes", () => {
    show("javascript:alert(1) and ftp://example.com");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows a mention of me in violet", () => {
    show(`<@${ME}> and <@${ANA}> and <@00000000-0000-4000-8000-0000000000ff>`, {
      mentions: [
        { user_id: ME, name: "Ben" },
        { user_id: ANA, name: "Ana" },
      ],
    });
    expect(screen.getByText("@Ben")).toHaveClass("bg-violet");
    expect(screen.getByText("@Ana")).toHaveClass("bg-lilac");
    expect(screen.getByText("@someone")).toHaveClass("bg-lilac");
  });

  it("shows @everyone as a chip", () => {
    show("<!everyone> heads up");
    expect(screen.getByText("@everyone")).toBeInTheDocument();
  });

  it('renders <#order> as "an order" for a partner', () => {
    show("About <#order> please");
    expect(document.body.textContent).toBe("About an order please");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("links an order reference with a number when an address is given", () => {
    show(`Check <#order:${ORDER}>`, { references: [{ type: "order", id: ORDER, number: 1042 }] }, (id) => `/orders/${id}`);
    expect(screen.getByRole("link", { name: "#1042" })).toHaveAttribute("href", `/orders/${ORDER}`);
  });

  it("shows an order reference as plain #number without an address", () => {
    show(`Check <#order:${ORDER}>`, { references: [{ type: "order", id: ORDER, number: 1042 }] });
    expect(document.body.textContent).toBe("Check #1042");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders a reference with number null as plain words", () => {
    show(`Check <#order:${ORDER}>`, { references: [{ type: "order", id: ORDER, number: null }] }, (id) => `/orders/${id}`);
    expect(document.body.textContent).toBe("Check an order");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows <script> as text", () => {
    const { container } = show("<script>alert(1)</script> <b>x</b>");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toBe("<script>alert(1)</script> <b>x</b>");
  });
});

describe("parseBody", () => {
  it("splits paragraphs on blank lines and keeps single line breaks", () => {
    const blocks = parseBody("a\nb\n\nc");
    expect(blocks.map((b) => (b.type === "paragraph" ? b.lines.length : 0))).toEqual([2, 1]);
  });

  it("leaves a token that only looks like one as text", () => {
    expect(parseBody("<@not-a-uuid>")).toEqual([{ type: "paragraph", lines: [[{ type: "text", text: "<@not-a-uuid>" }]] }]);
  });
});
