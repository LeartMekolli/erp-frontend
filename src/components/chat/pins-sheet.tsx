"use client";

import type { ReactNode } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { useChat } from "@/lib/chat/provider";
import { usePins } from "@/lib/chat/queries";
import type { ChatMessage } from "@/lib/chat/types";
import { plainText } from "@/lib/chat/words";
import { timeAgo } from "@/lib/format/relative";

/** A message as the sheets list it: one line of plain words, a file with no words said so. */
export function briefOf(message: ChatMessage): string {
  if (message.deleted_at) return "Message deleted";
  const words = plainText(message);
  if (words !== "") return words;
  return message.attachments.length > 0 ? "Sent a file" : "Message";
}

/** The row both sheets share: who wrote it and when (and where, for saved), then what it says. It opens the message. */
export function MessageRow({
  message,
  where,
  onOpen,
  trailing,
}: {
  message: ChatMessage;
  /** "in Team", for a list that spans conversations. */
  where?: ReactNode;
  onOpen: () => void;
  /** An action beside the row (Remove). */
  trailing?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-1 rounded-lg hover:bg-ground">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-11 min-w-0 flex-1 flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-violet"
      >
        <span className="text-caption text-ink-2">
          {message.author?.name ?? "Someone"}
          {where}
          {` · ${timeAgo(message.created_at, new Date())}`}
        </span>
        <span className="line-clamp-3 text-sm break-words text-ink">{briefOf(message)}</span>
      </button>
      {trailing}
    </li>
  );
}

/**
 * The messages pinned in the open conversation, newest pin first (`GET .../conversations/:id/pins`), in a panel on the
 * right. Choosing one closes the panel and hands the whole message to `onOpenMessage`: a pinned thread reply opens its
 * thread, since erp-api finds an `around` message on the main timeline only (`messages.service.ts:219-226`).
 */
export function PinsSheet({
  open,
  conversationId,
  onClose,
  onOpenMessage,
}: {
  open: boolean;
  conversationId: string;
  onClose: () => void;
  onOpenMessage: (message: ChatMessage) => void;
}) {
  return (
    <SidePanel open={open} width="narrow" label="Pinned messages" onClose={onClose}>
      <SidePanelHead>
        <h2 className="text-[17px] font-semibold">Pinned messages</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-3">
        <PinsList
          conversationId={conversationId}
          onOpenMessage={(message) => {
            onClose();
            onOpenMessage(message);
          }}
        />
      </SidePanelBody>
    </SidePanel>
  );
}

function PinsList({ conversationId, onOpenMessage }: { conversationId: string; onOpenMessage: (message: ChatMessage) => void }) {
  const { api } = useChat();
  const list = usePins(api, conversationId);

  if (list.isPending) {
    return (
      <p role="status" className="py-6 text-sm text-ink-2">
        Loading pinned messages…
      </p>
    );
  }
  if (list.isError && list.items.length === 0) {
    return <LoadFailure error={list.error} fallback="The pinned messages couldn't be loaded." onRetry={() => void list.refetch()} />;
  }
  if (list.items.length === 0) {
    return <p className="py-14 text-center text-sm text-ink-2">Nothing is pinned in this conversation yet. Pin a message from its menu to keep it here.</p>;
  }
  return (
    <>
      <ul aria-label="Pinned messages" className="flex flex-col">
        {list.items.map((message) => (
          <MessageRow key={message.id} message={message} onOpen={() => onOpenMessage(message)} />
        ))}
      </ul>
      <ListEnd list={list} />
    </>
  );
}
