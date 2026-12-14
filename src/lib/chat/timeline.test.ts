import { describe, expect, it } from "vitest";

import type { PendingMessage } from "./outbox";
import { buildTimeline, JOIN_WITHIN_MS } from "./timeline";
import type { ChatMessage } from "./types";

const CONVERSATION = "00000000-0000-4000-8000-0000000000c1";
const ANA = { id: "00000000-0000-4000-8000-00000000000b", kind: "staff", name: "Ana", active: true, online: true, last_seen_at: null };
const BEN = { ...ANA, id: "00000000-0000-4000-8000-00000000000d", name: "Ben" };
const OPTIONS = { firstUnreadId: null, joinWithinMs: JOIN_WITHIN_MS, timeZone: "UTC" };

let counter = 0;

function message(created_at: string, overrides: Partial<ChatMessage> = {}): ChatMessage {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    conversation_id: CONVERSATION,
    kind: "user",
    author: ANA,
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
    created_at,
    ...overrides,
  } as ChatMessage;
}

function pending(clientMessageId: string, createdAt: string): PendingMessage {
  return {
    clientMessageId,
    conversationId: CONVERSATION,
    threadRootId: null,
    body: { body: "on its way" } as PendingMessage["body"],
    state: "sending",
    error: null,
    createdAt,
  };
}

const types = (items: ReturnType<typeof buildTimeline>) => items.map((item) => item.type);

describe("buildTimeline", () => {
  it("groups by day", () => {
    const items = buildTimeline(
      [message("2026-12-12T09:00:00Z"), message("2026-12-12T18:00:00Z"), message("2026-12-13T08:00:00Z")],
      [],
      OPTIONS,
    );

    expect(types(items)).toEqual(["day", "message", "message", "day", "message"]);
    // The day is the zone's: 23:30 UTC is already the next day in Auckland.
    const late = buildTimeline([message("2026-12-12T23:30:00Z")], [], { ...OPTIONS, timeZone: "Pacific/Auckland" });
    expect(late[0]).toEqual({ type: "day", date: "2026-12-12T23:30:00Z" });
    expect(types(buildTimeline([message("2026-12-12T10:00:00Z"), message("2026-12-12T23:30:00Z")], [], { ...OPTIONS, timeZone: "Pacific/Auckland" }))).toEqual([
      "day",
      "message",
      "day",
      "message",
    ]);
  });

  it("joins one person's messages within five minutes", () => {
    const items = buildTimeline(
      [
        message("2026-12-13T09:00:00Z"),
        message("2026-12-13T09:04:00Z"),
        message("2026-12-13T09:05:30Z", { author: BEN as ChatMessage["author"] }),
        message("2026-12-13T09:06:00Z", { author: BEN as ChatMessage["author"] }),
        message("2026-12-13T09:12:00Z", { author: BEN as ChatMessage["author"] }),
      ],
      [],
      OPTIONS,
    );

    const joined = items.flatMap((item) => (item.type === "message" ? [item.joined] : []));
    expect(joined).toEqual([false, true, false, true, false]);
  });

  it("never joins a system line", () => {
    const system = { event: "group_created", actor_name: "Ana", subject_name: null, new_title: null } as unknown as ChatMessage["system"];
    const items = buildTimeline(
      [message("2026-12-13T09:00:00Z"), message("2026-12-13T09:01:00Z", { system, kind: "system", author: null } as Partial<ChatMessage>), message("2026-12-13T09:02:00Z")],
      [],
      OPTIONS,
    );

    expect(items.flatMap((item) => (item.type === "message" ? [item.joined] : []))).toEqual([false, false, false]);
  });

  it("puts New before the first unread", () => {
    const messages = [message("2026-12-13T09:00:00Z"), message("2026-12-13T09:01:00Z"), message("2026-12-13T09:02:00Z")];

    const items = buildTimeline(messages, [], { ...OPTIONS, firstUnreadId: messages[1]!.id });

    expect(types(items)).toEqual(["day", "message", "new", "message", "message"]);
    // A message after the New line starts a run of its own.
    expect(items[3]).toMatchObject({ type: "message", joined: false });
    expect(items[4]).toMatchObject({ type: "message", joined: true });
  });

  it("shows pending messages after the server's", () => {
    const sent = message("2026-12-13T09:00:00Z", { client_message_id: "already-there" });

    const items = buildTimeline([sent], [pending("already-there", "2026-12-13T09:00:00Z"), pending("later", "2026-12-14T00:10:00Z")], OPTIONS);

    // The confirmed one isn't shown twice; the other follows on a new day.
    expect(types(items)).toEqual(["day", "message", "day", "pending"]);
    expect(items[3]).toMatchObject({ type: "pending", pending: { clientMessageId: "later" } });
  });
});
