"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { isApiProblem } from "@/lib/api/problem";
import { chatKeys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/provider";
import { useConversation } from "@/lib/chat/queries";
import type { ChatConversation, ChatMessage } from "@/lib/chat/types";

import { Composer } from "./composer";
import { ConversationHeader } from "./conversation-header";
import { GroupSettings, type GroupSettingsMode } from "./group-settings";
import { PinsSheet } from "./pins-sheet";
import { Timeline } from "./timeline";

/** How long the connection may be down before the line says so: a blink of the network shouldn't flash a banner. */
const RECONNECTING_AFTER_MS = 3_000;

export interface ConversationViewProps {
  id: string;
  mode: "panel" | "page";
  /** Opens at this message instead of the first unread one. */
  messageId?: string;
  /**
   * Grows each time the same message is picked again (a pin opened twice), so the timeline goes back to it after the
   * person scrolled away. The anchored window stays cached under the message, so the second jump is instant.
   */
  jumpKey?: number;
  /** Staff only: what sits between the header and the messages (the order strip). */
  renderStrip?: (conversation: ChatConversation) => ReactNode;
  onBack?: () => void;
  /** The page opens a thread beside the conversation; the panel has none (its messages send a person to the page). */
  onOpenThread?: (rootId: string) => void;
  /** The page's pins sheet hands over a pinned message in this conversation (a reply opens its thread). */
  onOpenMessage?: (message: ChatMessage) => void;
  /** Where the panel puts its close button. */
  trailing?: ReactNode;
}

/**
 * One open conversation: the header, the strip, the messages, who is typing and the composer. It tells a person when
 * the conversation isn't theirs (a 404) or stopped being (the server removed them while it was open) instead of
 * showing an empty box.
 */
export function ConversationView(props: ConversationViewProps) {
  // Nothing of one conversation (a removal, a quote being written) carries over to the next.
  return <ViewOf key={props.id} {...props} />;
}

function ViewOf({ id, mode, messageId, jumpKey = 0, renderStrip, onBack, onOpenThread, onOpenMessage, trailing }: ConversationViewProps) {
  const { api, status } = useChat();
  const client = useQueryClient();
  const removed = useRemoved(id);
  const conversation = useConversation(api, id, !removed);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  // The group's settings, opened from the header's More menu (the page only: the panel's header has none).
  const [groupMode, setGroupMode] = useState<GroupSettingsMode | null>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const reconnecting = useReconnecting(status === "reconnecting");

  if (removed) {
    return (
      <Unavailable
        words="You no longer have access to this conversation"
        onBack={onBack}
        trailing={trailing}
        mode={mode}
      />
    );
  }

  if (conversation.isPending) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4">
        <p role="status" className="sr-only">
          Loading the conversation…
        </p>
        {[0, 1, 2].map((n) => (
          <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
        ))}
      </div>
    );
  }

  // The server answers 404 for a conversation that doesn't exist and for one the person may not read. It is checked
  // before the data: a refetch that fails keeps the last data, so access lost while the conversation is open (found by
  // the minute's refresh, a resume or a send) would otherwise leave the messages and an open box on screen.
  if (isApiProblem(conversation.error) && conversation.error.status === 404) {
    return (
      <Unavailable
        words={conversation.data ? "You no longer have access to this conversation" : "This conversation isn't available to you"}
        onBack={onBack}
        trailing={trailing}
        mode={mode}
      />
    );
  }

  if (!conversation.data) {
    return (
      <div className="flex flex-1 flex-col p-4">
        <LoadFailure
          error={conversation.error}
          fallback="The conversation couldn't be loaded."
          onRetry={() => void client.invalidateQueries({ queryKey: chatKeys(api.scope).conversation(id), exact: true })}
        />
      </div>
    );
  }

  const open = conversation.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ConversationHeader
        conversation={open}
        mode={mode}
        onBack={onBack}
        trailing={trailing}
        onOpenPins={() => setPinsOpen(true)}
        onRenameGroup={() => setGroupMode("rename")}
        onGroupPeople={() => setGroupMode("people")}
        onLeaveGroup={() => setGroupMode("leave")}
      />
      {open.kind === "group" && <GroupSettings conversation={open} mode={groupMode} onMode={setGroupMode} />}
      {mode === "page" && (
        <PinsSheet open={pinsOpen} conversationId={id} onClose={() => setPinsOpen(false)} onOpenMessage={(message) => onOpenMessage?.(message)} />
      )}
      {renderStrip?.(open)}
      {reconnecting && (
        <p role="status" className="mx-3 mb-1 rounded-lg bg-ground px-3 py-1.5 text-caption text-ink-2">
          Reconnecting…
        </p>
      )}
      <Timeline key={`${messageId ?? ""}:${jumpKey}`} conversation={open} mode={mode} anchorId={messageId} onReply={setReplyTo} onOpenThread={onOpenThread} />
      <Typing id={id} />
      <Composer conversation={open} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} />
    </div>
  );
}

/** "Jonas is typing…". It keeps its height when nobody is, so the messages above don't jump. Never announced aloud. */
function Typing({ id }: { id: string }) {
  const { typingIn } = useChat();
  const names = typingIn(id).map((person) => person.name);
  let words = "";
  if (names.length === 1) words = `${names[0]} is typing…`;
  else if (names.length === 2) words = `${names[0]} and ${names[1]} are typing…`;
  else if (names.length > 2) words = "Several people are typing…";
  return <p className="min-h-5 px-4 text-caption text-ink-2">{words}</p>;
}

/** The conversation's header slot with a sentence in place of it, and a way back where there is somewhere to go. */
function Unavailable({
  words,
  onBack,
  trailing,
  mode,
}: {
  words: string;
  onBack?: () => void;
  trailing?: ReactNode;
  mode: "panel" | "page";
}) {
  return (
    <div className="flex flex-1 flex-col">
      {trailing && mode === "panel" && <div className="flex justify-end px-3 py-2">{trailing}</div>}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-14 text-center">
        <p role="status" className="text-sm text-ink">
          {words}
        </p>
        {onBack && (
          <Button type="button" variant="secondary" onClick={onBack}>
            Back to conversations
          </Button>
        )}
      </div>
    </div>
  );
}

/** True once the server has told this tab the conversation was taken away (`conversation.removed` drops it from the cache). */
function useRemoved(id: string): boolean {
  const client = useQueryClient();
  const { api } = useChat();
  const [removed, setRemoved] = useState(false);
  useEffect(() => {
    const wanted = JSON.stringify(chatKeys(api.scope).conversation(id));
    return client.getQueryCache().subscribe((event) => {
      if (event.type === "removed" && JSON.stringify(event.query.queryKey) === wanted) setRemoved(true);
    });
  }, [client, api.scope, id]);
  return removed;
}

/** True once `down` has lasted `RECONNECTING_AFTER_MS`. */
function useReconnecting(down: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!down) return;
    const timer = setTimeout(() => setLate(true), RECONNECTING_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [down]);
  return down && late;
}
