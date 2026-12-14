import type { FeedEntry, PartnerRole } from "@/lib/api/schema-types";
import { partnerRoleAtLeast } from "@/lib/auth/permissions";

import type { Destination } from "@/components/shell/notifications/bell";

import { jobHref } from "./offer-actions";
import { partnerHref } from "./nav";

/**
 * The page a partner's notification opens: the job it's about, under the workshop that holds it, or Jobs
 * when it names none; a payout opens that workshop's Earnings, for its admins and owners. A member may
 * still hold a payout notice from before erp-api sent them to admins only: theirs opens nothing.
 * Nothing for anything else.
 */
export function partnerSubjectHref(
  entry: Pick<FeedEntry, "subject" | "job" | "payout" | "chat">,
  partnerId: string,
  roleAt: (partnerId: string) => PartnerRole | undefined,
): string | null {
  // A chat notice opens its conversation on the chat page of the workshop it names (`chat.partner_id`, erp-api
  // `feed.controller.ts:28-35`), like `job.partner_id`. A notice raised before erp-api kept it names none: the workshop in use.
  if (entry.chat) {
    const chatPartnerId = entry.chat.partner_id ?? partnerId;
    return `/partner-portal/${encodeURIComponent(chatPartnerId)}/chat/${encodeURIComponent(entry.chat.conversation_id)}`;
  }
  if (entry.job) return jobHref(entry.job.partner_id, entry.job.id);
  if (entry.payout) {
    const role = roleAt(entry.payout.partner_id);
    return role && partnerRoleAtLeast(role, "admin") ? partnerHref(entry.payout.partner_id, "earnings") : null;
  }
  return entry.subject.type === "job_assignment" ? partnerHref(partnerId, "jobs") : null;
}

/**
 * What the bell does with a partner's notification: the page from `partnerSubjectHref`, and for a chat notice what
 * to open there. A reply in a thread (`chat.thread_root_id`, erp-api `feed.controller.ts:30-49`) opens that thread
 * on the chat page, handed over out of sight. A notice for another workshop than the one in use (`chat.partner_id`)
 * goes to that workshop's chat page at its message, since the panel reads the workshop in use. Any other chat notice
 * opens the panel at its message.
 */
export function partnerDestination(
  entry: Pick<FeedEntry, "subject" | "job" | "payout" | "chat">,
  partnerId: string,
  roleAt: (partnerId: string) => PartnerRole | undefined,
): Destination | null {
  const href = partnerSubjectHref(entry, partnerId, roleAt);
  if (!href) return null;
  if (!entry.chat) return { href };
  if (entry.chat.thread_root_id) return { href, note: { chatThread: entry.chat.thread_root_id } };
  if (entry.chat.partner_id && entry.chat.partner_id !== partnerId) return { href, note: { chatMessage: entry.chat.message_id } };
  return { href, chat: { conversationId: entry.chat.conversation_id, messageId: entry.chat.message_id } };
}
