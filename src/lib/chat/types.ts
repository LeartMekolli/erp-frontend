/**
 * Chat's types, read from the generated API types so the shared chat code never
 * touches an API client (ESLint keeps it that way).
 */

export type {
  ChatConversation,
  ChatEvent,
  ChatHistoryPage,
  ChatMentionItem,
  ChatMessage,
  ChatPerson,
  ChatReactionPeople,
  ChatReadOnlyProblem,
  ChatSearchHit,
  ChatSendBody,
  ChatThreadItem,
  ChatUnreadTotals,
} from "@/lib/api/schema-types";

/** Which area is using chat: staff, or a partner workshop. */
export type ChatArea = "staff" | "partner";

/**
 * What a cache belongs to: staff, or one workshop (`partner:<partnerId>`). A person who works for two workshops has
 * two scopes, so one workshop's conversations never show under the other's.
 */
export type ChatScope = "staff" | `partner:${string}`;
