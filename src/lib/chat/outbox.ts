import type { PickedToken } from "./mentions";
import type { ChatSendBody } from "./types";

/** A message the person sent that the server hasn't confirmed yet, or that didn't go through. */
export interface PendingMessage {
  /** Sent as `client_message_id`; a retry reuses it, so the server never makes a second message. */
  clientMessageId: string;
  conversationId: string;
  threadRootId: string | null;
  body: ChatSendBody;
  /**
   * What the box showed when it was sent ("@Ana Kola", not `<@uuid>`) and the mentions picked in it: the line
   * shows these words, and a removed message goes back into the box as it was written.
   */
  shown?: { text: string; picked: PickedToken[] };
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
  /**
   * The person removed a message that didn't go through: it leaves the outbox unsent. When the box it was written in
   * is empty, its words go back there (`restored`), so a message the server refused (too long, a file it wouldn't
   * take) can be put right and sent again instead of typed anew.
   */
  discard(clientMessageId: string): void;
  /** `error` is null when something else on screen already says why (the read-only bar). */
  fail(clientMessageId: string, error: string | null): void;
  /** The text being written under `key` (`draftKey`: a conversation, or a thread of it); "" when there is none. */
  draft(key: string): string;
  setDraft(key: string, text: string): void;
  /** What `discard` put back in the box under `key`, with its mentions, until the box is written in again. */
  restored(key: string): PendingMessage["shown"] | undefined;
  subscribe(listener: () => void): () => void;
}

/** The key of a box's draft: a conversation's timeline, or one thread of it. */
export const draftKey = (conversationId: string, threadRootId: string | null) => `${conversationId}|${threadRootId ?? ""}`;

export function createOutbox(): Outbox {
  const messages = new Map<string, PendingMessage>();
  const drafts = new Map<string, string>();
  const restores = new Map<string, NonNullable<PendingMessage["shown"]>>();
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
      const key = draftKey(conversationId, threadRootId);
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

    discard(clientMessageId) {
      const message = messages.get(clientMessageId);
      if (!message) return;
      messages.delete(clientMessageId);
      const key = draftKey(message.conversationId, message.threadRootId);
      // Never over what the person is writing now.
      if (message.shown && !drafts.get(key)?.trim()) {
        drafts.set(key, message.shown.text);
        restores.set(key, message.shown);
      }
      changed();
    },

    fail(clientMessageId, error) {
      const message = messages.get(clientMessageId);
      if (!message) return;
      messages.set(clientMessageId, { ...message, state: "failed", error });
      changed();
    },

    draft: (key) => drafts.get(key) ?? "",

    setDraft(key, text) {
      // Drafts aren't rendered from this store's snapshot, so they don't notify. Writing in the box ends a put-back.
      restores.delete(key);
      if (text) drafts.set(key, text);
      else drafts.delete(key);
    },

    restored: (key) => restores.get(key),

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
