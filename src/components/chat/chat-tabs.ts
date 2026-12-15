import type { ConversationQuery } from "@/lib/chat/chat-api";

/** The list tabs both the chat panel and the Chat page show (the page adds Unanswered for `chat.inbox`). */
export type TabValue = Extract<ConversationQuery["tab"], "all" | "orders" | "people" | "groups">;

/** Staff's tabs. */
export const STAFF_TABS: { value: TabValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "orders", label: "Orders" },
  { value: "people", label: "People" },
  { value: "groups", label: "Groups" },
];

/** A workshop's tabs: its orders are its jobs, and it has no groups. */
export const PARTNER_TABS: { value: TabValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "orders", label: "Jobs" },
  { value: "people", label: "People" },
];
