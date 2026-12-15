"use client";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { useChat } from "@/lib/chat/provider";
import { useThreads } from "@/lib/chat/queries";
import type { ChatThreadItem } from "@/lib/chat/types";
import { conversationName } from "@/lib/chat/words";

import { briefOf } from "./pins-sheet";

/**
 * The threads the person follows, newest reply first (`GET /chat/threads`): each row says whose thread it is, in which
 * conversation and how many replies are new, and opens the thread (the page decides how: the pane beside the open
 * conversation, or that conversation's page with the thread handed over).
 */
export function ThreadsList({ onOpen }: { onOpen: (thread: ChatThreadItem) => void }) {
  const { api } = useChat();
  const list = useThreads(api, false);

  if (list.isPending) {
    return (
      <p role="status" className="p-4 text-sm text-ink-2">
        Loading threads…
      </p>
    );
  }
  if (list.isError && list.items.length === 0) {
    return (
      <div className="p-4">
        <LoadFailure error={list.error} fallback="Your threads couldn't be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (list.items.length === 0) {
    return <p className="px-4 py-14 text-center text-sm text-ink-2">No threads yet</p>;
  }

  return (
    <>
      <ul aria-label="Threads" className="flex flex-col p-1.5">
        {list.items.map((thread) => {
          const where = conversationName(thread.conversation, api.area, api.workspaceName);
          const author = thread.root.author?.name ?? "Someone";
          return (
            <li key={thread.root.id}>
              <button
                type="button"
                onClick={() => onOpen(thread)}
                className="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet"
              >
                <span className="text-caption text-ink-2">
                  {author} in {where}
                  {thread.unread_count > 0 && (
                    <span className="ml-2 font-medium text-ink">
                      {thread.unread_count} {thread.unread_count === 1 ? "new reply" : "new replies"}
                    </span>
                  )}
                </span>
                {/* The root as words, as the pins and saved lists show a message: never its raw `<@…>` tokens. */}
                <span className="line-clamp-2 text-sm break-words text-ink">{briefOf(thread.root)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <ListEnd list={list} />
    </>
  );
}
