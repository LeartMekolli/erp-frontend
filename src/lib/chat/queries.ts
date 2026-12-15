"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { noAnswer } from "@/components/auth/copy";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import { useCursorList, type Page } from "@/lib/query/use-cursor-list";
import { useOnline } from "@/lib/query/use-online";

import { applyChatEvent, patchMessages, type AnchoredPageParam } from "./apply-event";
import { CHAT_PAGE_SIZE, type ChatApi, type ConversationQuery, type SearchQuery } from "./chat-api";
import { chatKeys } from "./keys";
import type { PendingMessage } from "./outbox";
import { useChat } from "./provider";
import type {
  ChatConversation,
  ChatHistoryPage,
  ChatMessage,
  ChatPerson,
  ChatReadOnlyProblem,
  ChatSearchHit,
  ChatThreadItem,
  ChatUnreadTotals,
} from "./types";

/**
 * The unread numbers of the badge, the tiles and the list tabs, as the server counts them. AMI never counts unread
 * itself: the socket's `unread.changed` replaces this entry and nothing else writes it.
 */
export function useUnreadTotals(api: ChatApi, enabled = true) {
  return useQuery({
    queryKey: chatKeys(api.scope).totals,
    queryFn: (): Promise<ChatUnreadTotals> => api.totals(),
    enabled,
  });
}

/**
 * The conversations of one tab, most recent activity first, a page at a time. Changing the tab or the search keeps the
 * last list on screen until the new one's first page comes (`isPlaceholderData`).
 */
export function useConversations(api: ChatApi, query: ConversationQuery, enabled = true) {
  return useCursorList<ChatConversation>({
    queryKey: chatKeys(api.scope).list(query),
    fetchPage: (cursor) => api.conversations(query, cursor),
    enabled,
    keepPrevious: true,
  });
}

/** The threads the person follows, newest reply first, a page at a time. `unread` keeps those with something new. */
export function useThreads(api: ChatApi, unread: boolean, enabled = true) {
  return useCursorList<ChatThreadItem>({
    queryKey: chatKeys(api.scope).threads(unread),
    fetchPage: (cursor) => api.threads(unread, cursor),
    enabled,
  });
}

/**
 * What the search finds, newest first, a page at a time. The key holds the whole query, so each box and filter
 * combination has its own cache; `applyChatEvent` keeps the hits it holds live (edits, deletes, a removed conversation).
 */
export function useSearch(api: ChatApi, query: SearchQuery, enabled = true) {
  return useCursorList<ChatSearchHit>({
    queryKey: chatKeys(api.scope).search(query),
    fetchPage: (cursor) => api.search(query, cursor),
    enabled: enabled && query.q.trim().length > 0,
    keepPrevious: true,
  });
}

/**
 * The people one can talk to whose name holds `q` (the search's "From", New message, a group's people). One page:
 * erp-api orders people by id, not name (`conversations.service.ts:262-271`), so paging on would only add more names
 * in no order a person can follow. With `next_cursor` set, the views say to type to find more.
 */
export function usePeople(api: ChatApi, q?: string, enabled = true) {
  return useQuery({
    queryKey: chatKeys(api.scope).people(q),
    queryFn: (): Promise<Page<ChatPerson>> => api.people(q),
    enabled,
  });
}

/** One conversation, as the header, the read-only bar and the settings read it. */
export function useConversation(api: ChatApi, id: string, enabled = true) {
  return useQuery({
    queryKey: chatKeys(api.scope).conversation(id),
    queryFn: (): Promise<ChatConversation> => api.conversation(id),
    enabled,
  });
}

/*
 * The history, anchored and thread queries switch off the app's own 60 s and on-focus refetching. Refetching an
 * infinite query reloads every page it holds and races the live events `applyChatEvent` writes into it; the socket
 * keeps them current, and its `onResume` (the provider invalidates the chat scope) fills what was missed.
 */
const LIVE_ONLY = { refetchInterval: false, refetchOnWindowFocus: false } as const;

/**
 * The newest messages of a conversation and, as it pages back, older ones. `applyChatEvent` expects exactly this
 * shape: the first page is the newest and each page runs newest first (erp-api's default order), so `messages` is the
 * pages joined and turned around, oldest first. `firstUnreadId` is the server's (`first_unread_message_id`).
 */
export function useHistory(api: ChatApi, id: string, enabled = true) {
  const query = useInfiniteQuery({
    queryKey: chatKeys(api.scope).history(id),
    queryFn: ({ pageParam }) => api.history(id, pageParam ? { cursor: pageParam } : {}),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ChatHistoryPage) => last.next_cursor ?? undefined,
    enabled,
    ...LIVE_ONLY,
  });
  const data = query.data;
  const messages = useMemo<ChatMessage[]>(() => (data ? data.pages.flatMap((page) => page.data).toReversed() : []), [data]);
  return { ...query, messages, firstUnreadId: data?.pages[0]?.first_unread_message_id ?? null };
}

/**
 * A window opened at one message with `around` (`limit / 2` either side, oldest first, no cursor), which pages
 * forward with `after` and back with `before`. Its pages and messages all run oldest first, and each page's param
 * says where it stood (`AnchoredPageParam`), so `applyChatEvent` can tell whether a live message belongs at its end.
 */
export function useAnchoredHistory(api: ChatApi, id: string, messageId: string, enabled = true) {
  const half = Math.floor(CHAT_PAGE_SIZE / 2);
  const query = useInfiniteQuery({
    queryKey: chatKeys(api.scope).anchored(id, messageId),
    // The param records what its page found (these flags are what `applyChatEvent` reads), so it is set here, in the
    // same step as the page arriving. Both flags are written on every fetch, never only turned on: a refetch reuses
    // the first page's param object (TanStack's `infiniteQueryBehavior`: `oldPageParams[0]`), and a window that stood
    // at the latest message before newer ones came in must say it no longer does, or a gap would be hidden.
    queryFn: async ({ pageParam }): Promise<ChatHistoryPage> => {
      if (pageParam.after) {
        const page = await api.history(id, { after: pageParam.after });
        pageParam.reachedLatest = page.next_cursor === null;
        return page;
      }
      if (pageParam.before) {
        // Older messages come newest first; the window keeps every page oldest first.
        const page = await api.history(id, { before: pageParam.before });
        return { ...page, data: page.data.toReversed() };
      }
      const page = await api.history(id, { around: messageId });
      const at = page.data.findIndex((message) => message.id === messageId);
      pageParam.reachedStart = at >= 0 && at < half;
      pageParam.reachedLatest = at >= 0 && page.data.length - at - 1 < half;
      return page;
    },
    initialPageParam: {} as AnchoredPageParam,
    // Always `after` the newest message of the page before, with no cursor chain: that is what lets a refetch, which
    // walks from the first page forward, rebuild a window that has pages added in front of it.
    getNextPageParam: (last: ChatHistoryPage, _pages, lastParam): AnchoredPageParam | undefined => {
      if (lastParam.reachedLatest) return undefined;
      const newest = last.data[last.data.length - 1];
      return newest ? { after: newest.id } : undefined;
    },
    getPreviousPageParam: (first: ChatHistoryPage, _pages, firstParam): AnchoredPageParam | undefined => {
      if (firstParam.reachedStart) return undefined;
      // A page of older messages says there are still older ones with its cursor; the opening page has none to say it.
      if (firstParam.before && first.next_cursor === null) return undefined;
      const oldest = first.data[0];
      return oldest ? { before: oldest.id } : undefined;
    },
    enabled,
    ...LIVE_ONLY,
  });
  const data = query.data;
  const messages = useMemo<ChatMessage[]>(() => (data ? data.pages.flatMap((page) => page.data) : []), [data]);
  const reachedLatest = !!data?.pageParams.some((param) => (param as AnchoredPageParam).reachedLatest === true);
  return { ...query, messages, reachedLatest, firstUnreadId: data?.pages[0]?.first_unread_message_id ?? null };
}

/**
 * One thread, oldest first, a page at a time: the first page starts with the root message and then the replies, later
 * pages hold replies only (erp-api `messages.controller.ts` `messages/:id/thread`). `applyChatEvent` adds a live reply
 * to the end once the last page has been read (`next_cursor: null`); a reply that arrives before that comes with its page.
 */
export function useThread(api: ChatApi, rootId: string, enabled = true) {
  const query = useInfiniteQuery({
    queryKey: chatKeys(api.scope).thread(rootId),
    queryFn: ({ pageParam }) => api.thread(rootId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled,
    ...LIVE_ONLY,
  });
  const data = query.data;
  const messages = useMemo<ChatMessage[]>(() => (data ? data.pages.flatMap((page) => page.data) : []), [data]);
  return { ...query, messages };
}

/**
 * Tells the server how far the person has read in a thread (`POST .../thread/read`, which also follows it). Best
 * effort like `useMarkRead`. The root's own unread count is set to what the server now holds (none, up to the newest
 * reply read), and the followed-threads lists are read again; the badge's totals come back with `unread.changed`.
 */
export function useReadThread(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ rootId, messageId }: { rootId: string; messageId: string }) => api.readThread(rootId, messageId),
    onSuccess: (_none, { rootId }) => {
      patchMessages(client, api.scope, rootId, (root) => (root.thread ? { ...root, thread: { ...root.thread, unread_count: 0 } } : root));
      void client.invalidateQueries({ queryKey: [...chatKeys(api.scope).all, "threads"] });
    },
  });
}

/**
 * Tells the server how far the person has read. Best effort: a failure changes nothing on screen, and the server's own
 * counts come back through `unread.changed`, so nothing is counted here.
 */
export function useMarkRead(api: ChatApi) {
  return useMutation({
    mutationFn: ({ conversationId, messageId }: { conversationId: string; messageId: string }) => api.read(conversationId, messageId),
  });
}

/*
 * What a message's actions write into the cache. Each answer goes through the same writer the matching live event
 * uses (`applyChatEvent`, or `patchMessages` for a change with no event), so the answer and the event that follows it
 * leave one result: both set the state the server now holds, and neither adds or counts anything.
 */

/**
 * Puts my reaction on or takes it off. The server answers with nothing, so the groups are worked out from what the
 * message shows and written as the `reaction.changed` event says them: `mine` follows from who is in `user_ids`, and I
 * go first so the cap of ten people never drops me.
 */
export function useReact(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ message, emoji }: { message: ChatMessage; emoji: string }) => {
      const on = !message.reactions.some((reaction) => reaction.emoji === emoji && reaction.mine);
      await api.react(message.id, emoji, on);
      return on;
    },
    onSuccess: (on, { message, emoji }) => {
      const groups = message.reactions.map((reaction) => ({ emoji: reaction.emoji, count: reaction.count, user_ids: reaction.user_ids }));
      const at = groups.findIndex((group) => group.emoji === emoji);
      const current = at >= 0 ? groups[at] : undefined;
      const others = (current?.user_ids ?? []).filter((id) => id !== api.meId);
      const next = { emoji, count: Math.max(0, (current?.count ?? 0) + (on ? 1 : -1)), user_ids: on ? [api.meId, ...others] : others };
      if (at >= 0) groups[at] = next;
      else groups.push(next);
      applyChatEvent(client, api.scope, api.meId, {
        type: "reaction.changed",
        conversation_id: message.conversation_id,
        data: { message_id: message.id, reactions: groups.filter((group) => group.count > 0) },
      });
    },
  });
}

/** Changes the text of my message. The answer is the message as `message.updated` would carry it. */
export function useEditMessage(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, body }: { messageId: string; body: string }) => api.edit(messageId, body),
    onSuccess: (message) => {
      applyChatEvent(client, api.scope, api.meId, { type: "message.updated", conversation_id: message.conversation_id, data: { message } });
    },
  });
}

/** Deletes a message. The server answers with nothing, so it is written as `message.deleted` says it: no text, no files. */
export function useDeleteMessage(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ message }: { message: ChatMessage }) => api.remove(message.id),
    onSuccess: (_none, { message }) => {
      const deleted: ChatMessage = { ...message, body: "", attachments: [], reactions: [], mentions: [], references: [], deleted_at: new Date().toISOString() };
      applyChatEvent(client, api.scope, api.meId, { type: "message.deleted", conversation_id: message.conversation_id, data: { message: deleted } });
    },
  });
}

/** Saves a message for me, or takes it off my saved list. Only I see it, so no event carries it. */
export function useSave(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ message, on }: { message: ChatMessage; on: boolean }) => api.save(message.id, on),
    onSuccess: (_none, { message, on }) => {
      patchMessages(client, api.scope, message.id, (old) => ({ ...old, saved: on }));
      void client.invalidateQueries({ queryKey: chatKeys(api.scope).saved });
    },
  });
}

/** Pins a message for the conversation, or unpins it, written as `pin.changed` says it. */
export function usePin(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ message, on }: { message: ChatMessage; on: boolean }) => api.pin(message.id, on),
    onSuccess: (_none, { message, on }) => {
      applyChatEvent(client, api.scope, api.meId, {
        type: "pin.changed",
        conversation_id: message.conversation_id,
        data: { message_id: message.id, pinned: on },
      });
    },
  });
}

/**
 * Marks the conversation unread from this message. The counts are the server's: they come back with `unread.changed`,
 * and the totals and the lists are read again now so nothing waits for it.
 */
export function useMarkUnread(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ message }: { message: ChatMessage }) => api.markUnread(message.conversation_id, message.id),
    onSuccess: () => {
      const keys = chatKeys(api.scope);
      void client.invalidateQueries({ queryKey: keys.totals, exact: true });
      void client.invalidateQueries({ queryKey: keys.lists });
    },
  });
}

/**
 * What a send says when the server refused it, in the words the person reads under the unsent message. A read-only
 * refusal has none: the composer turns into the read-only bar, which says why, and saying it twice reads as two problems.
 */
function sendFailure(error: unknown): { words: string | null; readOnly: boolean; gone: boolean } {
  if (isApiProblem(error)) {
    // 409 `conversation_read_only` carries `reason` beside `code` (erp-api `chat-access.ts:128`); it can be null.
    if (error.status === 409 && error.code === "conversation_read_only") return { words: null, readOnly: true, gone: false };
    // 429 above 30 messages in 10 seconds (`messages.service.ts` `SEND_LIMIT`).
    if (error.status === 429) return { words: "You're sending too fast. Try again in a moment.", readOnly: false, gone: false };
    // A 404 that names a file is that file refused, not the conversation gone: erp-api answers a file that may not
    // go in with the same 404 as one that doesn't exist, on `attachments.N` (`messages.service.ts:680`).
    if (error.status === 404 && error.errors?.some((field) => field.path.startsWith("attachments."))) {
      return { words: errorMessage(error), readOnly: false, gone: false };
    }
    // A 404 with no field: the conversation isn't readable any more (its screen says so once it is read again).
    if (error.status === 404 && !error.errors?.length) {
      return { words: "You no longer have access to this conversation.", readOnly: false, gone: true };
    }
  }
  return { words: errorMessage(error), readOnly: false, gone: false };
}

/**
 * Sends into one conversation through the outbox: the message shows at once as "Sending", then the server's answer is
 * written into the history the way `message.created` is (`applyChatEvent` matches by `id` and `client_message_id`, so
 * this answer and the live event that follows it leave one message), and the outbox entry goes. A failure keeps the
 * entry as "Not sent. Try again"; trying again sends the same body with the same `client_message_id`, so a message the
 * server did get the first time (a timeout) is never made twice (it answers 200 with the first one).
 *
 * `onReadOnly` is told the reason when the server says the conversation can't be written in any more.
 */
export function useSendMessage(conversationId: string, onReadOnly?: (reason: ChatReadOnlyProblem["reason"] | null) => void) {
  const { api, outbox } = useChat();
  const client = useQueryClient();
  const online = useOnline();

  const attempt = useCallback(
    async (pending: PendingMessage) => {
      if (!online) {
        outbox.add({ ...pending, state: "failed", error: noAnswer() });
        return;
      }
      outbox.add({ ...pending, state: "sending", error: null });
      try {
        const message = await api.send(conversationId, pending.body);
        applyChatEvent(client, api.scope, api.meId, { type: "message.created", conversation_id: message.conversation_id, data: { message } });
        outbox.settle(pending.clientMessageId);
      } catch (error) {
        const failure = sendFailure(error);
        outbox.fail(pending.clientMessageId, failure.words);
        if (failure.readOnly) {
          const reason = isApiProblem(error) ? (error.reason as ChatReadOnlyProblem["reason"] | undefined) : undefined;
          onReadOnly?.(reason ?? null);
        }
        if (failure.readOnly || failure.gone) void client.invalidateQueries({ queryKey: chatKeys(api.scope).conversation(conversationId) });
      }
    },
    [api, client, conversationId, onReadOnly, online, outbox],
  );

  const send = useCallback(
    (input: {
      text: string;
      threadRootId: string | null;
      replyToId?: string | null;
      attachments?: string[];
      /** The box's own words and picks, kept for the line and for putting a removed message back. */
      shown?: PendingMessage["shown"];
    }) => {
      const clientMessageId = crypto.randomUUID();
      return attempt({
        clientMessageId,
        conversationId,
        threadRootId: input.threadRootId,
        ...(input.shown ? { shown: input.shown } : {}),
        body: {
          body: input.text,
          client_message_id: clientMessageId,
          ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
          ...(input.threadRootId ? { thread_root_id: input.threadRootId } : {}),
          ...(input.replyToId ? { reply_to_message_id: input.replyToId } : {}),
        },
        state: "sending",
        error: null,
        createdAt: new Date().toISOString(),
      });
    },
    [attempt, conversationId],
  );

  /** Sends a failed message again: the same body, the same `client_message_id`. */
  const retry = useCallback((pending: PendingMessage) => attempt(pending), [attempt]);

  return { send, retry };
}

/** The conversation's pinned messages, newest pin first, a page at a time. `pin.changed` keeps it current. */
export function usePins(api: ChatApi, id: string, enabled = true) {
  return useCursorList<ChatMessage>({
    queryKey: chatKeys(api.scope).pins(id),
    fetchPage: (cursor) => api.pins(id, cursor),
    enabled,
  });
}

/** What the person saved, newest first, a page at a time. `useSave` reads it again after a save or a removal. */
export function useSaved(api: ChatApi, enabled = true) {
  return useCursorList<ChatMessage>({
    queryKey: chatKeys(api.scope).saved,
    fetchPage: (cursor) => api.saved(cursor),
    enabled,
  });
}

/*
 * What follow, mute and archive write: each answers with the conversation as `conversation.updated` would carry it,
 * so it goes through the same writer, and the answer and the event that follows leave one result.
 */

function useWriteConversation(api: ChatApi) {
  const client = useQueryClient();
  return (conversation: ChatConversation) =>
    applyChatEvent(client, api.scope, api.meId, { type: "conversation.updated", conversation_id: conversation.id, data: { conversation } });
}

/** Follows an order conversation, or stops. Staff only: a partner's api has no `follow`. */
export function useFollow(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => {
      if (!api.follow) throw new Error("This area can't follow conversations");
      return api.follow(id, on);
    },
    onSuccess: write,
  });
}

/** Mutes until a time (an ISO date-time), or with `null` lifts the mute. */
export function useMute(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({
    mutationFn: ({ id, until }: { id: string; until: string | null }) => api.mute(id, until),
    onSuccess: write,
  });
}

/** Archives a conversation for me, or brings it back. */
export function useArchive(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => api.archive(id, on),
    onSuccess: write,
  });
}

/*
 * Starting a conversation and changing a group. Each answers with the conversation as the event that follows it would
 * carry it (`conversation.created` for a new one, `conversation.updated` for a change), so it goes through the same
 * writer and the answer and the event leave one result. They POST without an `Idempotency-Key`, like every chat route:
 * `POST /chat/direct` answers the one that exists for the pair, and the server holds no key for the others.
 */

/** The group routes of this area; a partner's api has none. */
function groupRoutes(api: ChatApi): NonNullable<ChatApi["groups"]> {
  if (!api.groups) throw new Error("This area has no groups");
  return api.groups;
}

/** Opens the direct conversation with a person, or gets the one that exists (200 or 201, the same view). */
export function useStartDirect(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api.direct(userId),
    onSuccess: (conversation) =>
      applyChatEvent(client, api.scope, api.meId, { type: "conversation.created", conversation_id: conversation.id, data: { conversation } }),
  });
}

/** Creates a group: a title and the other people in it (the creator is a member too). */
export function useCreateGroup(api: ChatApi) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ title, memberIds }: { title: string; memberIds: string[] }) => groupRoutes(api).create(title, memberIds),
    onSuccess: (conversation) =>
      applyChatEvent(client, api.scope, api.meId, { type: "conversation.created", conversation_id: conversation.id, data: { conversation } }),
  });
}

/** Renames a group. */
export function useRenameGroup(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({ mutationFn: ({ id, title }: { id: string; title: string }) => groupRoutes(api).rename(id, title), onSuccess: write });
}

/** Adds people to a group; those already in it are skipped by the server. */
export function useAddMembers(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({ mutationFn: ({ id, userIds }: { id: string; userIds: string[] }) => groupRoutes(api).add(id, userIds), onSuccess: write });
}

/** Takes someone out of a group (its creator, or `chat.moderate`: the server decides). */
export function useRemoveMember(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({ mutationFn: ({ id, userId }: { id: string; userId: string }) => groupRoutes(api).remove(id, userId), onSuccess: write });
}

/** Leaves a group: the answer is the group as I read it now, read-only (`left_group`). */
export function useLeaveGroup(api: ChatApi) {
  const write = useWriteConversation(api);
  return useMutation({ mutationFn: ({ id }: { id: string }) => groupRoutes(api).leave(id), onSuccess: write });
}

/** Who has read up to a message of mine, read when the person asks. */
export function useSeenBy(api: ChatApi, messageId: string, enabled: boolean) {
  return useQuery({
    queryKey: chatKeys(api.scope).seenBy(messageId),
    queryFn: () => api.seenBy(messageId),
    enabled,
  });
}
