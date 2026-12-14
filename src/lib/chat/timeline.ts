import { dayKey } from "@/lib/format/dates";

import type { PendingMessage } from "./outbox";
import type { ChatMessage } from "./types";

/** One person's messages this close together read as one run, without repeating their name. */
export const JOIN_WITHIN_MS = 5 * 60_000;

export type TimelineItem =
  /** A day's first line; `date` is the instant of the first message of that day. */
  | { type: "day"; date: string }
  | { type: "new" }
  | { type: "message"; message: ChatMessage; joined: boolean }
  | { type: "pending"; pending: PendingMessage };

/**
 * What the timeline shows, top to bottom: `messages` oldest first with a day line where the day (in `timeZone`)
 * changes and the New line before the first unread one, then the messages still being sent. A message joins the
 * one before it when the same person wrote both on the same day within `joinWithinMs`; a system line never joins or
 * is joined. A pending message the server already confirmed (its `client_message_id` is among `messages`) isn't
 * shown twice.
 */
export function buildTimeline(
  messages: ChatMessage[],
  pending: PendingMessage[],
  options: { firstUnreadId: string | null; joinWithinMs: number; timeZone: string },
): TimelineItem[] {
  const { firstUnreadId, joinWithinMs, timeZone } = options;
  const items: TimelineItem[] = [];
  let day: string | null = null;
  let previous: ChatMessage | null = null;

  const startDay = (iso: string): boolean => {
    const key = dayKey(iso, timeZone);
    if (key === day) return false;
    day = key;
    items.push({ type: "day", date: iso });
    return true;
  };

  for (const message of messages) {
    const newDay = startDay(message.created_at);
    const isNew = message.id === firstUnreadId;
    if (isNew) items.push({ type: "new" });
    const joined =
      !newDay &&
      !isNew &&
      previous !== null &&
      !message.system &&
      !previous.system &&
      message.author !== null &&
      previous.author?.id === message.author.id &&
      Date.parse(message.created_at) - Date.parse(previous.created_at) <= joinWithinMs;
    items.push({ type: "message", message, joined });
    previous = message;
  }

  const confirmed = new Set(messages.map((message) => message.client_message_id).filter((id) => id !== null));
  for (const item of pending) {
    if (confirmed.has(item.clientMessageId)) continue;
    startDay(item.createdAt);
    items.push({ type: "pending", pending: item });
  }
  return items;
}
