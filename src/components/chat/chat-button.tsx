"use client";

import { MessageCircle } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { useChat, useOptionalChat } from "@/lib/chat/provider";
import { useUnreadTotals } from "@/lib/chat/queries";

const TITLE = "Chat";

/**
 * The chat button in the top bar, before the bell: the unread messages as the server counts them (`totals.messages`,
 * kept live by `unread.changed`), "9+" above nine. `current` marks the Chat page.
 */
export function ChatButton({
  onActivate,
  current,
  expanded,
}: {
  onActivate: () => void;
  current: boolean;
  /** Whether the chat panel is open: the button opens and closes it. Leave out where the button goes to a page. */
  expanded?: boolean;
}) {
  const { api } = useChat();
  const { data: totals } = useUnreadTotals(api);
  const unread = totals?.messages ?? 0;

  return (
    <button
      type="button"
      onClick={onActivate}
      // The panel hands focus back to this button when it closes.
      data-chat-button=""
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-expanded={expanded}
      aria-current={current ? "page" : undefined}
      className="relative grid size-11 shrink-0 place-items-center rounded-xl text-ink-2 hover:bg-card hover:text-ink focus-visible:outline-2 focus-visible:outline-violet aria-[current=page]:bg-card aria-[current=page]:text-ink"
    >
      <MessageCircle aria-hidden className="size-5" />
      {unread > 0 && (
        <span
          aria-hidden
          className="absolute top-1.5 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-violet px-1 text-[10px] font-semibold text-white tabular-nums ring-2 ring-ground"
        >
          {unread > 9 ? "9+" : unread}
        </span>
      )}
      <span className="sr-only">{unread > 0 ? `${TITLE}, ${unread} unread` : TITLE}</span>
    </button>
  );
}

/**
 * The button as the top bars use it: it opens and closes the chat panel over the page, except on the Chat page itself,
 * where the page is the chat and the button only marks it. A panel still open when the person reaches the Chat page
 * (from the sidebar) is closed by it first. It shows nothing outside a `ChatProvider`.
 */
export function ChatEntry() {
  return useOptionalChat() ? <ProvidedChatEntry /> : null;
}

function ProvidedChatEntry() {
  const { api, panel, openPanel, closePanel } = useChat();
  const router = useRouter();
  const pathname = usePathname();
  const href = api.pageHref();
  const onChatPage = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <ChatButton
      onActivate={() => {
        if (panel.open) closePanel();
        else if (onChatPage) router.push(href);
        else openPanel();
      }}
      current={onChatPage}
      expanded={onChatPage && !panel.open ? undefined : panel.open}
    />
  );
}
