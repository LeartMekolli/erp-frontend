import type { InfiniteData } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { testQueryClient } from "../../../test/render";

import { applyChatEvent, type AnchoredPageParam } from "./apply-event";
import { chatKeys } from "./keys";
import type { ChatConversation, ChatEvent, ChatMessage, ChatUnreadTotals } from "./types";

const ME = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const CONVERSATION = "00000000-0000-4000-8000-0000000000c1";
const keys = chatKeys("staff");

let counter = 0;

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    conversation_id: CONVERSATION,
    kind: "user",
    author: { id: OTHER, kind: "staff", name: "Ana", active: true, online: true, last_seen_at: null },
    body: `message ${counter}`,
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

type Pages = InfiniteData<{ data: ChatMessage[]; next_cursor: string | null; first_unread_message_id: string | null }, unknown>;

function pages(data: ChatMessage[], nextCursor: string | null = null, pageParams: unknown[] = [undefined]): Pages {
  return { pages: [{ data, next_cursor: nextCursor, first_unread_message_id: null }], pageParams };
}

function created(msg: ChatMessage): ChatEvent {
  return { type: "message.created", conversation_id: msg.conversation_id, data: { message: msg } } as ChatEvent;
}

function ids(data: Pages | undefined): string[] {
  return data?.pages.flatMap((page) => page.data.map((item) => item.id)) ?? [];
}

afterEach(() => {
  vi.useRealTimers();
});

describe("applyChatEvent", () => {
  it("prepends a new message to the latest window", () => {
    const client = testQueryClient();
    const older = message();
    client.setQueryData(keys.history(CONVERSATION), pages([older]));

    const fresh = message();
    applyChatEvent(client, "staff", ME, created(fresh));

    expect(ids(client.getQueryData<Pages>(keys.history(CONVERSATION)))).toEqual([fresh.id, older.id]);
  });

  it("ignores a message.created already in the cache", () => {
    const client = testQueryClient();
    const sent = message({ client_message_id: "11111111-1111-4111-8111-111111111111" });
    client.setQueryData(keys.history(CONVERSATION), pages([sent]));

    applyChatEvent(client, "staff", ME, created(sent));
    applyChatEvent(client, "staff", ME, created({ ...sent, body: "edited by the server" }));
    // The same send under a different id can't happen, but the client_message_id match still holds it to one.
    applyChatEvent(client, "staff", ME, created({ ...sent, id: "00000000-0000-4000-8000-0000000fffff", body: "edited by the server" }));

    const data = client.getQueryData<Pages>(keys.history(CONVERSATION));
    expect(data?.pages[0]?.data).toHaveLength(1);
    expect(data?.pages[0]?.data[0]?.body).toBe("edited by the server");
  });

  it("does not append to an anchored window that hasn't reached the latest", () => {
    const client = testQueryClient();
    const target = message();
    const open = keys.anchored(CONVERSATION, target.id);
    client.setQueryData(open, pages([target], null, [{ cursor: undefined, reachedLatest: false } satisfies AnchoredPageParam]));
    const reached = message();
    const reachedKey = keys.anchored(CONVERSATION, reached.id);
    client.setQueryData(reachedKey, pages([reached], null, [{ reachedLatest: true } satisfies AnchoredPageParam]));

    const fresh = message();
    applyChatEvent(client, "staff", ME, created(fresh));

    expect(ids(client.getQueryData<Pages>(open))).toEqual([target.id]);
    expect(ids(client.getQueryData<Pages>(reachedKey))).toEqual([reached.id, fresh.id]);
  });

  it("counts a thread reply on its root", () => {
    const client = testQueryClient();
    const root = message();
    client.setQueryData(keys.history(CONVERSATION), pages([root]));
    client.setQueryData(keys.thread(root.id), pages([root]));

    const reply = message({ thread_root_id: root.id, created_at: "2026-12-13T10:05:00.000Z" });
    applyChatEvent(client, "staff", ME, created(reply));
    applyChatEvent(client, "staff", ME, created(reply));

    const history = client.getQueryData<Pages>(keys.history(CONVERSATION));
    expect(ids(history)).toEqual([root.id]);
    expect(history?.pages[0]?.data[0]?.thread).toMatchObject({ reply_count: 1, last_reply_at: "2026-12-13T10:05:00.000Z" });
    expect(ids(client.getQueryData<Pages>(keys.thread(root.id)))).toEqual([root.id, reply.id]);
  });

  it("sets mine on reaction.changed from user_ids", () => {
    const client = testQueryClient();
    const target = message();
    client.setQueryData(keys.history(CONVERSATION), pages([target]));
    const people = Array.from({ length: 12 }, (_, index) => `00000000-0000-4000-8000-9999999999${String(index).padStart(2, "0")}`);

    applyChatEvent(client, "staff", ME, {
      type: "reaction.changed",
      conversation_id: CONVERSATION,
      data: {
        message_id: target.id,
        reactions: [
          { emoji: "👍", count: 2, user_ids: [OTHER, ME] },
          { emoji: "🎉", count: 12, user_ids: people },
        ],
      },
    } as ChatEvent);

    const reactions = client.getQueryData<Pages>(keys.history(CONVERSATION))?.pages[0]?.data[0]?.reactions;
    expect(reactions?.[0]).toMatchObject({ emoji: "👍", mine: true });
    expect(reactions?.[1]?.mine).toBe(false);
    expect(reactions?.[1]?.user_ids).toHaveLength(10);
  });

  it("sets the totals on unread.changed and refetches lists once for a burst", () => {
    vi.useFakeTimers();
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const listRefetches = () => invalidate.mock.calls.filter(([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(keys.lists)).length;
    const totals = (conversations: number): ChatUnreadTotals => ({
      conversations,
      messages: conversations,
      mentions: 0,
      threads: 0,
      unanswered: 0,
      waiting: 0,
    });
    const changed = (conversations: number) =>
      applyChatEvent(client, "staff", ME, {
        type: "unread.changed",
        // erp-api always sends null here (`chat-events.ts`).
        conversation_id: null,
        data: { organisation_id: null, totals: totals(conversations) },
      } as ChatEvent);

    changed(1);
    changed(2);
    changed(3);

    expect(client.getQueryData(keys.totals)).toEqual(totals(3));
    expect(listRefetches()).toBe(0);

    vi.advanceTimersByTime(500);
    expect(listRefetches()).toBe(1);

    vi.advanceTimersByTime(5_000);
    expect(listRefetches()).toBe(1);
  });

  it("re-reads the order card, the job card and the Threads list once, 500 ms after a burst of unread.changed", () => {
    vi.useFakeTimers();
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const calls = (key: readonly unknown[]) => invalidate.mock.calls.filter(([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(key)).length;
    const totals: ChatUnreadTotals = { conversations: 1, messages: 2, mentions: 0, threads: 0, unanswered: 0, waiting: 0 };
    const changed = (scope: "staff" | "partner:northcast", organisationId: string | null) =>
      applyChatEvent(client, scope, ME, { type: "unread.changed", conversation_id: null, data: { organisation_id: organisationId, totals } } as ChatEvent);

    changed("staff", null);
    changed("staff", null);
    expect(calls([...keys.all, "order"])).toBe(0);

    vi.advanceTimersByTime(500);
    for (const kind of ["order", "job", "threads"]) expect(calls([...keys.all, kind])).toBe(1);

    // A workshop's tab: its own scope's job card and threads.
    const partner = chatKeys("partner:northcast");
    changed("partner:northcast", "northcast");
    vi.advanceTimersByTime(500);
    expect(calls([...partner.all, "job"])).toBe(1);
    expect(calls([...partner.all, "threads"])).toBe(1);
    // Staff's were not read again for it.
    expect(calls([...keys.all, "job"])).toBe(1);
  });

  it("re-reads the order and job cards on conversation.updated", () => {
    const client = testQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const conversation = { id: CONVERSATION, following: true } as unknown as ChatConversation;

    applyChatEvent(client, "staff", ME, { type: "conversation.updated", conversation_id: CONVERSATION, data: { conversation } } as ChatEvent);

    expect(invalidate).toHaveBeenCalledWith({ queryKey: [...keys.all, "order"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [...keys.all, "job"] });
  });

  it("moves the conversation's row to the top of a cached list on message.created", () => {
    const client = testQueryClient();
    const row = (id: string, preview: string) =>
      ({ id, last_activity_at: "2026-12-13T09:00:00.000Z", last_message: { id: "x", author_name: null, preview, deleted: false, has_attachments: false, created_at: "" } }) as ChatConversation;
    const listKey = keys.list({ tab: "all" });
    client.setQueryData(listKey, {
      pages: [{ data: [row("other", "old"), row(CONVERSATION, "older")], next_cursor: null }],
      pageParams: [undefined],
    });

    const fresh = message({ body: "hello <@" + ME + ">", mentions: [{ user_id: ME, name: "Me" }] });
    applyChatEvent(client, "staff", ME, created(fresh));

    const rows = client.getQueryData<{ pages: { data: ChatConversation[] }[] }>(listKey)?.pages[0]?.data;
    expect(rows?.map((item) => item.id)).toEqual([CONVERSATION, "other"]);
    expect(rows?.[0]?.last_message).toMatchObject({ id: fresh.id, preview: "hello @Me", author_name: "Ana" });
    expect(rows?.[0]?.last_activity_at).toBe(fresh.created_at);
  });

  it("words a row's preview as erp-api does: 'an order', a system line's sentence, 140 characters", () => {
    const client = testQueryClient();
    const listKey = keys.list({ tab: "all" });
    const seed = () =>
      client.setQueryData(listKey, {
        pages: [{ data: [{ id: CONVERSATION, last_activity_at: "", last_message: null } as unknown as ChatConversation], next_cursor: null }],
        pageParams: [undefined],
      });
    const previewAfter = (msg: ChatMessage) => {
      seed();
      applyChatEvent(client, "staff", ME, created(msg));
      return client.getQueryData<{ pages: { data: ChatConversation[] }[] }>(listKey)?.pages[0]?.data[0]?.last_message?.preview;
    };
    const order = "00000000-0000-4000-8000-0000000000d1";

    // Staff hold the number, but a preview never shows it.
    expect(previewAfter(message({ body: `See <#order:${order}>`, references: [{ type: "order", id: order, number: 1048 }] }))).toBe("See an order");
    expect(
      previewAfter(message({ kind: "system", author: null, body: "", system: { event: "member_added", actor_name: "Ana", subject_name: "Kai", old_title: null, new_title: null } })),
    ).toBe("Ana added Kai");
    const long = previewAfter(message({ body: "😀".repeat(150) }));
    expect(Array.from(long ?? "")).toHaveLength(140);
    expect(long).not.toContain("…");
  });

  it("counts a thread reply once without an open thread, and adds its author as a participant", () => {
    const client = testQueryClient();
    const root = message();
    client.setQueryData(keys.history(CONVERSATION), pages([root]));

    const reply = message({ thread_root_id: root.id, created_at: "2026-12-13T10:05:00.000Z" });
    applyChatEvent(client, "staff", ME, created(reply));
    applyChatEvent(client, "staff", ME, created(reply));
    const later = message({ thread_root_id: root.id, created_at: "2026-12-13T10:06:00.000Z", author: { ...reply.author!, id: ME } });
    applyChatEvent(client, "staff", ME, created(later));

    const thread = client.getQueryData<Pages>(keys.history(CONVERSATION))?.pages[0]?.data[0]?.thread;
    expect(thread).toMatchObject({ reply_count: 2, last_reply_at: later.created_at, participant_ids: [OTHER, ME] });
  });

  it("keeps a live message when a fetch that began before it ends afterwards", async () => {
    const client = testQueryClient();
    const older = message();
    const fresh = message();
    const key = keys.history(CONVERSATION);
    client.setQueryData(key, pages([older]));
    let calls = 0;
    let finishFirst: () => void = () => {};
    const queryFn = () => {
      calls += 1;
      // The first read began before the message was written; the second began after.
      if (calls === 1) return new Promise<Pages["pages"][number]>((resolve) => (finishFirst = () => resolve(pages([older]).pages[0]!)));
      return Promise.resolve(pages([fresh, older]).pages[0]!);
    };
    const first = client.fetchInfiniteQuery({ queryKey: key, queryFn, initialPageParam: undefined, getNextPageParam: () => undefined, staleTime: 0 });
    first.catch(() => undefined);

    applyChatEvent(client, "staff", ME, created(fresh));
    finishFirst();

    await vi.waitFor(() => expect(ids(client.getQueryData<Pages>(key))).toEqual([fresh.id, older.id]));
    expect(calls).toBe(2);
  });

  it("takes the unread totals of a staff event even when a fetch is running", async () => {
    const client = testQueryClient();
    const old: ChatUnreadTotals = { conversations: 0, messages: 0, mentions: 0, threads: 0, unanswered: 0, waiting: 0 };
    const live: ChatUnreadTotals = { ...old, conversations: 1, messages: 4 };
    client.setQueryData(keys.totals, old);
    let finish: () => void = () => {};
    void client
      .fetchQuery({ queryKey: keys.totals, queryFn: () => new Promise<ChatUnreadTotals>((resolve) => (finish = () => resolve(old))), staleTime: 0 })
      .catch(() => undefined);

    applyChatEvent(client, "staff", ME, { type: "unread.changed", conversation_id: null, data: { organisation_id: null, totals: live } } as ChatEvent);
    finish();

    await vi.waitFor(() => expect(client.getQueryData(keys.totals)).toEqual(live));
    // The cancelled fetch's old answer never comes back.
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
    expect(client.getQueryData(keys.totals)).toEqual(live);
  });

  it("takes a workshop's own totals from unread.changed and ignores another workshop's", () => {
    const client = testQueryClient();
    const partnerKeys = chatKeys("partner:northcast");
    const own: ChatUnreadTotals = { conversations: 1, messages: 1, mentions: 0, threads: 0, unanswered: 0, waiting: 0 };
    client.setQueryData(partnerKeys.totals, own);
    const changed = (organisationId: string | null, conversations: number) =>
      applyChatEvent(client, "partner:northcast", ME, {
        type: "unread.changed",
        conversation_id: null,
        data: { organisation_id: organisationId, totals: { ...own, conversations, messages: conversations } },
      } as ChatEvent);

    // One event per workshop the person belongs to: Layerline's, then staff's, change nothing here.
    changed("layerline", 9);
    changed(null, 8);
    expect(client.getQueryData(partnerKeys.totals)).toEqual(own);

    changed("northcast", 4);
    expect(client.getQueryData(partnerKeys.totals)).toEqual({ ...own, conversations: 4, messages: 4 });
  });

  it("ignores a workshop's totals in the staff scope", () => {
    const client = testQueryClient();
    const own: ChatUnreadTotals = { conversations: 1, messages: 1, mentions: 0, threads: 0, unanswered: 0, waiting: 0 };
    client.setQueryData(keys.totals, own);
    applyChatEvent(client, "staff", ME, {
      type: "unread.changed",
      conversation_id: null,
      data: { organisation_id: "northcast", totals: { ...own, conversations: 9 } },
    } as ChatEvent);
    expect(client.getQueryData(keys.totals)).toEqual(own);
  });

  it("doesn't write another workshop's conversation into a partner scope", () => {
    const client = testQueryClient();
    const partnerKeys = chatKeys("partner:northcast");
    const cached = { id: CONVERSATION, jobs: [{ group_id: "northcast-job" }] } as unknown as ChatConversation;
    client.setQueryData(partnerKeys.conversation(CONVERSATION), cached);
    const invalidate = vi.spyOn(client, "invalidateQueries");

    const fromOther = { id: CONVERSATION, jobs: [{ group_id: "layerline-job" }] } as unknown as ChatConversation;
    applyChatEvent(client, "partner:northcast", ME, {
      type: "conversation.updated",
      conversation_id: CONVERSATION,
      data: { conversation: fromOther },
    } as ChatEvent);

    expect(client.getQueryData(partnerKeys.conversation(CONVERSATION))).toBe(cached);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: partnerKeys.conversation(CONVERSATION), exact: true });

    // Staff take the event's copy.
    applyChatEvent(client, "staff", ME, { type: "conversation.updated", conversation_id: CONVERSATION, data: { conversation: fromOther } } as ChatEvent);
    expect(client.getQueryData(keys.conversation(CONVERSATION))).toBe(fromOther);
  });

  it("drops the thread, job, order and search caches of a removed conversation", () => {
    const client = testQueryClient();
    const inRemoved = message();
    const elsewhere = message({ conversation_id: "00000000-0000-4000-8000-0000000000c2" });
    client.setQueryData(keys.thread(inRemoved.id), pages([inRemoved]));
    client.setQueryData(keys.thread(elsewhere.id), pages([elsewhere]));
    client.setQueryData(keys.jobConversation("group-1"), { id: CONVERSATION });
    const invalidate = vi.spyOn(client, "invalidateQueries");

    applyChatEvent(client, "staff", ME, { type: "conversation.removed", conversation_id: CONVERSATION, data: {} } as ChatEvent);

    expect(client.getQueryData(keys.thread(inRemoved.id))).toBeUndefined();
    expect(client.getQueryData(keys.thread(elsewhere.id))).toBeDefined();
    for (const kind of ["job", "order", "search"]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [...keys.all, kind] });
    }
  });

  it("removes a conversation's caches on conversation.removed", () => {
    const client = testQueryClient();
    const target = message();
    client.setQueryData(keys.conversation(CONVERSATION), { id: CONVERSATION });
    client.setQueryData(keys.history(CONVERSATION), pages([target]));
    client.setQueryData(keys.anchored(CONVERSATION, target.id), pages([target]));
    client.setQueryData(keys.history("other-conversation"), pages([message()]));
    const invalidate = vi.spyOn(client, "invalidateQueries");

    applyChatEvent(client, "staff", ME, { type: "conversation.removed", conversation_id: CONVERSATION, data: {} } as ChatEvent);

    expect(client.getQueryData(keys.conversation(CONVERSATION))).toBeUndefined();
    expect(client.getQueryData(keys.history(CONVERSATION))).toBeUndefined();
    expect(client.getQueryData(keys.anchored(CONVERSATION, target.id))).toBeUndefined();
    expect(client.getQueryData(keys.history("other-conversation"))).toBeDefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: keys.lists });
  });
});
