/**
 * The fake erp-api's seeded conversations, all about order #1048 (Ring band, made by Northcast Foundry for Luna
 * Jewels): a team room, the Northcast room, the Luna Jewels room, a direct conversation between the owner and
 * Ana Ruiz with a thread, and a group "Casting floor". The store loads them as plain data and works out unread
 * counts, thread follows and who is waiting for an answer the way it does for a live send.
 */

import type { ChatConversation, ChatMessage } from "../../src/lib/api/schema-types";

import type { ChatUser } from "./chat";
import { groupIdOf, uuid } from "./orders-seed";
import { NORTHCAST_ID, PARTNER, STAFF } from "./seed";

/** The order every seeded conversation is about. */
export const CHAT_SEED_ORDER = 1048;

/** Ana Ruiz placed the order (`orders-seed.ts` `placed_by`); the fake has no account for her, so the chat knows her itself. */
export const ANA: ChatUser = { id: uuid("55555555", 1), name: "Ana Ruiz", kind: "staff", permissions: ["order.read", "chat.inbox"], organisations: [] };

/** Who is online in the fake: only Ana. */
export const ONLINE_IDS: readonly string[] = [ANA.id];

const conversationId = (n: number) => uuid("c0c0c0c0", n);

export const CHAT_CONVERSATION_IDS = {
  team: conversationId(1),
  northcast: conversationId(2),
  luna: conversationId(3),
  direct: conversationId(4),
  casting: conversationId(5),
} as const;

/** A message's id: they count up, so comparing ids compares the order they were written in (erp-api uses v7 ids for the same). */
export const chatMessageId = (n: number) => uuid("c4a70000", n);

/** The ring band job that Northcast holds on order #1048's line. */
export const CHAT_SEED_GROUP_ID = groupIdOf(CHAT_SEED_ORDER, 0);

export interface SeedMessage {
  /** Its number: the id is `chatMessageId(n)`. */
  n: number;
  /** Who wrote it; none for a system line. */
  author: string | null;
  body?: string;
  hoursAgo: number;
  /** The number of the message it quotes. */
  replyTo?: number;
  /** The number of the root message of the thread it is in. */
  thread?: number;
  pinned?: boolean;
  reactions?: { emoji: string; by: string[] }[];
  deleted?: boolean;
  system?: NonNullable<ChatMessage["system"]>;
}

/** A read pointer: at one message (its number), or at the latest one. */
export type SeedPointer = number | "all";

export interface SeedConversation {
  id: string;
  kind: ChatConversation["kind"];
  title?: string;
  /** The number of the order an order conversation is about. */
  orderNumber?: number;
  partnerId?: string;
  groupIds?: string[];
  creator?: string;
  /** Who belongs to a direct conversation or a group. */
  members?: string[];
  /** Staff following an order conversation. */
  following?: string[];
  /** Where each person has read to on the main timeline. */
  reads?: Record<string, SeedPointer>;
  /** Where each person has read to in a thread, by the root's number. */
  threadReads?: Record<number, Record<string, SeedPointer>>;
  messages: SeedMessage[];
}

export function chatSeed(): SeedConversation[] {
  const owner = STAFF.id;
  const ana = ANA.id;
  const nora = PARTNER.id;
  const order = (n: number) => `<#order:${uuid("22222222", n)}>`;

  return [
    {
      id: CHAT_CONVERSATION_IDS.team,
      kind: "order_team",
      orderNumber: CHAT_SEED_ORDER,
      following: [ana, owner],
      reads: { [owner]: "all", [ana]: "all" },
      messages: [
        { n: 1, author: ana, body: `Rina asked for the polish to stay matte on ${order(CHAT_SEED_ORDER)}. Can someone tell the foundry?`, hoursAgo: 6 },
        { n: 2, author: owner, body: "Confirmed, I'll tell Northcast.", hoursAgo: 5 },
      ],
    },
    {
      // The partner's room: it reads the order as "<#order>" and never gets a number.
      id: CHAT_CONVERSATION_IDS.northcast,
      kind: "order_partner",
      orderNumber: CHAT_SEED_ORDER,
      partnerId: NORTHCAST_ID,
      groupIds: [CHAT_SEED_GROUP_ID],
      following: [owner, ana],
      // Dana has read up to her own message; the two from Northcast after it are unread, so the room is waiting for an answer.
      reads: { [owner]: 3, [ana]: 3 },
      messages: [
        { n: 3, author: owner, body: `Please confirm the ring band run is ready today. ${order(CHAT_SEED_ORDER)} is promised for it.`, hoursAgo: 4 },
        { n: 4, author: nora, body: "The casting tree is done. Polishing starts tomorrow morning.", hoursAgo: 2 },
        { n: 5, author: nora, body: "One band came out with porosity, we will recast it.", hoursAgo: 1 },
      ],
    },
    {
      id: CHAT_CONVERSATION_IDS.luna,
      kind: "order_customer",
      orderNumber: CHAT_SEED_ORDER,
      following: [ana],
      reads: { [ana]: "all" },
      messages: [{ n: 6, author: ana, body: "Your ring bands are in production and promised for today.", hoursAgo: 8 }],
    },
    {
      id: CHAT_CONVERSATION_IDS.direct,
      kind: "direct",
      creator: ana,
      members: [owner, ana],
      reads: { [owner]: "all", [ana]: "all" },
      // The owner took part in the thread and has read up to their own reply, so Ana's last one is unread.
      threadReads: { 7: { [owner]: 10, [ana]: "all" } },
      messages: [
        { n: 7, author: ana, body: "Do you have a minute to look at the casting schedule?", hoursAgo: 3 },
        { n: 8, author: owner, body: "Sure, send me what you have.", hoursAgo: 2.9 },
        { n: 9, author: ana, body: "Kiln 2 is booked until 14:00.", hoursAgo: 2.5, thread: 7 },
        { n: 10, author: owner, body: "Then let's move the tree to kiln 1.", hoursAgo: 2.4, thread: 7 },
        { n: 11, author: ana, body: "Done.", hoursAgo: 2.2, thread: 7 },
      ],
    },
    {
      id: CHAT_CONVERSATION_IDS.casting,
      kind: "group",
      title: "Casting floor",
      creator: ana,
      members: [owner, ana],
      reads: { [owner]: "all", [ana]: "all" },
      messages: [
        {
          n: 12,
          author: null,
          hoursAgo: 24,
          system: { event: "group_created", actor_name: ANA.name, subject_name: null, old_title: null, new_title: "Casting floor" },
        },
        { n: 13, author: ana, body: "Kiln 2 is free from 14:00 today.", hoursAgo: 20, pinned: true, reactions: [{ emoji: "👍", by: [owner] }] },
        { n: 14, author: ana, body: "Wrong channel, sorry.", hoursAgo: 19, deleted: true },
        // A mention in a thread: it counts as a mention for the owner and not as an unread message of the group.
        { n: 15, author: ana, body: `<@${owner}> can you move the tree batch to kiln 2?`, hoursAgo: 1.5, thread: 13 },
      ],
    },
  ];
}
