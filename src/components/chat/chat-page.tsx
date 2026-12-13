"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { useChat } from "@/lib/chat/provider";
import { useConversations, useUnreadTotals } from "@/lib/chat/queries";
import type { ChatArea, ChatConversation } from "@/lib/chat/types";

/** Every conversation, most recent activity first; the tabs come with the list (Task 11). */
const ALL = { tab: "all" } as const;

/**
 * What a row is called, until the words module (Task 9) takes over. A partner never gets a customer, another partner or
 * an order number from erp-api, so an order conversation is the workspace's own name for them.
 */
function nameOf(conversation: ChatConversation, area: ChatArea, workspaceName: string): string {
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

/** The job a partner's room is about, such as "Job · Ring band × 4"; nothing for any other room. */
function jobOf(conversation: ChatConversation, area: ChatArea): string | null {
  if (area !== "partner" || conversation.kind !== "order_partner") return null;
  const jobs = (conversation.jobs ?? []).map((job) => (job.product ? `${job.product.name} × ${job.quantity}` : null)).filter((text) => text !== null);
  return jobs.length > 0 ? `Job · ${jobs.join(", ")}` : "Job";
}

/** "5 unread in 3 conversations", or "Nothing unread". The numbers are the server's (`GET .../unread`). */
function summary(messages: number, conversations: number): string {
  if (messages === 0) return "Nothing unread";
  return `${messages} unread in ${conversations} ${conversations === 1 ? "conversation" : "conversations"}`;
}

/**
 * `/chat` and `/partner-portal/:partnerId/chat`: the title row and, for now, a plain list of the conversations with
 * their unread counts. The list's tabs, the open conversation and the tiles come in Part 2; the address of a
 * conversation (`.../chat/:conversationId`) already shows this page with that row marked.
 */
export function ChatPage() {
  const { api } = useChat();
  const { conversationId } = useParams<{ conversationId?: string }>();
  const { data: totals } = useUnreadTotals(api);
  const list = useConversations(api, ALL);

  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1">
        <h1 className="text-title font-semibold">Chat</h1>
        {totals && (
          <p role="status" className="text-sm text-ink-2">
            {summary(totals.messages, totals.conversations)}
          </p>
        )}
      </div>

      <section aria-label="Conversations" className="rounded-2xl bg-card">
        <Conversations list={list} activeId={conversationId} />
      </section>
    </>
  );
}

function Conversations({ list, activeId }: { list: ReturnType<typeof useConversations>; activeId: string | undefined }) {
  const { api } = useChat();

  if (list.isPending) {
    return (
      <div className="flex flex-col gap-2 p-3">
        <p role="status" className="sr-only">
          Loading conversations…
        </p>
        {[0, 1, 2, 3].map((n) => (
          <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
        ))}
      </div>
    );
  }

  if (list.isError && list.items.length === 0) {
    return (
      <div className="p-4">
        <LoadFailure error={list.error} fallback="Your conversations couldn't be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  }

  if (list.items.length === 0) return <p className="px-4 py-14 text-center text-sm text-ink-2">No conversations yet.</p>;

  return (
    <>
      <ul className="flex flex-col p-1.5">
        {list.items.map((conversation) => {
          const job = jobOf(conversation, api.area);
          const current = conversation.id === activeId;
          return (
            <li key={conversation.id}>
              <Link
                href={api.pageHref(conversation.id)}
                aria-current={current ? "page" : undefined}
                className="flex min-h-12 items-center gap-3 rounded-xl px-3 py-2 hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet aria-[current=page]:bg-ground"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{nameOf(conversation, api.area, api.workspaceName)}</span>
                  {job && <span className="truncate text-caption text-ink-2">{job}</span>}
                </span>
                {conversation.unread_count > 0 && (
                  <>
                    <span aria-hidden className="rounded-md bg-lilac px-1.5 text-caption font-medium text-violet-ink tabular-nums">
                      {conversation.unread_count}
                    </span>
                    <span className="sr-only">{conversation.unread_count} unread</span>
                  </>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      <ListEnd list={list} />
    </>
  );
}
