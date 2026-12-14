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
export function ChatButton({ onActivate, current }: { onActivate: () => void; current: boolean }) {
  const { api } = useChat();
  const { data: totals } = useUnreadTotals(api);
  const unread = totals?.messages ?? 0;

  return (
    <button
      type="button"
      onClick={onActivate}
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
 * The button as the top bars use it: it goes to the Chat page until the panel exists (Part 2), and shows nothing
 * outside a `ChatProvider`.
 */
export function ChatEntry() {
  return useOptionalChat() ? <ProvidedChatEntry /> : null;
}

function ProvidedChatEntry() {
  const { api } = useChat();
  const router = useRouter();
  const pathname = usePathname();
  const href = api.pageHref();
  return (
    <ChatButton
      onActivate={() => router.push(href)}
      current={pathname === href || pathname.startsWith(`${href}/`)}
    />
  );
}
