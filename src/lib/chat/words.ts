/**
 * The words chat uses for names, what a conversation is about, who will read a message, why a conversation is
 * read-only and what a system line says. One place, so a row, the header, the composer and a live preview agree.
 *
 * A partner never gets an order number, a customer or another partner from erp-api (`conversations.service.ts:674`), and
 * these words never add one: whatever the conversation object carries, the partner's side only uses the job and the
 * workspace's own name.
 */

import type { ChatArea, ChatConversation, ChatMessage } from "./types";

/** What a conversation is called in a list or a header. */
export function conversationName(conversation: ChatConversation, area: ChatArea, workspaceName: string): string {
  if (area === "partner") {
    return conversation.kind === "direct" ? (conversation.other_person?.name ?? "Direct message") : workspaceName;
  }
  switch (conversation.kind) {
    case "order_team":
      return "Team";
    case "order_partner":
      return conversation.partner?.name ?? "Partner";
    case "order_customer":
      return conversation.customer?.name ?? "Customer";
    case "direct":
      return conversation.other_person?.name ?? "Direct message";
    case "group":
      return conversation.title ?? "Group";
  }
}

/**
 * What an order conversation is about: "#1042 · Luna Jewels" for staff, "Job · Signet ring × 4" for a partner. Nothing for a
 * direct message or a group.
 */
export function conversationAbout(conversation: ChatConversation, area: ChatArea): string | null {
  if (conversation.kind === "direct" || conversation.kind === "group") return null;
  if (area === "partner") {
    if (conversation.kind !== "order_partner") return null;
    const jobs = (conversation.jobs ?? []).flatMap((job) => (job.product ? [`${job.product.name} × ${job.quantity}`] : []));
    return jobs.length > 0 ? `Job · ${jobs.join(", ")}` : "Job";
  }
  if (!conversation.order) return null;
  const number = `#${conversation.order.number}`;
  return conversation.customer ? `${number} · ${conversation.customer.name}` : number;
}

/** Who will read what is typed, said before it is sent: messages can't be edited away once someone has seen them. */
export function readersLine(conversation: ChatConversation, area: ChatArea, workspaceName: string): string {
  const staffOnly = "Only staff will read this";
  if (area === "partner") {
    if (conversation.kind === "direct") return `${conversation.other_person?.name ?? workspaceName} will read this`;
    return `${workspaceName} will read this`;
  }
  switch (conversation.kind) {
    case "order_team":
    case "group":
      return staffOnly;
    case "order_partner":
      return conversation.partner ? `${conversation.partner.name} will read this` : staffOnly;
    case "order_customer":
      return conversation.customer ? `${conversation.customer.name} will read this` : staffOnly;
    case "direct": {
      const other = conversation.other_person;
      return other && other.kind !== "staff" ? `${other.name} will read this` : staffOnly;
    }
  }
}

type ReadOnlyReason = NonNullable<ChatConversation["read_only_reason"]>;

/** Why the composer is replaced by a bar. `personName` is the other person of a direct message. */
export function readOnlyLine(reason: ReadOnlyReason, personName?: string | null): string {
  switch (reason) {
    case "job_ended":
      return "You can read this, but no longer write in it: the job moved on.";
    case "left_group":
      return "You left this group. You can read what was said before.";
    case "group_closed":
      return "This group is closed.";
    case "person_inactive":
      return `${personName ?? "This person"} is inactive, so you can't write here.`;
  }
}

/**
 * A message as one line of plain words, as erp-api words a preview (`conversations.service.ts` `previewOf`): empty
 * for a deleted message, the sentence of a system line, else the body with names for mentions, "@everyone" and "an
 * order" for every order (a preview never shows a number), with its spaces and line breaks run together. A row's
 * preview (cut to 140 characters) and the quote above the composer both read it, so neither shows a raw token.
 */
export function plainText(message: ChatMessage): string {
  if (message.deleted_at) return "";
  if (message.system) return systemLine(message);
  const names = new Map(message.mentions.map((mention) => [mention.user_id.toLowerCase(), mention.name]));
  return message.body
    .replace(/<@([0-9a-f-]{36})>/gi, (_, id: string) => `@${names.get(id.toLowerCase()) ?? "someone"}`)
    .replace(/<!everyone>/g, "@everyone")
    .replace(/<#order(:[0-9a-f-]{36})?>/gi, "an order")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The sentence of a system line, worded as erp-api words it for a preview (`system-messages.ts` `systemText`), so a row
 * reads the same after a live event as after a refetch. Empty for a message that isn't a system line.
 */
export function systemLine(message: ChatMessage): string {
  const line = message.system;
  if (!line) return "";
  const actor = line.actor_name ?? "Someone";
  const subject = line.subject_name ?? "someone";
  switch (line.event) {
    case "group_created":
      return `${actor} created the group`;
    case "renamed":
      return `${actor} renamed the group to ${line.new_title ?? ""}`.trim();
    case "member_added":
      return `${actor} added ${subject}`;
    case "member_removed":
      return `${actor} removed ${subject}`;
    case "member_left":
      // The person who left is the subject; an actor alone is the fallback.
      return `${line.subject_name ?? actor} left the group`;
  }
}
