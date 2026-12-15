/**
 * The fake erp-api's chat (erp-api `src/modules/chat/`, PR #58). It keeps the rules the chat screens depend on:
 *
 * - who reads what (`chat-access.ts`): staff read direct conversations and groups they belong to, and every order
 *   conversation when they hold `order.read`, but list only the ones they follow; a partner person reads the rooms of
 *   their own workshop and direct conversations, nothing else, and what they can't read is a 404;
 * - a partner never gets an order: `order`, `partner` and `customer` are null, `<#order:id>` reads `<#order>` and
 *   `references` is empty (`conversations.service.ts:674-676`);
 * - writes in a conversation the person may read but not write in are a 409 `conversation_read_only` with a `reason`
 *   (`chat-access.ts` `requireWritable`);
 * - a repeated `client_message_id` answers the first message with `created: false` (`messages.service.ts:303-310`);
 * - unread counts the main timeline's messages after the person's pointer, and a thread reply only in `threads`
 *   (`read-state.counts.ts`); a muted or archived conversation adds nothing to the totals except mentions;
 * - an order room is waiting for staff from the first outsider message until staff write there (`bump`).
 *
 * Every write publishes the events erp-api would, to each reader, through `subscribe`. Not kept: the 429 above 30
 * sends in 10 seconds (`Answer` has no 429), presence, and typing.
 */

import type {
  ChatConversation,
  ChatEvent,
  ChatHistoryPage,
  ChatMentionItem,
  ChatMessage,
  ChatPerson,
  ChatReactionPeople,
  ChatSearchHit,
  ChatSendBody,
  ChatThreadItem,
  ChatUnreadTotals,
  Order,
} from "../../src/lib/api/schema-types";

import { ANA, ONLINE_IDS, chatMessageId, chatSeed, type SeedConversation, type SeedPointer } from "./chat-seed";
import type { Answer, OrdersStore, Page } from "./orders";
import { uuid } from "./orders-seed";
import type { PartnerJobsStore } from "./partner-jobs";
import { PARTNER_NAMES } from "./seed";

/** Someone the chat knows: the fake's accounts, and Ana Ruiz. */
export interface ChatUser {
  id: string;
  name: string;
  kind: "staff" | "partner" | "customer";
  permissions: readonly string[];
  /** The workshops of a partner person. */
  organisations: readonly string[];
}

/** Who is asking, built by the handlers from the token (and, for a partner, the workshop in the path). */
export interface ChatViewer {
  userId: string;
  kind: "staff" | "partner";
  partnerId?: string;
  permissions: readonly string[];
}

export interface ChatDeps {
  users: readonly ChatUser[];
  orders: OrdersStore;
  partnerJobs: PartnerJobsStore;
}

export type ChatListener = (userIds: string[], event: ChatEvent) => void;

type Kind = ChatConversation["kind"];
type ReadOnlyReason = NonNullable<ChatConversation["read_only_reason"]>;
type SystemLine = NonNullable<ChatMessage["system"]>;
type Reaction = ChatMessage["reactions"][number];

interface Msg {
  id: string;
  conversationId: string;
  kind: "user" | "system";
  authorId: string | null;
  /** As written: `<@user>`, `<!everyone>` and `<#order:id>` tokens in it. */
  body: string;
  mentions: string[];
  everyone: boolean;
  orders: string[];
  attachments: ChatMessage["attachments"];
  replyTo: string | null;
  threadRoot: string | null;
  clientMessageId: string | null;
  reactions: Map<string, string[]>;
  pinned: boolean;
  savedBy: Set<string>;
  system: SystemLine | null;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

interface UserState {
  lastRead: string | null;
  following: boolean;
  mutedUntil: string | null;
  archived: boolean;
}

interface Conv {
  id: string;
  kind: Kind;
  title: string | null;
  orderId: string | null;
  partnerId: string | null;
  groupIds: string[];
  creatorId: string | null;
  /** Direct conversations and groups only; a person who left stays, with `leftAt`. */
  members: Map<string, { leftAt: string | null }>;
  closed: boolean;
  /** The job behind a partner room ended: its partner reads but can't write. */
  ended: boolean;
  unansweredSince: string | null;
  states: Map<string, UserState>;
  messages: Msg[];
  createdAt: string;
}

const HOUR = 3_600_000;
const MESSAGE_MAX = 4000;
const ATTACHMENTS_MAX = 10;
const TITLE_MAX = 80;
const MEMBERS_MAX = 100;
const PREVIEW_MAX = 140;
const PARTICIPANTS_MAX = 5;
const REACTION_PEOPLE_MAX = 10;
const EMOJI_BYTES_MAX = 16;
const SEARCH_MAX = 200;
/** A list's or the people picker's `q` (`conversations.service.ts:37`). */
const LIST_SEARCH_MAX = 100;
const UUID_PATTERN = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const TOKEN = new RegExp(`<@(${UUID_PATTERN})>|<!everyone>|<#order:(${UUID_PATTERN})>`, "g");
const OUTSIDER_ROOMS: Kind[] = ["order_partner", "order_customer"];
const ORDER_KINDS: Kind[] = ["order_team", "order_partner", "order_customer"];
const NO_STATE: UserState = { lastRead: null, following: false, mutedUntil: null, archived: false };

/** The tokens of a body (`message-tokens.ts` `parseTokens`): users, `@everyone` and orders, each once. */
function parseTokens(body: string): { mentions: string[]; everyone: boolean; orders: string[] } {
  const mentions = new Set<string>();
  const orders = new Set<string>();
  let everyone = false;
  for (const match of body.matchAll(TOKEN)) {
    if (match[1]) mentions.add(match[1].toLowerCase());
    else if (match[2]) orders.add(match[2].toLowerCase());
    else everyone = true;
  }
  return { mentions: [...mentions], everyone, orders: [...orders] };
}

const fail = (status: 403 | 404 | 409, detail: string, extra: { code?: string; extensions?: Record<string, unknown> } = {}): Answer<never> => ({ ok: false, status, detail, ...extra });
const invalid = (path: string, message: string): Answer<never> => ({ ok: false, status: 400, errors: [{ path, message }] });
const ok = <T>(body: T): Answer<T> => ({ ok: true, body });
const notFound = (what = "Conversation"): Answer<never> => fail(404, `${what} not found`);

/** The limit and offset cursor every list takes, as `comments.ts` pages. */
function paging(params: URLSearchParams): { limit: number; offset: number } | Answer<never> {
  const limit = Number(params.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return invalid("limit", "must be 1 to 200");
  const offset = Number(params.get("cursor") ?? 0);
  if (!Number.isInteger(offset) || offset < 0) return invalid("cursor", "Invalid cursor");
  return { limit, offset };
}

const isFailure = (value: { limit: number; offset: number } | Answer<never>): value is Answer<never> => "ok" in value;

function slicePage<T>(all: T[], { limit, offset }: { limit: number; offset: number }): Page<T> {
  return { data: all.slice(offset, offset + limit), next_cursor: offset + limit < all.length ? String(offset + limit) : null };
}

/** A `true` or `false` query value, or an error for anything else. */
function flag(params: URLSearchParams, name: string): boolean | undefined | Answer<never> {
  const value = params.get(name);
  if (value === null) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  return invalid(name, "must be true or false");
}

const isAnswer = (value: boolean | undefined | Answer<never>): value is Answer<never> => typeof value === "object";

export function createChatStore(now: () => number, deps: ChatDeps) {
  const { orders, partnerJobs } = deps;
  const stamp = (agoMs = 0) => new Date(now() - agoMs).toISOString();
  const people = new Map<string, ChatUser>([...deps.users, ANA].map((user) => [user.id, user]));
  const convs = new Map<string, Conv>();
  const messages = new Map<string, Msg>();
  /** Who follows a thread and how far they have read it, by `<root id>:<user id>`. */
  const threadStates = new Map<string, { following: boolean; lastRead: string | null }>();
  const listeners = new Set<ChatListener>();
  let messageSeq = 1000;
  let conversationSeq = 1000;
  const nextMessageId = () => chatMessageId(++messageSeq);

  // ---- people and orders

  const nameOf = (id: string) => people.get(id)?.name ?? "Someone";
  const kindOf = (id: string) => people.get(id)?.kind ?? "staff";
  const personView = (id: string): ChatPerson => ({ id, kind: kindOf(id), name: nameOf(id), active: true, online: ONLINE_IDS.includes(id), last_seen_at: null });
  const reads = (viewer: ChatViewer) => viewer.kind === "staff" && viewer.permissions.includes("order.read");
  const partnerPeople = (partnerId: string) => [...people.values()].filter((user) => user.kind === "partner" && user.organisations.includes(partnerId)).map((user) => user.id);
  const orderOf = (id: string): Order | null => {
    const found = orders.get(id);
    return found.ok ? found.body : null;
  };

  /** The viewer a user is for a conversation: a partner person acts for the conversation's workshop. */
  function viewerFor(userId: string, partnerId?: string | null): ChatViewer {
    const user = people.get(userId);
    if (user?.kind === "partner") return { userId, kind: "partner", partnerId: partnerId ?? user.organisations[0], permissions: [] };
    return { userId, kind: "staff", permissions: user?.permissions ?? [] };
  }

  /**
   * The viewer of an event every reader of an audience gets the same copy of: nobody's `mine`, nobody's `saved`. Staff
   * split by `order.read`, because only those who hold it get an order's number (`messages.service.ts:663-683`).
   */
  type Audience = "staff" | "staff-no-orders" | "partner";
  const audienceOf = (audience: Audience, partnerId: string | null): ChatViewer =>
    audience === "partner"
      ? { userId: "", kind: "partner", partnerId: partnerId ?? undefined, permissions: [] }
      : { userId: "", kind: "staff", permissions: audience === "staff" ? ["order.read"] : [] };
  const audienceOfReader = (id: string): Audience =>
    kindOf(id) === "partner" ? "partner" : reads(viewerFor(id)) ? "staff" : "staff-no-orders";

  // ---- conversations and who reads them

  const stateFor = (c: Conv, userId: string): UserState => c.states.get(userId) ?? NO_STATE;
  function ownState(c: Conv, userId: string): UserState {
    let state = c.states.get(userId);
    if (!state) {
      state = { ...NO_STATE };
      c.states.set(userId, state);
    }
    return state;
  }
  const personKind = (c: Conv) => c.kind === "direct" || c.kind === "group";

  function newConv(init: { id?: string; kind: Kind; title?: string | null; orderId?: string | null; partnerId?: string | null; groupIds?: string[]; creatorId?: string | null; members?: string[] }): Conv {
    const c: Conv = {
      id: init.id ?? uuid("c0c0c0c0", ++conversationSeq),
      kind: init.kind,
      title: init.title ?? null,
      orderId: init.orderId ?? null,
      partnerId: init.partnerId ?? null,
      groupIds: [...(init.groupIds ?? [])],
      creatorId: init.creatorId ?? null,
      members: new Map<string, { leftAt: string | null }>((init.members ?? []).map((id) => [id, { leftAt: null }])),
      closed: false,
      ended: false,
      unansweredSince: null,
      states: new Map(),
      messages: [],
      createdAt: stamp(),
    };
    convs.set(c.id, c);
    return c;
  }

  /** Active people who read the conversation now (`chat-access.ts` `readers`). */
  function readerIds(c: Conv): string[] {
    if (personKind(c)) return [...c.members].filter(([, member]) => member.leftAt === null).map(([id]) => id);
    const staff = [...people.values()].filter((user) => user.kind === "staff" && user.permissions.includes("order.read")).map((user) => user.id);
    return c.kind === "order_partner" && c.partnerId ? [...staff, ...partnerPeople(c.partnerId)] : staff;
  }

  /** `readableWhere`: a group someone left stays readable, cut at when they left. */
  function canRead(v: ChatViewer, c: Conv): boolean {
    if (personKind(c)) return c.members.has(v.userId);
    if (v.kind === "staff") return reads(v);
    return c.kind === "order_partner" && v.partnerId !== undefined && c.partnerId === v.partnerId && people.get(v.userId)?.organisations.includes(v.partnerId) === true;
  }

  /** `listedWhere`: what the inbox lists. */
  function isListed(v: ChatViewer, c: Conv): boolean {
    if (!canRead(v, c)) return false;
    if (personKind(c)) return c.members.get(v.userId)?.leftAt === null;
    return v.kind === "partner" || stateFor(c, v.userId).following;
  }

  const readableConv = (v: ChatViewer, id: string): Conv | null => {
    const c = convs.get(id);
    return c && canRead(v, c) ? c : null;
  };

  const cutoffOf = (v: ChatViewer, c: Conv): string | null => c.members.get(v.userId)?.leftAt ?? null;

  /** `writeStates`: a group that is closed or that the person left, a direct conversation, a partner's room once its job ended. */
  function writeState(v: ChatViewer, c: Conv): { read_only: boolean; reason: ReadOnlyReason | null } {
    const open = { read_only: false, reason: null };
    const closed = (reason: ReadOnlyReason) => ({ read_only: true, reason });
    if (c.kind === "group") {
      if (c.closed) return closed("group_closed");
      return c.members.get(v.userId)?.leftAt === null ? open : closed("left_group");
    }
    if (c.kind === "order_partner" && v.kind === "partner" && c.ended) return closed("job_ended");
    return open;
  }

  const readOnlyAnswer = (reason: ReadOnlyReason | null): Answer<never> =>
    fail(409, "This conversation is read-only", { code: "conversation_read_only", extensions: { reason } });

  function requireWritable(v: ChatViewer, id: string): Answer<Conv> {
    const c = readableConv(v, id);
    if (!c) return notFound();
    const state = writeState(v, c);
    return state.read_only ? readOnlyAnswer(state.reason) : ok(c);
  }

  const isQuiet = (v: ChatViewer, c: Conv): boolean => {
    const state = stateFor(c, v.userId);
    return state.archived || (state.mutedUntil !== null && Date.parse(state.mutedUntil) > now());
  };

  // ---- messages

  /** The main timeline: messages outside threads, cut at when the person left a group. */
  function timeline(v: ChatViewer, c: Conv): Msg[] {
    const cut = cutoffOf(v, c);
    return c.messages.filter((m) => m.threadRoot === null && (cut === null || m.createdAt <= cut));
  }

  const repliesOf = (root: Msg): Msg[] => (convs.get(root.conversationId)?.messages ?? []).filter((m) => m.threadRoot === root.id);
  const threadKey = (rootId: string, userId: string) => `${rootId}:${userId}`;

  const isCounted = (m: Msg, userId: string) => m.kind === "user" && m.deletedAt === null && m.authorId !== userId;
  const isUnreadMain = (v: ChatViewer, c: Conv, m: Msg) => {
    const pointer = stateFor(c, v.userId).lastRead;
    return isCounted(m, v.userId) && (pointer === null || m.id > pointer);
  };

  function counts(v: ChatViewer, c: Conv): { unread: number; mentions: number } {
    const unread = timeline(v, c).filter((m) => isUnreadMain(v, c, m));
    return { unread: unread.length, mentions: unread.filter((m) => m.everyone || m.mentions.includes(v.userId)).length };
  }

  function threadUnread(userId: string, root: Msg): number {
    const state = threadStates.get(threadKey(root.id, userId));
    if (!state?.following) return 0;
    return repliesOf(root).filter((reply) => isCounted(reply, userId) && (state.lastRead === null || reply.id > state.lastRead)).length;
  }

  /** Unread messages that mention the person, on the timeline or in a thread, in the conversations given (`unreadMentions`). */
  function mentionedIn(v: ChatViewer, list: Conv[]): { message: Msg; unread: boolean; conv: Conv }[] {
    const found: { message: Msg; unread: boolean; conv: Conv }[] = [];
    for (const c of list) {
      const cut = cutoffOf(v, c);
      for (const m of c.messages) {
        if (!isCounted(m, v.userId) || !(m.everyone || m.mentions.includes(v.userId)) || (cut !== null && m.createdAt > cut)) continue;
        const pointer = m.threadRoot === null ? stateFor(c, v.userId).lastRead : (threadStates.get(threadKey(m.threadRoot, v.userId))?.lastRead ?? null);
        found.push({ message: m, unread: pointer === null || m.id > pointer, conv: c });
      }
    }
    return found;
  }

  /** What the badge, the tiles and `unread.changed` carry (`read-state.counts.ts` `totals`). */
  function totals(v: ChatViewer): ChatUnreadTotals {
    const listed = [...convs.values()].filter((c) => isListed(v, c));
    let conversations = 0;
    let unreadMessages = 0;
    let unreadThreads = 0;
    for (const c of listed) {
      if (isQuiet(v, c)) continue;
      const { unread } = counts(v, c);
      if (unread > 0) {
        conversations += 1;
        unreadMessages += unread;
      }
      unreadThreads += c.messages.filter((m) => m.threadRoot === null).reduce((sum, root) => sum + threadUnread(v.userId, root), 0);
    }
    const staff = v.kind === "staff";
    const waiting = staff ? listed.filter((c) => OUTSIDER_ROOMS.includes(c.kind) && c.unansweredSince !== null).length : 0;
    const inbox = staff && v.permissions.includes("chat.inbox") && reads(v);
    const unanswered = inbox ? [...convs.values()].filter((c) => OUTSIDER_ROOMS.includes(c.kind) && c.unansweredSince !== null && canRead(v, c)).length : 0;
    return {
      conversations,
      messages: unreadMessages,
      mentions: mentionedIn(v, listed).filter((hit) => hit.unread).length,
      threads: unreadThreads,
      unanswered,
      waiting,
    };
  }

  /** A body as one plain line (`message-tokens.ts` `plainBody`): an order is only "an order", a partner's too. */
  function plain(body: string): string {
    return body
      .replace(new RegExp(`<@(${UUID_PATTERN})>`, "g"), (_, id: string) => `@${people.get(id.toLowerCase())?.name ?? "someone"}`)
      .replace(/<!everyone>/g, "@everyone")
      .replace(new RegExp(`<#order:${UUID_PATTERN}>`, "g"), "an order")
      .replace(/\s+/g, " ")
      .trim();
  }
  /** A message as one reader sees it, as one line for a search snippet (`message-tokens.ts` `readableBody`). */
  function readableBody(view: ChatMessage): string {
    const names = new Map(view.mentions.map((mention) => [mention.user_id.toLowerCase(), mention.name]));
    const numbers = new Map(view.references.map((reference) => [reference.id.toLowerCase(), reference.number]));
    return view.body
      .replace(new RegExp(`<@(${UUID_PATTERN})>`, "g"), (_, id: string) => `@${names.get(id.toLowerCase()) ?? "someone"}`)
      .replace(/<!everyone>/g, "@everyone")
      .replace(new RegExp(`<#order:(${UUID_PATTERN})>`, "g"), (_, id: string) => {
        const number = numbers.get(id.toLowerCase());
        return number == null ? "an order" : `#${number}`;
      })
      .replace(/<#order>/g, "an order")
      .replace(/\s+/g, " ")
      .trim();
  }
  const cut = (text: string) => (Array.from(text).length > PREVIEW_MAX ? Array.from(text).slice(0, PREVIEW_MAX).join("") : text);

  function systemText(line: SystemLine): string {
    const actor = line.actor_name ?? "Someone";
    switch (line.event) {
      case "group_created":
        return `${actor} created the group`;
      case "renamed":
        return `${actor} renamed the group to ${line.new_title ?? ""}`.trim();
      case "member_added":
        return `${actor} added ${line.subject_name ?? "someone"}`;
      case "member_removed":
        return `${actor} removed ${line.subject_name ?? "someone"}`;
      case "member_left":
        // The person who left is the line's subject (`system-messages.ts` `systemText`).
        return `${line.subject_name ?? actor} left the group`;
    }
  }

  const previewOf = (m: Msg): string => (m.deletedAt ? "" : m.system ? systemText(m.system) : cut(plain(m.body)));

  /** Who has read a message, the author left out: a timeline message by the conversation pointer, a thread reply by the thread's. */
  function sawBy(c: Conv, m: Msg): string[] {
    if (m.kind !== "user" || m.deletedAt) return [];
    return readerIds(c).filter((id) => {
      if (id === m.authorId) return false;
      const pointer = m.threadRoot === null ? stateFor(c, id).lastRead : (threadStates.get(threadKey(m.threadRoot, id))?.lastRead ?? null);
      return pointer !== null && pointer >= m.id;
    });
  }

  function reactionGroups(v: ChatViewer, m: Msg): Reaction[] {
    return [...m.reactions]
      .filter(([, by]) => by.length > 0)
      .map(([emoji, by]) => ({ emoji, count: by.length, mine: by.includes(v.userId), user_ids: by.slice(0, REACTION_PEOPLE_MAX) }));
  }

  /** A message as `v` reads it: a partner's has `<#order>` and no references, a deleted one is a placeholder (`chat-response.ts`). */
  function messageView(v: ChatViewer, m: Msg): ChatMessage {
    const c = convs.get(m.conversationId)!;
    const deleted = m.deletedAt !== null;
    const partner = v.kind === "partner";
    const quoted = m.replyTo ? messages.get(m.replyTo) : undefined;
    let thread: ChatMessage["thread"] = null;
    if (m.threadRoot === null) {
      const replies = repliesOf(m).filter((reply) => reply.deletedAt === null);
      if (replies.length > 0) {
        const participants = [...new Set(replies.flatMap((reply) => (reply.authorId ? [reply.authorId] : [])))];
        thread = {
          reply_count: replies.length,
          last_reply_at: replies.at(-1)!.createdAt,
          participant_ids: participants.slice(0, PARTICIPANTS_MAX),
          unread_count: threadUnread(v.userId, m),
        };
      }
    }
    return {
      id: m.id,
      conversation_id: m.conversationId,
      kind: m.kind,
      author: m.authorId ? personView(m.authorId) : null,
      body: deleted ? "" : partner ? m.body.replace(new RegExp(`<#order:${UUID_PATTERN}>`, "g"), "<#order>") : m.body,
      mentions: deleted ? [] : m.mentions.map((id) => ({ user_id: id, name: nameOf(id) })),
      mentions_everyone: deleted ? false : m.everyone,
      // Partners never receive an order number or id; a staff reader without `order.read` gets the id and no number.
      references:
        deleted || partner
          ? []
          : m.orders.map((id) => ({ type: "order" as const, id, number: reads(v) ? (orderOf(id)?.number ?? null) : null })),
      attachments: deleted ? [] : m.attachments,
      reply_to: quoted ? { id: quoted.id, author_name: quoted.authorId ? nameOf(quoted.authorId) : null, preview: previewOf(quoted), deleted: quoted.deletedAt !== null } : null,
      thread_root_id: m.threadRoot,
      thread,
      reactions: deleted ? [] : reactionGroups(v, m),
      pinned: m.pinned,
      saved: m.savedBy.has(v.userId),
      seen_count: sawBy(c, m).length,
      system: m.system,
      client_message_id: m.clientMessageId,
      edited_at: m.editedAt,
      deleted_at: m.deletedAt,
      created_at: m.createdAt,
    };
  }

  function newMessage(c: Conv, init: { id?: string; authorId: string | null; body?: string; kind?: "user" | "system"; attachments?: ChatMessage["attachments"]; replyTo?: string | null; threadRoot?: string | null; clientMessageId?: string | null; system?: SystemLine | null; createdAt?: string }): Msg {
    const body = init.body ?? "";
    const tokens = parseTokens(body);
    const m: Msg = {
      id: init.id ?? nextMessageId(),
      conversationId: c.id,
      kind: init.kind ?? "user",
      authorId: init.authorId,
      body,
      mentions: tokens.mentions,
      everyone: tokens.everyone,
      orders: tokens.orders,
      attachments: init.attachments ?? [],
      replyTo: init.replyTo ?? null,
      threadRoot: init.threadRoot ?? null,
      clientMessageId: init.clientMessageId ?? null,
      reactions: new Map(),
      pinned: false,
      savedBy: new Set(),
      system: init.system ?? null,
      editedAt: null,
      deletedAt: null,
      createdAt: init.createdAt ?? stamp(),
    };
    c.messages.push(m);
    messages.set(m.id, m);
    return m;
  }

  /** A reply counts on its root; the author, the root's author and the people mentioned follow the thread (`joinThread`). */
  function joinThread(c: Conv, m: Msg) {
    if (m.threadRoot === null) return;
    const root = messages.get(m.threadRoot);
    const readers = new Set(readerIds(c));
    const followers = [m.authorId, root?.authorId, ...m.mentions.filter((id) => readers.has(id))];
    for (const id of followers) {
      if (!id) continue;
      const key = threadKey(m.threadRoot, id);
      const state = threadStates.get(key);
      if (state) state.following = true;
      else threadStates.set(key, { following: true, lastRead: null });
    }
  }

  /** Waiting for staff from the first outsider message until staff write (`bump`); a thread reply counts too. */
  function trackAnswer(c: Conv, m: Msg) {
    if (!OUTSIDER_ROOMS.includes(c.kind) || m.kind !== "user" || !m.authorId) return;
    if (kindOf(m.authorId) === "staff") c.unansweredSince = null;
    else if (c.unansweredSince === null) c.unansweredSince = m.createdAt;
  }

  function systemLine(c: Conv, line: SystemLine): Msg {
    return newMessage(c, { authorId: null, kind: "system", system: line });
  }

  // ---- views of a conversation

  function participantsOf(v: ChatViewer, c: Conv): ChatPerson[] {
    if (personKind(c)) return readerIds(c).map(personView);
    const followers = [...people.values()].filter((user) => user.kind === "staff" && stateFor(c, user.id).following).map((user) => user.id);
    if (c.kind !== "order_partner" || !c.partnerId) return followers.map(personView);
    if (v.kind === "partner") {
      const staffWhoWrote = [...new Set(c.messages.flatMap((m) => (m.authorId && m.kind === "user" && kindOf(m.authorId) === "staff" ? [m.authorId] : [])))];
      return [...partnerPeople(c.partnerId), ...staffWhoWrote].map(personView);
    }
    return [...followers, ...partnerPeople(c.partnerId)].map(personView);
  }

  function jobsOf(c: Conv): ChatConversation["jobs"] {
    if (c.kind !== "order_partner") return null;
    return c.groupIds.map((groupId) => {
      const line = orders.lineOfGroup(groupId)?.line;
      return { group_id: groupId, product: line ? { name: line.product.name } : null, quantity: line?.quantity ?? 0 };
    });
  }

  function conversationView(v: ChatViewer, c: Conv): ChatConversation {
    const state = stateFor(c, v.userId);
    const staff = v.kind === "staff";
    const order = c.orderId ? orderOf(c.orderId) : null;
    const { unread, mentions } = counts(v, c);
    const write = writeState(v, c);
    const main = timeline(v, c);
    const last = main.at(-1);
    const other = c.kind === "direct" ? readerIds(c).find((id) => id !== v.userId) : undefined;
    return {
      id: c.id,
      kind: c.kind,
      title: c.title,
      order: staff && order ? { id: order.id, number: order.number } : null,
      partner: staff && c.kind === "order_partner" && c.partnerId ? { id: c.partnerId, name: PARTNER_NAMES[c.partnerId] ?? "Workshop" } : null,
      customer: staff && order ? { id: order.customer.id, name: order.customer.name } : null,
      jobs: jobsOf(c),
      participants: participantsOf(v, c),
      other_person: other ? personView(other) : null,
      members: personKind(c) ? readerIds(c).map(personView) : [],
      last_message: last
        ? { id: last.id, author_name: last.authorId ? nameOf(last.authorId) : null, preview: previewOf(last), deleted: last.deletedAt !== null, has_attachments: last.attachments.length > 0, created_at: last.createdAt }
        : null,
      unread_count: unread,
      mention_count: mentions,
      following: staff && ORDER_KINDS.includes(c.kind) ? state.following : null,
      muted_until: state.mutedUntil !== null && Date.parse(state.mutedUntil) > now() ? state.mutedUntil : null,
      archived: state.archived,
      read_only: write.read_only,
      read_only_reason: write.reason,
      unanswered: staff && c.unansweredSince !== null,
      // Who may remove someone: a group's creator or a `chat.moderate` holder; false outside groups (`chat-response.ts:38-39`).
      can_remove_members: c.kind === "group" && (c.creatorId === v.userId || v.permissions.includes("chat.moderate")),
      last_activity_at: last?.createdAt ?? c.createdAt,
    };
  }

  // ---- events

  function emit(userIds: string[], event: ChatEvent) {
    if (userIds.length === 0) return;
    for (const listener of listeners) listener(userIds, event);
  }

  /** A message event: staff with `order.read`, staff without it and the partner readers each get their own copy. */
  function emitMessage(type: "message.created" | "message.updated" | "message.deleted", c: Conv, m: Msg) {
    const readers = readerIds(c);
    for (const audience of ["staff", "staff-no-orders", "partner"] as const) {
      const ids = readers.filter((id) => audienceOfReader(id) === audience);
      const message = messageView(audienceOf(audience, c.partnerId), m);
      const event: ChatEvent =
        type === "message.created"
          ? { type, conversation_id: c.id, data: { message } }
          : type === "message.updated"
            ? { type, conversation_id: c.id, data: { message } }
            : { type, conversation_id: c.id, data: { message } };
      emit(ids, event);
    }
  }

  /**
   * Totals for each person's sockets, as erp-api sends them (`chat-unread-events.ts` `sendTo`, `chat-viewers.ts`
   * `allForUsers`): staff get one event with a null `organisation_id`; a partner person gets one per workshop they
   * belong to, each with that workshop's totals.
   */
  function emitUnread(c: Conv, ids: string[] = readerIds(c)) {
    for (const id of ids) {
      const user = people.get(id);
      if (user?.kind === "partner") {
        for (const partnerId of user.organisations) {
          emit([id], { type: "unread.changed", conversation_id: null, data: { organisation_id: partnerId, totals: totals(viewerFor(id, partnerId)) } });
        }
      } else {
        emit([id], { type: "unread.changed", conversation_id: null, data: { organisation_id: null, totals: totals(viewerFor(id)) } });
      }
    }
  }

  /**
   * Who gets new totals after a message (`chat-unread-events.ts` `afterSend`): the readers who list the conversation,
   * the author left out, except in a partner or customer room, where the author's `waiting` changes too and staff
   * with `chat.inbox` get theirs, followed or not.
   */
  function unreadAfterSend(c: Conv, authorId: string): string[] {
    const outsiderRoom = OUTSIDER_ROOMS.includes(c.kind);
    return readerIds(c).filter((id) => {
      if (id === authorId && !outsiderRoom) return false;
      if (isListed(viewerFor(id, c.partnerId), c)) return true;
      return outsiderRoom && kindOf(id) === "staff" && (people.get(id)?.permissions.includes("chat.inbox") ?? false);
    });
  }

  /** `conversation.created` or `.updated` to each person, as they see it. */
  function emitConversation(type: "conversation.created" | "conversation.updated", c: Conv, ids: string[] = readerIds(c)) {
    for (const id of ids) {
      const conversation = conversationView(viewerFor(id, c.partnerId), c);
      emit([id], type === "conversation.created" ? { type, conversation_id: c.id, data: { conversation } } : { type, conversation_id: c.id, data: { conversation } });
    }
  }

  // ---- sending

  /** A body's tokens must name people who read the conversation; an order only staff may name (`requireTokens`). */
  function checkTokens(v: ChatViewer, c: Conv, tokens: { mentions: string[]; orders: string[] }): Answer<null> {
    const mentionable = new Set([v.userId, ...readerIds(c)]);
    if (tokens.mentions.some((id) => !mentionable.has(id))) return invalid("body", "Mentions someone who can't read this conversation");
    if (tokens.orders.length > 0 && (v.kind === "partner" || tokens.orders.some((id) => orderOf(id) === null))) return invalid("body", "References an order that isn't available");
    return ok(null);
  }

  function post(v: ChatViewer, conversationId: string, input: ChatSendBody): Answer<{ message: ChatMessage; created: boolean }> {
    const attachments = input.attachments ?? [];
    const text = input.body.trim();
    if (input.body.length > MESSAGE_MAX) return invalid("body", `must be at most ${MESSAGE_MAX} characters`);
    if (attachments.length > ATTACHMENTS_MAX) return invalid("attachments", `must be at most ${ATTACHMENTS_MAX} files`);
    if (text.length === 0 && attachments.length === 0) return invalid("body", "A message needs text or at least one attachment");

    const writable = requireWritable(v, conversationId);
    if (!writable.ok) return writable;
    const c = writable.body;

    if (input.client_message_id) {
      const existing = [...messages.values()].find((m) => m.authorId === v.userId && m.clientMessageId === input.client_message_id);
      if (existing) {
        if (existing.conversationId !== c.id) return invalid("client_message_id", "already used for a message in another conversation");
        return ok({ message: messageView(v, existing), created: false });
      }
    }

    const root = input.thread_root_id ? messages.get(input.thread_root_id) : undefined;
    if (input.thread_root_id && (!root || root.conversationId !== c.id || root.threadRoot !== null || root.kind !== "user")) return invalid("thread_root_id", "not a message of this conversation");
    const quoted = input.reply_to_message_id ? messages.get(input.reply_to_message_id) : undefined;
    if (input.reply_to_message_id && (!quoted || quoted.conversationId !== c.id)) return invalid("reply_to_message_id", "not a message of this conversation");

    const tokens = parseTokens(text);
    const checked = checkTokens(v, c, tokens);
    if (!checked.ok) return checked;

    const m = newMessage(c, {
      authorId: v.userId,
      body: text,
      attachments: attachments.map((id) => ({ file_version_id: id, name: "attachment", content_type: "application/octet-stream", size: 0 })),
      replyTo: quoted?.id ?? null,
      threadRoot: root?.id ?? null,
      clientMessageId: input.client_message_id ?? null,
    });
    trackAnswer(c, m);
    const inThread = root !== undefined;
    const own = ownState(c, v.userId);
    if (!inThread) {
      own.lastRead = m.id;
      own.archived = false;
      // A new message brings an archived conversation back for everyone but the muted.
      for (const [id, state] of c.states) {
        if (id !== v.userId && state.archived && !(state.mutedUntil !== null && Date.parse(state.mutedUntil) > now())) state.archived = false;
      }
    }
    if (v.kind === "staff" && ORDER_KINDS.includes(c.kind)) own.following = true;
    // Staff mentioned in an order conversation follow it.
    if (ORDER_KINDS.includes(c.kind)) {
      for (const id of tokens.mentions) if (id !== v.userId && kindOf(id) === "staff") ownState(c, id).following = true;
    }
    joinThread(c, m);

    emitMessage("message.created", c, m);
    emitUnread(c, unreadAfterSend(c, v.userId));
    return ok({ message: messageView(v, m), created: true });
  }

  // ---- lists

  function matchesQuery(v: ChatViewer, c: Conv, q: string): boolean {
    const needle = q.trim().toLowerCase();
    if (needle === "") return true;
    // Matched on what the viewer is shown, so a partner never finds a room by the order's number or the customer.
    const view = conversationView(v, c);
    const haystack = [view.title, view.other_person?.name, view.partner?.name, view.customer?.name, view.order ? String(view.order.number) : null, ...view.participants.map((p) => p.name), ...(view.jobs ?? []).map((job) => job.product?.name)];
    return haystack.some((text) => text?.toLowerCase().includes(needle));
  }

  function list(v: ChatViewer, params: URLSearchParams): Answer<Page<ChatConversation>> {
    const page = paging(params);
    if (isFailure(page)) return page;
    const kind = params.get("kind");
    if (kind !== null && kind !== "direct" && kind !== "group" && kind !== "order") return invalid("kind", "must be direct, group or order");
    const unread = flag(params, "unread");
    const archived = flag(params, "archived");
    const unanswered = flag(params, "unanswered");
    const needYou = flag(params, "need_you");
    if (isAnswer(unread) || isAnswer(archived) || isAnswer(unanswered) || isAnswer(needYou)) return invalid("filter", "unread, archived, unanswered and need_you must be true or false");
    if (v.kind === "partner" && params.has("order_id")) return invalid("order_id", "Unrecognized key");
    // The inbox is for staff who may read orders and hold `chat.inbox` (`conversations.service.ts`).
    if (unanswered === true && !(v.kind === "staff" && v.permissions.includes("chat.inbox") && reads(v))) return fail(403, "Requires permission chat.inbox");

    const orderId = params.get("order_id");
    const q = params.get("q")?.trim() ?? "";
    if (params.has("q") && (q.length < 1 || q.length > LIST_SEARCH_MAX)) return invalid("q", `must be 1 to ${LIST_SEARCH_MAX} characters`);
    const base = [...convs.values()].filter((c) => (unanswered === true ? OUTSIDER_ROOMS.includes(c.kind) && c.unansweredSince !== null && canRead(v, c) : isListed(v, c)));
    const rows = base
      .filter((c) => (kind === null ? true : kind === "order" ? ORDER_KINDS.includes(c.kind) : c.kind === kind))
      .filter((c) => orderId === null || c.orderId === orderId)
      .filter((c) => stateFor(c, v.userId).archived === (archived === true))
      .filter((c) => unread !== true || counts(v, c).unread > 0)
      .filter((c) => needYou !== true || mentionedIn(v, [c]).some((hit) => hit.unread) || (v.kind === "staff" && OUTSIDER_ROOMS.includes(c.kind) && c.unansweredSince !== null))
      .filter((c) => matchesQuery(v, c, q))
      .map((c) => conversationView(v, c))
      .toSorted((a, b) => b.last_activity_at.localeCompare(a.last_activity_at) || b.id.localeCompare(a.id));
    return ok(slicePage(rows, page));
  }

  /** The staff and partner people the viewer may start a direct conversation with (`ChatAccess.contacts`). */
  function contacts(v: ChatViewer): string[] {
    if (v.kind === "staff") return [...people.values()].filter((user) => user.id !== v.userId && (user.kind === "staff" || user.kind === "partner")).map((user) => user.id);
    const authors = [...convs.values()].filter((c) => canRead(v, c)).flatMap((c) => c.messages.filter((m) => m.kind === "user" && m.authorId && kindOf(m.authorId) === "staff").map((m) => m.authorId!));
    return [...new Set(authors)].filter((id) => id !== v.userId);
  }

  // ---- orders' rooms

  function ensureRoom(order: { id: string }, kind: Kind, partnerId: string | null, groupIds: string[] = []): Conv {
    let c = [...convs.values()].find((room) => room.orderId === order.id && room.kind === kind && room.partnerId === partnerId);
    c ??= newConv({ kind, orderId: order.id, partnerId });
    for (const groupId of groupIds) if (!c.groupIds.includes(groupId)) c.groupIds.push(groupId);
    return c;
  }

  /** An order's conversations: team, customer, then the partners holding a line by name (erp-api makes them as the order moves). */
  function ensureOrder(order: { id: string; lines: Order["lines"] }): Conv[] {
    const team = ensureRoom(order, "order_team", null);
    const customer = ensureRoom(order, "order_customer", null);
    const holders = new Map<string, { name: string; groupIds: string[] }>();
    for (const line of order.lines) {
      if (line.partner?.status !== "accepted") continue;
      const held = holders.get(line.partner.id) ?? { name: line.partner.name, groupIds: [] };
      if (line.group_id) held.groupIds.push(line.group_id);
      holders.set(line.partner.id, held);
    }
    const rooms = [...holders]
      .toSorted(([, a], [, b]) => a.name.localeCompare(b.name))
      .map(([partnerId, held]) => ensureRoom(order, "order_partner", partnerId, held.groupIds));
    return [team, customer, ...rooms];
  }

  // ---- seed

  const pointerOf = (c: Conv, pointer: SeedPointer): string | null => (pointer === "all" ? (c.messages.filter((m) => m.threadRoot === null).at(-1)?.id ?? null) : chatMessageId(pointer));

  function load(seed: SeedConversation) {
    const order = seed.orderNumber ? orders.all().find((row) => row.number === seed.orderNumber) : undefined;
    const c = newConv({ id: seed.id, kind: seed.kind, title: seed.title, orderId: order?.id, partnerId: seed.partnerId, groupIds: seed.groupIds, creatorId: seed.creator, members: seed.members });
    for (const s of seed.messages) {
      const m = newMessage(c, {
        id: chatMessageId(s.n),
        authorId: s.author,
        body: s.deleted ? "" : s.body,
        kind: s.system ? "system" : "user",
        replyTo: s.replyTo ? chatMessageId(s.replyTo) : null,
        threadRoot: s.thread ? chatMessageId(s.thread) : null,
        system: s.system,
        createdAt: stamp(s.hoursAgo * HOUR),
      });
      m.pinned = s.pinned ?? false;
      if (s.deleted) m.deletedAt = m.createdAt;
      for (const { emoji, by } of s.reactions ?? []) m.reactions.set(emoji, [...by]);
      if (!s.deleted) {
        trackAnswer(c, m);
        joinThread(c, m);
      }
    }
    for (const id of seed.following ?? []) ownState(c, id).following = true;
    for (const [id, pointer] of Object.entries(seed.reads ?? {})) ownState(c, id).lastRead = pointerOf(c, pointer);
    for (const [rootN, byUser] of Object.entries(seed.threadReads ?? {})) {
      const root = chatMessageId(Number(rootN));
      for (const [id, pointer] of Object.entries(byUser)) {
        const replies = c.messages.filter((m) => m.threadRoot === root);
        const lastRead = pointer === "all" ? (replies.at(-1)?.id ?? null) : chatMessageId(pointer);
        const state = threadStates.get(threadKey(root, id));
        if (state) state.lastRead = lastRead;
        else threadStates.set(threadKey(root, id), { following: true, lastRead });
      }
    }
  }
  chatSeed().forEach(load);

  // ---- lookups for the writes

  /** A message the viewer may read, with its conversation. */
  function readableMessage(v: ChatViewer, id: string): { m: Msg; c: Conv } | null {
    const m = messages.get(id);
    const c = m && readableConv(v, m.conversationId);
    if (!m || !c) return null;
    const cutoff = cutoffOf(v, c);
    return cutoff !== null && m.createdAt > cutoff ? null : { m, c };
  }

  const groupFor = (v: ChatViewer, id: string): Answer<Conv> => {
    const c = readableConv(v, id);
    return c && c.kind === "group" ? ok(c) : notFound("Group");
  };

  function checkTitle(title: string): Answer<string> {
    const text = title.trim();
    return text.length < 1 || text.length > TITLE_MAX ? invalid("title", `must be 1 to ${TITLE_MAX} characters`) : ok(text);
  }

  function checkPeople(v: ChatViewer, ids: string[], path: string): Answer<string[]> {
    const unique = [...new Set(ids)];
    if (unique.length < 1 || unique.length > MEMBERS_MAX) return invalid(path, `must be 1 to ${MEMBERS_MAX} people`);
    const known = new Set(contacts(v));
    return unique.some((id) => !known.has(id)) ? invalid(path, "Someone isn't a person you can reach") : ok(unique);
  }

  function requireStaff(v: ChatViewer): Answer<null> {
    return v.kind === "staff" ? ok(null) : fail(403, "This route is for staff");
  }

  function setRead(v: ChatViewer, c: Conv, pointer: string | null) {
    ownState(c, v.userId).lastRead = pointer;
    if (pointer !== null) {
      const read: ChatEvent = { type: "read.updated", conversation_id: c.id, data: { user_id: v.userId, last_read_message_id: pointer } };
      emit(readerIds(c), read);
    }
    emitUnread(c, [v.userId]);
  }

  /** Emits the change of one person's own state in a conversation (follow, mute, archive) to them alone. */
  function emitOwn(v: ChatViewer, c: Conv) {
    emitConversation("conversation.updated", c, [v.userId]);
    emitUnread(c, [v.userId]);
  }

  function sendAs(userId: string, conversationId: string, body: ChatSendBody): Answer<{ message: ChatMessage; created: boolean }> {
    const c = convs.get(conversationId);
    if (!c) return notFound();
    return post(viewerFor(userId, c.partnerId), conversationId, body);
  }

  /** `PUT` and `DELETE .../reactions/{emoji}`: one grapheme of at most 16 bytes; doing it twice is fine. */
  function react(v: ChatViewer, messageId: string, emoji: string, on: boolean): Answer<null> {
    const found = readableMessage(v, messageId);
    if (!found) return notFound("Message");
    const { m, c } = found;
    const segments = [...new Intl.Segmenter().segment(emoji)];
    if (segments.length !== 1 || new TextEncoder().encode(emoji).length > EMOJI_BYTES_MAX) return invalid("emoji", "must be one emoji");
    if (m.deletedAt) return fail(409, "The message was deleted", { code: "message_deleted" });
    const writable = requireWritable(v, c.id);
    if (!writable.ok) return writable;
    const by = m.reactions.get(emoji) ?? [];
    const next = on ? (by.includes(v.userId) ? by : [...by, v.userId]) : by.filter((id) => id !== v.userId);
    if (next.length === by.length) return ok(null);
    if (next.length === 0) m.reactions.delete(emoji);
    else m.reactions.set(emoji, next);
    // The same for every reader, so no `mine` and no cap (`reactionGroupEventSchema`).
    const groups = [...m.reactions].map(([key, ids]) => ({ emoji: key, count: ids.length, user_ids: ids }));
    emit(readerIds(c), { type: "reaction.changed", conversation_id: c.id, data: { message_id: m.id, reactions: groups } });
    return ok(null);
  }

  function pin(v: ChatViewer, messageId: string, pinned: boolean): Answer<null> {
    const found = readableMessage(v, messageId);
    if (!found) return notFound("Message");
    const { m, c } = found;
    if (m.deletedAt) return fail(409, "The message was deleted", { code: "message_deleted" });
    const writable = requireWritable(v, c.id);
    if (!writable.ok) return writable;
    if (m.pinned === pinned) return ok(null);
    m.pinned = pinned;
    emit(readerIds(c), { type: "pin.changed", conversation_id: c.id, data: { message_id: m.id, pinned } });
    return ok(null);
  }

  return {
    // ---- reads

    list,

    get(v: ChatViewer, id: string): Answer<ChatConversation> {
      const c = readableConv(v, id);
      return c ? ok(conversationView(v, c)) : notFound();
    },

    /** `GET .../messages`: newest first by default and with `before`, oldest first with `after`, `limit / 2` either side with `around` (`messages.controller.ts:69`). */
    history(v: ChatViewer, id: string, params: URLSearchParams): Answer<ChatHistoryPage> {
      const c = readableConv(v, id);
      if (!c) return notFound();
      const page = paging(params);
      if (isFailure(page)) return page;
      const before = params.get("before");
      const after = params.get("after");
      const around = params.get("around");
      if ([before, after, around].filter((value) => value !== null).length > 1) return invalid("around", "Use only one of before, after and around");
      const has = params.get("has");
      if (has !== null && has !== "file" && has !== "mention" && has !== "pin") return invalid("has", "must be file, mention or pin");

      const all = timeline(v, c);
      const kept = all.filter((m) => (has === "file" ? m.attachments.length > 0 : has === "mention" ? m.mentions.length > 0 || m.everyone : has === "pin" ? m.pinned : true));
      const firstUnread = all.find((m) => isUnreadMain(v, c, m))?.id ?? null;
      const view = (rows: Msg[]) => rows.map((m) => messageView(v, m));

      if (around !== null) {
        const index = kept.findIndex((m) => m.id === around);
        if (index < 0) return notFound("Message");
        const half = Math.floor(page.limit / 2);
        return ok({ data: view(kept.slice(Math.max(0, index - half), index + half + 1)), next_cursor: null, first_unread_message_id: firstUnread });
      }
      const ordered = after !== null ? kept.filter((m) => m.id > after) : kept.filter((m) => before === null || m.id < before).toReversed();
      const result = slicePage(ordered, page);
      return ok({ data: view(result.data), next_cursor: result.next_cursor, first_unread_message_id: firstUnread });
    },

    /** `GET /chat/messages/{id}/thread`: the first page starts with the root, then the replies oldest first. */
    thread(v: ChatViewer, rootId: string, cursor: string | null = null): Answer<Page<ChatMessage>> {
      const found = readableMessage(v, rootId);
      if (!found || found.m.threadRoot !== null) return notFound("Message");
      const page = paging(new URLSearchParams(cursor === null ? {} : { cursor }));
      if (isFailure(page)) return page;
      const rows = [found.m, ...repliesOf(found.m)];
      const result = slicePage(rows, page);
      return ok({ data: result.data.map((m) => messageView(v, m)), next_cursor: result.next_cursor });
    },

    totals(v: ChatViewer): ChatUnreadTotals {
      return totals(v);
    },

    people(v: ChatViewer, q: string): Answer<Page<ChatPerson>> {
      const needle = q.trim().toLowerCase();
      if (needle.length > LIST_SEARCH_MAX) return invalid("q", `must be 1 to ${LIST_SEARCH_MAX} characters`);
      const rows = contacts(v)
        .map(personView)
        .filter((person) => person.name.toLowerCase().includes(needle))
        .toSorted((a, b) => a.name.localeCompare(b.name));
      return ok({ data: rows, next_cursor: null });
    },

    /** `GET /orders/{id}/conversations`: team, customer, then partners by name, with `following` for the caller. */
    forOrder(v: ChatViewer, orderId: string): Answer<ChatConversation[]> {
      const staff = requireStaff(v);
      if (!staff.ok) return staff;
      if (!reads(v)) return fail(403, "Requires permission order.read");
      const order = orderOf(orderId);
      if (!order) return notFound("Order");
      return ok(ensureOrder(order).map((c) => conversationView(v, c)));
    },

    /** `GET .../jobs/{groupId}/conversation`: a job the workshop holds; an offer, or anyone else's job, is a 404. */
    forJob(v: ChatViewer, groupId: string): Answer<ChatConversation> {
      if (v.kind !== "partner" || !v.partnerId) return fail(403, "This route is for partner people");
      const room = [...convs.values()].find((c) => c.kind === "order_partner" && c.partnerId === v.partnerId && c.groupIds.includes(groupId));
      if (room) return canRead(v, room) ? ok(conversationView(v, room)) : notFound();
      const held = orders.lineOfGroup(groupId);
      if (!held || !partnerJobs.holds(v.partnerId, groupId)) return notFound("Job");
      const made = ensureRoom(held.order, "order_partner", v.partnerId, [groupId]);
      return canRead(v, made) ? ok(conversationView(v, made)) : notFound();
    },

    /** `GET /chat/search`: messages the viewer reads, newest first, with the match between `<<` and `>>`. */
    search(v: ChatViewer, params: URLSearchParams): Answer<Page<ChatSearchHit>> {
      const page = paging(params);
      if (isFailure(page)) return page;
      const q = params.get("q")?.trim() ?? "";
      if (q.length < 1 || q.length > SEARCH_MAX) return invalid("q", `must be 1 to ${SEARCH_MAX} characters`);
      const has = params.get("has");
      if (has !== null && has !== "file" && has !== "mention" && has !== "pin") return invalid("has", "must be file, mention or pin");
      if (v.kind === "partner" && params.has("order_id")) return invalid("order_id", "Unrecognized key");
      const needle = q.toLowerCase();
      const hits: ChatSearchHit[] = [];
      for (const c of convs.values()) {
        if (!canRead(v, c)) continue;
        if (params.get("conversation_id") && params.get("conversation_id") !== c.id) continue;
        if (params.get("order_id") && params.get("order_id") !== c.orderId) continue;
        const cutoff = cutoffOf(v, c);
        for (const m of c.messages.toReversed()) {
          if (m.kind !== "user" || m.deletedAt || (cutoff !== null && m.createdAt > cutoff)) continue;
          if (params.get("author_id") && params.get("author_id") !== m.authorId) continue;
          if (params.get("from") && m.createdAt < params.get("from")!) continue;
          if (params.get("to") && m.createdAt > params.get("to")!) continue;
          if (has === "file" && m.attachments.length === 0) continue;
          if (has === "mention" && m.mentions.length === 0 && !m.everyone) continue;
          if (has === "pin" && !m.pinned) continue;
          // erp-api matches the body and cuts the snippet from the text this reader sees (`chat-search.service.ts`
          // `readableBody`): a name for a mention, "@everyone", `#number` for an order whose number they have, else "an order".
          const text = v.kind === "partner" ? m.body.replace(new RegExp(`<#order:${UUID_PATTERN}>`, "g"), "<#order>") : m.body;
          if (!text.toLowerCase().includes(needle)) continue;
          const message = messageView(v, m);
          const readable = readableBody(message);
          const at = readable.toLowerCase().indexOf(needle);
          const snippet = at < 0 ? readable : `${readable.slice(0, at)}<<${readable.slice(at, at + needle.length)}>>${readable.slice(at + needle.length)}`;
          hits.push({ message, conversation: conversationView(v, c), snippet });
        }
      }
      return ok(slicePage(hits.toSorted((a, b) => b.message.id.localeCompare(a.message.id)), page));
    },

    /** `GET /chat/threads`: the threads the person follows in what they list, newest reply first. */
    threads(v: ChatViewer, params: URLSearchParams): Answer<Page<ChatThreadItem>> {
      const page = paging(params);
      if (isFailure(page)) return page;
      const unread = flag(params, "unread");
      if (isAnswer(unread)) return invalid("unread", "must be true or false");
      const items: { item: ChatThreadItem; at: string }[] = [];
      for (const c of convs.values()) {
        if (!isListed(v, c)) continue;
        for (const root of c.messages.filter((m) => m.threadRoot === null)) {
          if (!threadStates.get(threadKey(root.id, v.userId))?.following) continue;
          const replies = repliesOf(root).filter((reply) => reply.deletedAt === null);
          if (replies.length === 0) continue;
          const unreadCount = threadUnread(v.userId, root);
          if (unread === true && unreadCount === 0) continue;
          items.push({
            item: { root: messageView(v, root), conversation: conversationView(v, c), latest_replies: replies.slice(-2).map((reply) => messageView(v, reply)), unread_count: unreadCount },
            at: replies.at(-1)!.id,
          });
        }
      }
      return ok(slicePage(items.toSorted((a, b) => b.at.localeCompare(a.at)).map(({ item }) => item), page));
    },

    /** `GET /chat/mentions`: messages that name the person, or `@everyone`, thread replies included, newest first. */
    mentions(v: ChatViewer, params: URLSearchParams): Answer<Page<ChatMentionItem>> {
      const page = paging(params);
      if (isFailure(page)) return page;
      const unread = flag(params, "unread");
      if (isAnswer(unread)) return invalid("unread", "must be true or false");
      const listed = [...convs.values()].filter((c) => isListed(v, c));
      const rows = mentionedIn(v, listed)
        .filter((hit) => unread !== true || hit.unread)
        .toSorted((a, b) => b.message.id.localeCompare(a.message.id))
        .map((hit) => ({ message: messageView(v, hit.message), conversation: conversationView(v, hit.conv), unread: hit.unread }));
      return ok(slicePage(rows, page));
    },

    /** `GET /chat/conversations/{id}/pins`: pinned messages, newest first. */
    pins(v: ChatViewer, id: string, params: URLSearchParams): Answer<Page<ChatMessage>> {
      const c = readableConv(v, id);
      if (!c) return notFound();
      const page = paging(params);
      if (isFailure(page)) return page;
      const rows = c.messages.filter((m) => m.pinned && m.deletedAt === null).toReversed();
      return ok(slicePage(rows.map((m) => messageView(v, m)), page));
    },

    /** `GET /chat/saved`: what the person saved, in the conversations they can still read, newest first. */
    saved(v: ChatViewer, params: URLSearchParams): Answer<Page<ChatMessage>> {
      const page = paging(params);
      if (isFailure(page)) return page;
      const rows = [...messages.values()]
        .filter((m) => m.savedBy.has(v.userId) && m.deletedAt === null && readableMessage(v, m.id) !== null)
        .toSorted((a, b) => b.id.localeCompare(a.id));
      return ok(slicePage(rows.map((m) => messageView(v, m)), page));
    },

    /** `GET /chat/messages/{id}/seen-by`. */
    seenBy(v: ChatViewer, messageId: string): Answer<ChatPerson[]> {
      const found = readableMessage(v, messageId);
      return found ? ok(sawBy(found.c, found.m).map(personView)) : notFound("Message");
    },

    /** `GET /chat/messages/{id}/reactions`: who used each emoji. */
    reactions(v: ChatViewer, messageId: string): Answer<ChatReactionPeople[]> {
      const found = readableMessage(v, messageId);
      if (!found) return notFound("Message");
      return ok([...found.m.reactions].filter(([, by]) => by.length > 0).map(([emoji, by]) => ({ emoji, people: by.map(personView) })));
    },

    // ---- writes

    send: post,

    /** `PATCH /chat/messages/{id}`: the author only, never a deleted message. */
    edit(v: ChatViewer, messageId: string, body: string): Answer<ChatMessage> {
      const found = readableMessage(v, messageId);
      if (!found) return notFound("Message");
      const { m, c } = found;
      if (m.authorId !== v.userId || m.kind !== "user") return fail(403, "Only the author can edit a message");
      if (m.deletedAt) return fail(409, "The message was deleted", { code: "message_deleted" });
      const writable = requireWritable(v, c.id);
      if (!writable.ok) return writable;
      const text = body.trim();
      if (body.length > MESSAGE_MAX) return invalid("body", `must be at most ${MESSAGE_MAX} characters`);
      if (text.length === 0 && m.attachments.length === 0) return invalid("body", "A message needs text or at least one attachment");
      const tokens = parseTokens(text);
      const checked = checkTokens(v, c, tokens);
      if (!checked.ok) return checked;
      Object.assign(m, { body: text, mentions: tokens.mentions, everyone: tokens.everyone, orders: tokens.orders, editedAt: stamp() });
      emitMessage("message.updated", c, m);
      return ok(messageView(v, m));
    },

    /** `DELETE /chat/messages/{id}`: the author, or `chat.moderate` outside direct conversations; deleting twice is fine. */
    remove(v: ChatViewer, messageId: string): Answer<null> {
      const found = readableMessage(v, messageId);
      if (!found) return notFound("Message");
      const { m, c } = found;
      const moderates = v.permissions.includes("chat.moderate") && c.kind !== "direct";
      if (m.kind !== "user" || (m.authorId !== v.userId && !moderates)) return fail(403, "Only the author or a moderator can delete a message");
      if (m.deletedAt) return ok(null);
      m.deletedAt = stamp();
      m.body = "";
      m.pinned = false;
      emitMessage("message.deleted", c, m);
      emitUnread(c);
      return ok(null);
    },

    /** `PUT /chat/messages/{id}/reactions/{emoji}`: one grapheme of at most 16 bytes; reacting twice is fine. */
    react(v: ChatViewer, messageId: string, emoji: string): Answer<null> {
      return react(v, messageId, emoji, true);
    },

    unreact(v: ChatViewer, messageId: string, emoji: string): Answer<null> {
      return react(v, messageId, emoji, false);
    },

    pin(v: ChatViewer, messageId: string): Answer<null> {
      return pin(v, messageId, true);
    },

    unpin(v: ChatViewer, messageId: string): Answer<null> {
      return pin(v, messageId, false);
    },

    save(v: ChatViewer, messageId: string): Answer<null> {
      const found = readableMessage(v, messageId);
      if (!found) return notFound("Message");
      found.m.savedBy.add(v.userId);
      return ok(null);
    },

    unsave(v: ChatViewer, messageId: string): Answer<null> {
      const found = readableMessage(v, messageId);
      if (!found) return notFound("Message");
      found.m.savedBy.delete(v.userId);
      return ok(null);
    },

    /** `POST .../read`: the pointer moves forward only, to a message of the main timeline. */
    read(v: ChatViewer, id: string, messageId: string): Answer<null> {
      const c = readableConv(v, id);
      const m = messages.get(messageId);
      if (!c || !m || m.conversationId !== c.id || m.threadRoot !== null) return notFound("Message");
      const pointer = stateFor(c, v.userId).lastRead;
      if (pointer === null || m.id > pointer) setRead(v, c, m.id);
      return ok(null);
    },

    /** `POST .../unread`: the message and what follows it are unread again, so the pointer is the message before it. */
    unread(v: ChatViewer, id: string, messageId: string): Answer<null> {
      const c = readableConv(v, id);
      const m = messages.get(messageId);
      if (!c || !m || m.conversationId !== c.id || m.threadRoot !== null) return notFound("Message");
      const before = timeline(v, c).filter((row) => row.id < m.id).at(-1);
      setRead(v, c, before?.id ?? null);
      return ok(null);
    },

    /** `POST /chat/messages/{id}/thread/read`: reading a thread follows it up to its latest reply. */
    readThread(v: ChatViewer, rootId: string): Answer<null> {
      const found = readableMessage(v, rootId);
      if (!found || found.m.threadRoot !== null) return notFound("Message");
      const latest = repliesOf(found.m).at(-1)?.id ?? null;
      const key = threadKey(found.m.id, v.userId);
      const state = threadStates.get(key);
      if (state) state.lastRead = latest;
      else threadStates.set(key, { following: true, lastRead: latest });
      emitUnread(found.c, [v.userId]);
      return ok(null);
    },

    /** `POST /chat/direct`: one per pair, whoever asks first; an existing one is `created: false` (200), a new one `true` (201). */
    direct(v: ChatViewer, userId: string): Answer<{ conversation: ChatConversation; created: boolean }> {
      if (!contacts(v).includes(userId)) return notFound("Person");
      const existing = [...convs.values()].find((c) => c.kind === "direct" && c.members.has(v.userId) && c.members.has(userId));
      if (existing) return ok({ conversation: conversationView(v, existing), created: false });
      const c = newConv({ kind: "direct", creatorId: v.userId, members: [v.userId, userId] });
      emitConversation("conversation.created", c);
      return ok({ conversation: conversationView(v, c), created: true });
    },

    createGroup(v: ChatViewer, body: { title: string; member_ids: string[] }): Answer<ChatConversation> {
      const staff = requireStaff(v);
      if (!staff.ok) return staff;
      const title = checkTitle(body.title);
      if (!title.ok) return title;
      const members = checkPeople(v, body.member_ids, "member_ids");
      if (!members.ok) return members;
      const c = newConv({ kind: "group", title: title.body, creatorId: v.userId, members: [v.userId, ...members.body] });
      systemLine(c, { event: "group_created", actor_name: nameOf(v.userId), subject_name: null, old_title: null, new_title: c.title });
      emitConversation("conversation.created", c);
      return ok(conversationView(v, c));
    },

    rename(v: ChatViewer, id: string, title: string): Answer<ChatConversation> {
      const group = groupFor(v, id);
      if (!group.ok) return group;
      const c = group.body;
      const state = writeState(v, c);
      if (state.read_only) return readOnlyAnswer(state.reason);
      const text = checkTitle(title);
      if (!text.ok) return text;
      const line = systemLine(c, { event: "renamed", actor_name: nameOf(v.userId), subject_name: null, old_title: c.title, new_title: text.body });
      c.title = text.body;
      emitMessage("message.created", c, line);
      emitConversation("conversation.updated", c);
      return ok(conversationView(v, c));
    },

    addMembers(v: ChatViewer, id: string, userIds: string[]): Answer<ChatConversation> {
      const group = groupFor(v, id);
      if (!group.ok) return group;
      const c = group.body;
      const state = writeState(v, c);
      if (state.read_only) return readOnlyAnswer(state.reason);
      const added = checkPeople(v, userIds, "user_ids");
      if (!added.ok) return added;
      const joined: string[] = [];
      for (const userId of added.body) {
        if (c.members.get(userId)?.leftAt === null) continue;
        c.members.set(userId, { leftAt: null });
        joined.push(userId);
        const line = systemLine(c, { event: "member_added", actor_name: nameOf(v.userId), subject_name: nameOf(userId), old_title: null, new_title: null });
        emitMessage("message.created", c, line);
      }
      emitConversation("conversation.created", c, joined);
      emitConversation("conversation.updated", c, readerIds(c).filter((userId) => !joined.includes(userId)));
      return ok(conversationView(v, c));
    },

    /** `DELETE /chat/groups/{id}/members/{userId}`: the group's creator, or `chat.moderate`. */
    removeMember(v: ChatViewer, id: string, userId: string): Answer<ChatConversation> {
      const group = groupFor(v, id);
      if (!group.ok) return group;
      const c = group.body;
      if (c.creatorId !== v.userId && !v.permissions.includes("chat.moderate")) return fail(403, "Only the group's creator or a moderator can remove someone");
      const member = c.members.get(userId);
      if (!member || member.leftAt !== null) return notFound("Member");
      member.leftAt = stamp();
      const line = systemLine(c, { event: "member_removed", actor_name: nameOf(v.userId), subject_name: nameOf(userId), old_title: null, new_title: null });
      emitMessage("message.created", c, line);
      emit([userId], { type: "conversation.removed", conversation_id: c.id, data: {} });
      emitConversation("conversation.updated", c);
      return ok(conversationView(v, c));
    },

    leave(v: ChatViewer, id: string): Answer<ChatConversation> {
      const group = groupFor(v, id);
      if (!group.ok) return group;
      const c = group.body;
      const member = c.members.get(v.userId);
      if (!member || member.leftAt !== null) return readOnlyAnswer("left_group");
      member.leftAt = stamp();
      const line = systemLine(c, { event: "member_left", actor_name: nameOf(v.userId), subject_name: null, old_title: null, new_title: null });
      emitMessage("message.created", c, line);
      emitConversation("conversation.updated", c);
      emitConversation("conversation.updated", c, [v.userId]);
      return ok(conversationView(v, c));
    },

    /** `POST .../follow` and `.../unfollow`: order conversations only. */
    follow(v: ChatViewer, id: string, following: boolean): Answer<ChatConversation> {
      const staff = requireStaff(v);
      if (!staff.ok) return staff;
      const c = readableConv(v, id);
      if (!c) return notFound();
      if (!ORDER_KINDS.includes(c.kind)) return fail(409, "Only order conversations can be followed");
      ownState(c, v.userId).following = following;
      emitOwn(v, c);
      return ok(conversationView(v, c));
    },

    /** `POST .../mute`: until a time, or for good with `null`. */
    mute(v: ChatViewer, id: string, until: string | null): Answer<ChatConversation> {
      const c = readableConv(v, id);
      if (!c) return notFound();
      if (until !== null && Number.isNaN(Date.parse(until))) return invalid("until", "must be a date and time");
      ownState(c, v.userId).mutedUntil = until;
      emitOwn(v, c);
      return ok(conversationView(v, c));
    },

    /** `POST .../archive` and `.../unarchive`. */
    archive(v: ChatViewer, id: string, archived: boolean): Answer<ChatConversation> {
      const c = readableConv(v, id);
      if (!c) return notFound();
      ownState(c, v.userId).archived = archived;
      emitOwn(v, c);
      return ok(conversationView(v, c));
    },

    // ---- test controls

    /** A message from someone else, as if they had sent it through the API. */
    sendAs,

    /**
     * The workshop a chat notice names for its recipient (erp-api `chat-notifier.ts` `partner_id`): the conversation's
     * workshop for a partner person of it, null for staff.
     */
    noticeWorkshop(userId: string, conversationId: string): string | null {
      const c = convs.get(conversationId);
      const user = people.get(userId);
      if (!c?.partnerId || user?.kind !== "partner" || !user.organisations.includes(c.partnerId)) return null;
      return c.partnerId;
    },

    /** The job behind a partner room ended: the room turns read-only for its partner, `job_ended`. */
    endJob(groupId: string): void {
      for (const c of convs.values()) {
        if (c.kind !== "order_partner" || !c.groupIds.includes(groupId)) continue;
        c.ended = true;
        emitConversation("conversation.updated", c);
      }
    },

    /** Every write publishes the events erp-api would, to each reader. Returns what stops listening. */
    subscribe(listener: ChatListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;
