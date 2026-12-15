import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import { chatKeys } from "./keys";
import { plainText } from "./words";
import type { ChatConversation, ChatEvent, ChatMessage, ChatScope, ChatSearchHit, ChatUnreadTotals } from "./types";

/** A page of any chat list: erp-api's `{ data, next_cursor }`. */
interface ListPage<T> {
  data: T[];
  next_cursor: string | null;
}

type MessagePages = InfiniteData<ListPage<ChatMessage>>;

/**
 * What an `anchored(id, messageId)` window keeps in each page param. A window opened with `around` pages forward with
 * `after`; `reachedLatest` turns true once an `after` page comes back with `next_cursor: null`. Only then does a live
 * message belong at its end: before that, gluing it on would hide the messages in between ("Jump to latest" shows
 * instead). `after` and `before` name the message a page started from, going forward or back (a window's pages all run
 * oldest first once stored). A refetch walks the pages from the first one, asking each next page `after` the newest
 * message of the one before, so it rebuilds the same contiguous window whatever was added in front; `reachedStart`
 * marks the opening page when nothing older exists.
 */
export interface AnchoredPageParam {
  after?: string;
  before?: string;
  cursor?: string;
  reachedLatest?: boolean;
  reachedStart?: boolean;
}

/** Reactions keep at most this many people each (`ChatMessage.reactions[].user_ids`, erp-api `chat-response.ts`). */
const REACTION_PEOPLE = 10;
/** Unread totals are written at once; the rows' own counts are re-read this long after the last one of a burst. */
const LISTS_REFETCH_MS = 500;
/** How long a conversation row's preview runs, as erp-api cuts it (`message-tokens.ts` `PREVIEW_LENGTH`). */
const PREVIEW_LENGTH = 140;

/** The kinds of cached lists that hold plain messages (the key's third part, after `chat` and the area). */
const MESSAGE_LISTS = new Set(["history", "thread", "pins", "saved"]);

/**
 * The cached views that show a conversation outside the lists: the order page's Conversations card (`order`) and a
 * partner's job card (`job`). Each is a plain query the events can't patch row by row, so they are read again.
 */
const ROOM_CARDS = ["order", "job"] as const;

/**
 * What `unread.changed` re-reads besides the conversation lists. erp-api sends it on every new message and every read
 * (`chat-unread-events.ts`), so it is how these hear of a message or a count: the two cards above, and the Threads
 * list ("N new replies"), whose rows a reply event can't place (the event has no thread's unread count).
 */
const UNREAD_FOLLOWERS = [...ROOM_CARDS, "threads"] as const;

/** The pending list refetches of each client and area, so a burst of `unread.changed` refetches once. */
const pendingListRefetch = new WeakMap<QueryClient, Partial<Record<ChatScope, ReturnType<typeof setTimeout>>>>();

/**
 * Puts one live event into the query cache of `area`, so every open view shows it without a refetch. Safe to apply
 * twice: a message already in a cache (by `id`, or by `client_message_id` for a message the sender's own response
 * already placed) is replaced, never added again. `typing` and `presence` aren't cache events and are ignored here.
 */
export function applyChatEvent(client: QueryClient, area: ChatScope, meId: string, event: ChatEvent): void {
  const keys = chatKeys(area);

  switch (event.type) {
    case "message.created":
      applyCreated(client, area, meId, event.data.message);
      return;

    case "message.updated":
    case "message.deleted": {
      const message = event.data.message;
      patchMessages(client, area, message.id, (old) => normalize(message, meId, old));
      patchListRows(client, area, (row) => (row.last_message?.id === message.id ? withLastMessage(row, message) : row));
      return;
    }

    case "reaction.changed": {
      const reactions = event.data.reactions.map((reaction) => ({
        emoji: reaction.emoji,
        count: reaction.count,
        mine: reaction.user_ids.includes(meId),
        user_ids: reaction.user_ids.slice(0, REACTION_PEOPLE),
      }));
      patchMessages(client, area, event.data.message_id, (old) => ({ ...old, reactions }));
      return;
    }

    case "pin.changed":
      patchMessages(client, area, event.data.message_id, (old) => ({ ...old, pinned: event.data.pinned }));
      if (event.conversation_id) void client.invalidateQueries({ queryKey: keys.pins(event.conversation_id) });
      return;

    case "read.updated":
      // Every "seen by" list of this area; only the ones on screen refetch.
      void client.invalidateQueries({ queryKey: [...keys.all, "seen-by"] });
      return;

    case "unread.changed":
      // A person in several workshops gets one event per workshop, each with that workshop's totals and its id in
      // `organisation_id` (null for staff; `chat-unread-events.ts` `sendTo`). A workshop's tab takes only its own.
      if (event.data.organisation_id !== partnerIdOf(area)) return;
      setTotals(client, keys.totals, event.data.totals);
      scheduleListsRefetch(client, area);
      return;

    case "conversation.created":
    case "conversation.updated": {
      const { conversation } = event.data;
      if (area === "staff") {
        client.setQueryData(keys.conversation(conversation.id), conversation);
      } else {
        // The copy in the event is built for the person's oldest membership, which can be another workshop than this
        // tab's (its `jobs`, for one), so a workshop reads the conversation again.
        void client.invalidateQueries({ queryKey: keys.conversation(conversation.id), exact: true });
      }
      void client.invalidateQueries({ queryKey: keys.lists });
      // The order page's card and a job's card hold their own copy of the conversation (following, muted, its title).
      for (const kind of ROOM_CARDS) void client.invalidateQueries({ queryKey: [...keys.all, kind] });
      return;
    }

    case "conversation.removed": {
      const id = event.conversation_id;
      if (id) {
        client.removeQueries({ queryKey: keys.history(id) });
        client.removeQueries({ queryKey: keys.pins(id) });
        client.removeQueries({ queryKey: keys.conversation(id), exact: true });
        // A thread cache doesn't carry its conversation in its key: find it by what it holds.
        for (const query of client.getQueryCache().findAll({ queryKey: [...keys.all, "thread"] })) {
          const data = query.state.data as MessagePages | undefined;
          if (data?.pages.some((page) => page.data.some((item) => item.conversation_id === id))) client.removeQueries({ queryKey: query.queryKey, exact: true });
        }
      }
      void client.invalidateQueries({ queryKey: keys.lists });
      // What can still name the removed conversation: the room of a job or an order, search hits, the thread and mention lists.
      for (const kind of ["job", "order", "search", "threads", "mentions"]) {
        void client.invalidateQueries({ queryKey: [...keys.all, kind] });
      }
      return;
    }

    case "typing":
    case "presence":
      return;
  }
}

function applyCreated(client: QueryClient, area: ChatScope, meId: string, incoming: ChatMessage): void {
  const keys = chatKeys(area);
  const isReply = incoming.thread_root_id !== null;

  for (const query of client.getQueryCache().findAll({ queryKey: keys.all })) {
    const [, , kind, scope, mode] = query.queryKey as readonly unknown[];
    if (kind === "search") {
      setLive<InfiniteData<ListPage<ChatSearchHit>>>(client, query.queryKey, (old) =>
        old ? mapPages(old, (hits) => replaceById(hits, incoming.id, (hit) => ({ ...hit, message: normalize(incoming, meId, hit.message) }))) : old,
      );
      continue;
    }
    if (typeof kind !== "string" || !MESSAGE_LISTS.has(kind)) continue;

    if (kind === "thread") {
      if (!isReply || scope !== incoming.thread_root_id) {
        replaceInQuery(client, query.queryKey, incoming, meId);
        continue;
      }
      setLive<MessagePages>(client, query.queryKey, (old) => (old ? upsertAtEnd(old, incoming, meId, "next_cursor") : old));
      continue;
    }

    if (kind === "history" && !isReply && scope === incoming.conversation_id) {
      if (mode === undefined && query.queryKey.length === 4) {
        setLive<MessagePages>(client, query.queryKey, (old) => (old ? upsertAtFront(old, incoming, meId) : old));
        continue;
      }
      if (mode === "around") {
        setLive<MessagePages>(client, query.queryKey, (old) => {
          if (!old) return old;
          // Not at the latest end yet: the message isn't added (it would hide a gap), but a copy already there is replaced.
          return reachedLatest(old) ? upsertAtEnd(old, incoming, meId, "none") : replaceMessage(old, incoming, meId);
        });
        continue;
      }
    }

    replaceInQuery(client, query.queryKey, incoming, meId);
  }

  const rootId = incoming.thread_root_id;
  if (rootId) {
    // Counted by time, so the same event twice (or the reply already in a thread cache) bumps the root once.
    patchMessages(client, area, rootId, (root) => {
      if (incoming.created_at <= (root.thread?.last_reply_at ?? "")) return root;
      const people = root.thread?.participant_ids ?? [];
      return {
        ...root,
        thread: {
          reply_count: (root.thread?.reply_count ?? 0) + 1,
          last_reply_at: incoming.created_at,
          participant_ids: incoming.author && !people.includes(incoming.author.id) ? [...people, incoming.author.id] : people,
          unread_count: root.thread?.unread_count ?? 0,
        },
      };
    });
  } else {
    patchListRows(client, area, (row) => row, incoming);
  }
}

/**
 * `setQueryData` for a live event. It doesn't stop a fetch that is already running, and that fetch's answer, read
 * before the event happened, would overwrite it (or, with no data yet, the event would be dropped). So a fetching
 * query is fetched again once the event is in: that fetch starts after the server committed what the event says.
 * `refetchType: "all"` because a query on screen and one a prefetch is filling must both be covered.
 */
function setLive<T>(client: QueryClient, key: readonly unknown[], updater: (old: T | undefined) => T | undefined): void {
  client.setQueryData<T>(key, updater);
  if (client.getQueryCache().find({ queryKey: key, exact: true })?.state.fetchStatus === "fetching") {
    void client.invalidateQueries({ queryKey: key, exact: true, refetchType: "all" });
  }
}

/** The workshop a scope belongs to (`partner:<id>`), or null for staff: what `unread.changed` carries as `organisation_id`. */
function partnerIdOf(scope: ChatScope): string | null {
  return scope === "staff" ? null : scope.slice("partner:".length);
}

/** The totals of a scope: take the event's numbers, after cancelling a fetch that would overwrite them. */
function setTotals(client: QueryClient, key: readonly unknown[], totals: ChatUnreadTotals): void {
  if (client.isFetching({ queryKey: key, exact: true }) === 0) {
    client.setQueryData(key, totals);
    return;
  }
  // The cancelled fetch puts the old data back as it ends, so the event is written after that (`cancelQueries` waits for it).
  void client.cancelQueries({ queryKey: key, exact: true }).then(() => client.setQueryData(key, totals));
}

/** Replaces `incoming` in a query that already holds it (pins, saved, other windows); never adds it. */
function replaceInQuery(client: QueryClient, key: readonly unknown[], incoming: ChatMessage, meId: string): void {
  setLive<MessagePages>(client, key, (old) => (old ? replaceMessage(old, incoming, meId) : old));
}

/**
 * Applies `patch` to the message `id` in every cached list of this area that holds it. Also what a mutation's answer
 * uses for a change no live event carries (a message saved), so one writer serves both.
 */
export function patchMessages(client: QueryClient, area: ChatScope, id: string, patch: (old: ChatMessage) => ChatMessage): void {
  for (const query of client.getQueryCache().findAll({ queryKey: chatKeys(area).all })) {
    const kind = (query.queryKey as readonly unknown[])[2];
    if (kind === "search") {
      setLive<InfiniteData<ListPage<ChatSearchHit>>>(client, query.queryKey, (old) =>
        old ? mapPages(old, (hits) => replaceById(hits, id, (hit) => ({ ...hit, message: patch(hit.message) }))) : old,
      );
    } else if (typeof kind === "string" && MESSAGE_LISTS.has(kind)) {
      setLive<MessagePages>(client, query.queryKey, (old) =>
        old ? mapPages(old, (messages) => replaceById(messages, id, patch)) : old,
      );
    }
  }
}

/**
 * Applies `patch` to the rows of every cached conversation list. With `created`, the row of that message's conversation
 * also takes it as its last message and moves to the top of the first page; a row not in a list isn't added (the
 * list is refetched when the unread totals change).
 */
function patchListRows(
  client: QueryClient,
  area: ChatScope,
  patch: (row: ChatConversation) => ChatConversation,
  created?: ChatMessage,
): void {
  for (const query of client.getQueryCache().findAll({ queryKey: chatKeys(area).lists })) {
    setLive<InfiniteData<ListPage<ChatConversation>>>(client, query.queryKey, (old) => {
      if (!old) return old;
      if (!created) return mapPages(old, (rows) => rows.map((row) => patch(row)));

      let moved: ChatConversation | undefined;
      const pages = old.pages.map((page) => {
        const row = page.data.find((item) => item.id === created.conversation_id);
        if (!row) return page;
        moved = { ...withLastMessage(row, created), last_activity_at: created.created_at };
        return { ...page, data: page.data.filter((item) => item.id !== created.conversation_id) };
      });
      const first = pages[0];
      if (!moved || !first) return old;
      return { ...old, pages: [{ ...first, data: [moved, ...first.data] }, ...pages.slice(1)] };
    });
  }
}

function withLastMessage(row: ChatConversation, message: ChatMessage): ChatConversation {
  return {
    ...row,
    last_message: {
      id: message.id,
      author_name: message.author?.name ?? null,
      preview: previewOf(message),
      deleted: message.deleted_at !== null,
      has_attachments: message.attachments.length > 0,
      created_at: message.created_at,
    },
  };
}

/**
 * A row's preview, worded as erp-api words it (`conversations.service.ts` `previewOf`, through `plainText`), so a row
 * reads the same after a live event as after a refetch, cut at 140 characters with no ellipsis.
 */
function previewOf(message: ChatMessage): string {
  return cut(plainText(message));
}

/** At most 140 characters, counted by code point so an emoji is never split. */
function cut(text: string): string {
  const characters = Array.from(text);
  return characters.length > PREVIEW_LENGTH ? characters.slice(0, PREVIEW_LENGTH).join("") : text;
}

/**
 * A message from the socket is the same for everyone, so what is the reader's own is kept or worked out here: `mine`
 * on each reaction comes from who reacted, and `saved` and the thread's unread count stay as they were.
 */
function normalize(incoming: ChatMessage, meId: string, old?: ChatMessage): ChatMessage {
  return {
    ...incoming,
    reactions: incoming.reactions.map((reaction) => ({
      ...reaction,
      mine: reaction.user_ids.includes(meId),
      user_ids: reaction.user_ids.slice(0, REACTION_PEOPLE),
    })),
    saved: old ? old.saved : incoming.saved,
    thread:
      incoming.thread && old?.thread
        ? { ...incoming.thread, unread_count: old.thread.unread_count }
        : incoming.thread,
  };
}

function sameMessage(a: ChatMessage, b: ChatMessage): boolean {
  return a.id === b.id || (a.client_message_id !== null && a.client_message_id === b.client_message_id);
}

function hasMessage(data: MessagePages | undefined, message: ChatMessage): boolean {
  return !!data?.pages.some((page) => page.data.some((item) => sameMessage(item, message)));
}

/** Replaces the copy of `incoming` the pages hold, if any. */
function replaceMessage(old: MessagePages, incoming: ChatMessage, meId: string): MessagePages {
  return mapPages(old, (messages) =>
    messages.some((item) => sameMessage(item, incoming))
      ? messages.map((item) => (sameMessage(item, incoming) ? normalize(incoming, meId, item) : item))
      : messages,
  );
}

/** The newest-first latest window: replace a copy, or put the message at the front of the first page. */
function upsertAtFront(old: MessagePages, incoming: ChatMessage, meId: string): MessagePages {
  if (hasMessage(old, incoming)) return replaceMessage(old, incoming, meId);
  const first = old.pages[0];
  if (!first) return old;
  return { ...old, pages: [{ ...first, data: [normalize(incoming, meId), ...first.data] }, ...old.pages.slice(1)] };
}

/**
 * An oldest-first window (a thread, or a window opened with `around`): replace a copy, or add the message to the end
 * of the last page. A thread whose last page still has `next_cursor` hasn't been read to its end, so the reply isn't
 * added there; it comes with that page.
 */
function upsertAtEnd(old: MessagePages, incoming: ChatMessage, meId: string, endCheck: "next_cursor" | "none"): MessagePages {
  if (hasMessage(old, incoming)) return replaceMessage(old, incoming, meId);
  const last = old.pages[old.pages.length - 1];
  if (!last) return old;
  if (endCheck === "next_cursor" && last.next_cursor !== null) return old;
  return { ...old, pages: [...old.pages.slice(0, -1), { ...last, data: [...last.data, normalize(incoming, meId)] }] };
}

function reachedLatest(old: MessagePages): boolean {
  return old.pageParams.some(
    (param) => typeof param === "object" && param !== null && (param as AnchoredPageParam).reachedLatest === true,
  );
}

function replaceById<T extends { id: string } | { message: ChatMessage }>(
  items: T[],
  id: string,
  replace: (item: T) => T,
): T[] {
  const idOf = (item: T) => ("message" in item ? item.message.id : item.id);
  return items.some((item) => idOf(item) === id) ? items.map((item) => (idOf(item) === id ? replace(item) : item)) : items;
}

/** Maps every page's items; the pages and the data come back as they were when nothing changed. */
function mapPages<P extends ListPage<unknown>>(old: InfiniteData<P>, change: (items: P["data"]) => P["data"]): InfiniteData<P> {
  let changed = false;
  const pages = old.pages.map((page) => {
    const data = change(page.data);
    if (data === page.data) return page;
    changed = true;
    return { ...page, data };
  });
  return changed ? { ...old, pages } : old;
}

/** One refetch of the lists (and the cards and threads that follow unread), 500 ms after the first of a burst of unread changes. */
function scheduleListsRefetch(client: QueryClient, area: ChatScope): void {
  const timers = pendingListRefetch.get(client) ?? {};
  pendingListRefetch.set(client, timers);
  if (timers[area]) return;
  timers[area] = setTimeout(() => {
    delete timers[area];
    const keys = chatKeys(area);
    void client.invalidateQueries({ queryKey: keys.lists });
    for (const kind of UNREAD_FOLLOWERS) void client.invalidateQueries({ queryKey: [...keys.all, kind] });
  }, LISTS_REFETCH_MS);
}
