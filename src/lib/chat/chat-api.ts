import { problemFrom } from "@/lib/api/problem";
import type { Page } from "@/lib/query/use-cursor-list";
import type { UploadTarget } from "@/lib/upload/upload";

import type {
  ChatArea,
  ChatScope,
  ChatConversation,
  ChatHistoryPage,
  ChatMentionItem,
  ChatMessage,
  ChatPerson,
  ChatReactionPeople,
  ChatSearchHit,
  ChatSendBody,
  ChatThreadItem,
  ChatUnreadTotals,
} from "./types";

/** The list tabs of the chat panel and page, as the spec names them. */
export interface ConversationQuery {
  tab: "all" | "orders" | "people" | "groups" | "unanswered" | "need_you";
  q?: string;
  archived?: boolean;
}

/**
 * Which window of a conversation to read (erp-api `messages.controller.ts:69`): the newest by default, `before`
 * and `cursor` older, `after` newer, `around` a message with `limit / 2` either side. `has` keeps only messages with a
 * file, a mention or a pin.
 */
export interface HistoryQuery {
  before?: string;
  after?: string;
  around?: string;
  has?: "file" | "mention" | "pin";
  cursor?: string;
  limit?: number;
}

/** What to look for across the conversations the caller can read (`messages.controller.ts:47`). */
export interface SearchQuery {
  q: string;
  conversationId?: string;
  authorId?: string;
  orderId?: string;
  /** Date-times, as erp-api reads them. */
  from?: string;
  to?: string;
  has?: "file" | "mention" | "pin";
}

/**
 * Everything a chat view needs from erp-api. Each area (staff, a partner workshop) builds its own, so the shared
 * views never name a route, a client or a permission. Every method throws erp-api's problem (`src/lib/api/problem.ts`)
 * on a failed response, so callers read `problem.code` and `errors`.
 */
export interface ChatApi {
  area: ChatArea;
  /** The cache this api's queries live in: staff, or one workshop (`chatKeys(scope)`). */
  scope: ChatScope;
  /** Who is signed in, so the client can tell its own messages and reactions. */
  meId: string;
  /** The workspace's name from `/me` (`workspace.name`): how partners name their order conversations. */
  workspaceName: string;
  /** False for staff without `file.write`: no attach button. */
  canAttach: boolean;
  /**
   * Where one file uploads. Staff: `{ area: "staff", kind }` with kind `image` for `image/*`, `document` for
   * `application/pdf`, `other` otherwise (erp-api `files.service.ts:21`). Partners: `{ area: "partner", partnerId, anyType: true }`.
   */
  uploadTargetFor(file: File): UploadTarget;
  /** The types the file picker offers; null means any, for staff and partners alike. */
  acceptedFileTypes: readonly string[] | null;
  can: { inbox: boolean; moderate: boolean; groups: boolean; follow: boolean; orderLinks: boolean };
  /** Staff only: orders for the composer's `#` menu, from `GET /orders` with `q`. */
  searchOrders?(q: string): Promise<{ id: string; number: number }[]>;
  conversations(query: ConversationQuery, cursor?: string): Promise<Page<ChatConversation>>;
  conversation(id: string): Promise<ChatConversation>;
  history(id: string, query: HistoryQuery): Promise<ChatHistoryPage>;
  thread(rootId: string, cursor?: string): Promise<Page<ChatMessage>>;
  send(id: string, body: ChatSendBody): Promise<ChatMessage>;
  edit(messageId: string, body: string): Promise<ChatMessage>;
  remove(messageId: string): Promise<void>;
  react(messageId: string, emoji: string, on: boolean): Promise<void>;
  reactions(messageId: string): Promise<ChatReactionPeople[]>;
  pin(messageId: string, on: boolean): Promise<void>;
  pins(id: string, cursor?: string): Promise<Page<ChatMessage>>;
  save(messageId: string, on: boolean): Promise<void>;
  saved(cursor?: string): Promise<Page<ChatMessage>>;
  read(id: string, messageId: string): Promise<void>;
  markUnread(id: string, messageId: string): Promise<void>;
  readThread(rootId: string, messageId: string): Promise<void>;
  seenBy(messageId: string): Promise<ChatPerson[]>;
  totals(): Promise<ChatUnreadTotals>;
  threads(unread: boolean, cursor?: string): Promise<Page<ChatThreadItem>>;
  mentions(unread: boolean, cursor?: string): Promise<Page<ChatMentionItem>>;
  search(query: SearchQuery, cursor?: string): Promise<Page<ChatSearchHit>>;
  people(q: string | undefined, cursor?: string): Promise<Page<ChatPerson>>;
  direct(userId: string): Promise<ChatConversation>;
  mute(id: string, until: string | null): Promise<ChatConversation>;
  archive(id: string, on: boolean): Promise<ChatConversation>;
  attachmentUrl(messageId: string, fileVersionId: string): Promise<string>;
  /** Staff only. */
  follow?(id: string, on: boolean): Promise<ChatConversation>;
  groups?: {
    create(title: string, memberIds: string[]): Promise<ChatConversation>;
    rename(id: string, title: string): Promise<ChatConversation>;
    add(id: string, userIds: string[]): Promise<ChatConversation>;
    remove(id: string, userId: string): Promise<ChatConversation>;
    leave(id: string): Promise<ChatConversation>;
  };
  /** Where a conversation's full page is. */
  pageHref(conversationId?: string): string;
}

/** How many of a list the chat asks for at a time. */
export const CHAT_PAGE_SIZE = 30;

/** The filters of a conversation list, as erp-api's query names them (`conversations.service.ts:39-47`). */
export interface ConversationFilters {
  kind?: "direct" | "group" | "order";
  unanswered?: "true";
  need_you?: "true";
  archived?: "true";
  q?: string;
}

/**
 * A tab as erp-api's query: People is `kind=direct`, Orders `kind=order`, Groups `kind=group`, Unanswered
 * `unanswered=true`, Need you `need_you=true`. `withUnanswered` is false for partners, whose route has no such filter
 * (`partner-chat.controller.ts:56`); their Unanswered tab never shows.
 */
export function conversationFilters(query: ConversationQuery, withUnanswered: boolean): ConversationFilters {
  const filters: ConversationFilters = {};
  if (query.tab === "people") filters.kind = "direct";
  if (query.tab === "orders") filters.kind = "order";
  if (query.tab === "groups") filters.kind = "group";
  if (query.tab === "unanswered" && withUnanswered) filters.unanswered = "true";
  if (query.tab === "need_you") filters.need_you = "true";
  if (query.archived) filters.archived = "true";
  if (query.q) filters.q = query.q;
  return filters;
}

/** A window of history as erp-api's query: only what is set, so a first read has no filters. */
export function historyParams(query: HistoryQuery): HistoryQuery {
  const params: HistoryQuery = {};
  if (query.before) params.before = query.before;
  if (query.after) params.after = query.after;
  if (query.around) params.around = query.around;
  if (query.has) params.has = query.has;
  if (query.cursor) params.cursor = query.cursor;
  params.limit = query.limit ?? CHAT_PAGE_SIZE;
  return params;
}

/** The pieces of an openapi-fetch result the helpers below read. */
interface Result<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** What a call answered, or erp-api's problem thrown. */
export function answer<T>(result: Result<T>): T {
  if (result.data === undefined) throw problemFrom(result.error, result.response);
  return result.data;
}

/** A call that answers with no body (204): done unless it failed. */
export function succeeded(result: { error?: unknown; response: Response }): void {
  if (!result.response.ok) throw problemFrom(result.error, result.response);
}
