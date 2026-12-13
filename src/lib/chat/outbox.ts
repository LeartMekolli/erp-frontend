import type { ChatSendBody } from "./types";

/** A message the person sent that the server hasn't confirmed yet, or that didn't go through. */
export interface PendingMessage {
  /** Sent as `client_message_id`; a retry reuses it, so the server never makes a second message. */
  clientMessageId: string;
  conversationId: string;
  threadRootId: string | null;
  body: ChatSendBody;
  state: "sending" | "failed";
  error: string | null;
  createdAt: string;
}

/**
 * Messages being sent and the drafts being written, kept in memory for the tab (a reload starts clean). It is a
 * store for `useSyncExternalStore`: `pending` gives back the same array until something changes, so a view that
 * reads it doesn't render again for nothing.
 */
export interface Outbox {
  /** The unconfirmed messages of one conversation's timeline (`threadRootId` null) or of one thread, oldest first. */
  pending(conversationId: string, threadRootId: string | null): PendingMessage[];
  add(message: PendingMessage): void;
  /** The server confirmed it (or it is on screen through the cache): it leaves the outbox. */
  settle(clientMessageId: string): void;
  fail(clientMessageId: string, error: string): void;
  /** The text being written under `key` (a conversation, or a thread of it); "" when there is none. */
  draft(key: string): string;
  setDraft(key: string, text: string): void;
  subscribe(listener: () => void): () => void;
}

export function createOutbox(): Outbox {
  const messages = new Map<string, PendingMessage>();
  const drafts = new Map<string, string>();
  const listeners = new Set<() => void>();
  /** The arrays handed out, until the next change to the messages. */
  let cache = new Map<string, PendingMessage[]>();
  const none: PendingMessage[] = [];

  function changed() {
    cache = new Map();
    for (const listener of [...listeners]) listener();
  }

  return {
    pending(conversationId, threadRootId) {
      const key = `${conversationId}|${threadRootId ?? ""}`;
      const known = cache.get(key);
      if (known) return known;
      const found = [...messages.values()].filter(
        (message) => message.conversationId === conversationId && message.threadRootId === threadRootId,
      );
      const list = found.length === 0 ? none : found;
      cache.set(key, list);
      return list;
    },

    add(message) {
      messages.set(message.clientMessageId, message);
      changed();
    },

    settle(clientMessageId) {
      if (messages.delete(clientMessageId)) changed();
    },

    fail(clientMessageId, error) {
      const message = messages.get(clientMessageId);
      if (!message) return;
      messages.set(clientMessageId, { ...message, state: "failed", error });
      changed();
    },

    draft: (key) => drafts.get(key) ?? "",

    setDraft(key, text) {
      // Drafts aren't rendered from this store's snapshot, so they don't notify.
      if (text) drafts.set(key, text);
      else drafts.delete(key);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
