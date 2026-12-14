/**
 * A message body as React elements. The body is plain text with a small, safe grammar: paragraphs, `- ` / `* ` and `1. `
 * lists, fenced code, `code`, `**bold**`, `_italic_`, `*italic*`, bare http(s) links and erp-api's tokens
 * (`<@user-uuid>`, `<!everyone>`, `<#order:order-uuid>`; `message-tokens.ts` on erp-api's chat branch). Everything is built
 * from text as elements: no HTML is parsed and nothing is set as markup, so `<script>` shows as the words it is.
 *
 * `parseBody` is a pure function (text to a tree); `MessageBody` resolves the tree against the message's `mentions` and
 * `references`. A token the reader can't resolve (a mention missing from `mentions`, an order with no number, a partner's
 * `<#order>` with no id) reads as plain words and never links.
 */

import Link from "next/link";
import type { ReactNode } from "react";

import type { ChatMessage } from "./types";

export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "link"; href: string; text: string }
  | { type: "mention"; userId: string }
  | { type: "everyone" }
  /** `orderId` is null for the id-less `<#order>` a partner is given. */
  | { type: "order"; orderId: string | null };

export type Block =
  | { type: "paragraph"; lines: Inline[][] }
  | { type: "list"; ordered: boolean; items: Inline[][] }
  | { type: "code"; text: string };

// The same shape as erp-api's UUID pattern, so a token is a token on both sides.
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

const INLINE = new RegExp(
  [
    `<@(?<user>${UUID})>`,
    "(?<everyone><!everyone>)",
    `<#order:(?<order>${UUID})>`,
    "(?<bare><#order>)",
    "`(?<code>[^`\\n]+)`",
    "\\*\\*(?<bold>[^\\n]+?)\\*\\*",
    "(?<![A-Za-z0-9_])_(?<under>[^_\\n]+)_(?![A-Za-z0-9_])",
    "\\*(?<star>[^*\\s](?:[^*\\n]*?[^*\\s])?)\\*",
    "(?<url>https?://[^\\s<]+)",
  ].join("|"),
  "g",
);

/** Punctuation that ends a sentence rather than a link. */
const URL_TAIL = /[.,;:!?)\]'"]+$/;

function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  const push = (plain: string) => {
    if (plain) out.push({ type: "text", text: plain });
  };

  for (const match of text.matchAll(INLINE)) {
    const groups = match.groups ?? {};
    const start = match.index ?? 0;
    push(text.slice(last, start));
    last = start + match[0].length;

    if (groups.user) out.push({ type: "mention", userId: groups.user.toLowerCase() });
    else if (groups.everyone) out.push({ type: "everyone" });
    else if (groups.order) out.push({ type: "order", orderId: groups.order.toLowerCase() });
    else if (groups.bare) out.push({ type: "order", orderId: null });
    else if (groups.code) out.push({ type: "code", text: groups.code });
    else if (groups.bold) out.push({ type: "bold", children: parseInline(groups.bold) });
    else if (groups.under ?? groups.star) out.push({ type: "italic", children: parseInline((groups.under ?? groups.star)!) });
    else if (groups.url) {
      const href = groups.url.replace(URL_TAIL, "");
      // Whatever was trimmed stays in the text after the link.
      last = start + href.length;
      out.push({ type: "link", href, text: href });
    }
  }
  push(text.slice(last));
  return out;
}

const BULLET = /^[-*] (.*)$/;
const NUMBERED = /^\d+\. (.*)$/;

/** Paragraphs (split on blank lines), lists and fenced code blocks, with each line's inline parts. */
export function parseBody(body: string): Block[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: Inline[][] = [];
  const endParagraph = () => {
    if (paragraph.length > 0) blocks.push({ type: "paragraph", lines: paragraph });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    if (line.trimStart().startsWith("```")) {
      endParagraph();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith("```")) code.push(lines[i++]!);
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      endParagraph();
      const ordered = numbered !== null;
      const previous = blocks[blocks.length - 1];
      const item_ = parseInline(item[1]!);
      // Consecutive lines of the same kind are one list.
      if (previous?.type === "list" && previous.ordered === ordered && lastWasItem(blocks, lines, i)) previous.items.push(item_);
      else blocks.push({ type: "list", ordered, items: [item_] });
      continue;
    }

    if (line.trim() === "") {
      endParagraph();
      continue;
    }
    paragraph.push(parseInline(line));
  }
  endParagraph();
  return blocks;
}

/** A list continues only when the line right before this one was an item, not after a blank line. */
function lastWasItem(blocks: Block[], lines: string[], index: number): boolean {
  const before = lines[index - 1];
  return blocks.length > 0 && before !== undefined && (BULLET.test(before) || NUMBERED.test(before));
}

const CHIP = "rounded px-1 font-medium";

function renderInline(
  nodes: Inline[],
  message: ChatMessage,
  meId: string,
  orderHref: ((orderId: string) => string) | null,
  onNavigate: (() => void) | undefined,
): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.text;
      case "code":
        return (
          <code key={index} className="rounded bg-muted px-1 font-mono text-[0.9em]">
            {node.text}
          </code>
        );
      case "bold":
        return <strong key={index}>{renderInline(node.children, message, meId, orderHref, onNavigate)}</strong>;
      case "italic":
        return <em key={index}>{renderInline(node.children, message, meId, orderHref, onNavigate)}</em>;
      case "link":
        return (
          <a key={index} href={node.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            {node.text}
          </a>
        );
      case "everyone":
        return (
          <span key={index} className={`${CHIP} bg-lilac text-violet-ink`}>
            @everyone
          </span>
        );
      case "mention": {
        const mentioned = message.mentions.find((m) => m.user_id.toLowerCase() === node.userId);
        const mine = node.userId === meId.toLowerCase();
        return (
          <span key={index} className={`${CHIP} ${mine ? "bg-violet text-white" : "bg-lilac text-violet-ink"}`}>
            @{mentioned?.name ?? "someone"}
          </span>
        );
      }
      case "order": {
        const reference = node.orderId ? message.references.find((r) => r.id.toLowerCase() === node.orderId) : undefined;
        if (!reference || reference.number === null) return "an order";
        const label = `#${reference.number}`;
        if (!orderHref) return label;
        return (
          <Link key={index} href={orderHref(reference.id)} onClick={onNavigate} className="font-medium underline underline-offset-2">
            {label}
          </Link>
        );
      }
    }
  });
}

/** A message's text with its formatting and tokens. `onNavigate` runs when an order link is followed (the panel closes). */
export function MessageBody({
  message,
  meId,
  orderHref,
  onNavigate,
}: {
  message: ChatMessage;
  meId: string;
  orderHref: ((orderId: string) => string) | null;
  onNavigate?: () => void;
}) {
  const inline = (nodes: Inline[]) => renderInline(nodes, message, meId, orderHref, onNavigate);
  return (
    <div className="space-y-1 break-words">
      {parseBody(message.body).map((block, index) => {
        if (block.type === "code") {
          return (
            <pre key={index} className="overflow-x-auto rounded bg-muted p-2 font-mono text-[0.9em] whitespace-pre">
              {block.text}
            </pre>
          );
        }
        if (block.type === "list") {
          const List = block.ordered ? "ol" : "ul";
          return (
            <List key={index} className={`${block.ordered ? "list-decimal" : "list-disc"} pl-5`}>
              {block.items.map((item, i) => (
                <li key={i}>{inline(item)}</li>
              ))}
            </List>
          );
        }
        return (
          <p key={index}>
            {block.lines.map((line, i) => (
              <span key={i}>
                {i > 0 ? <br /> : null}
                {inline(line)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
