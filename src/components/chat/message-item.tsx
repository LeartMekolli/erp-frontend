"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/error-message";
import { MessageBody } from "@/lib/chat/body";
import { editableText, withTokens, type PickedToken } from "@/lib/chat/mentions";
import { formatTime } from "@/lib/format/dates";
import { useFormat } from "@/lib/format/use-format";
import { useChat } from "@/lib/chat/provider";
import { useConversation, useDeleteMessage, useEditMessage, useReact, useSeenBy } from "@/lib/chat/queries";
import type { ChatMessage } from "@/lib/chat/types";
import { systemLine } from "@/lib/chat/words";
import { leaveArrivalNote } from "@/lib/navigation/arrival-note";

import { AttachmentList } from "./attachment-list";
import { MessageActions } from "./message-actions";
import { Reactions } from "./reactions";

/** How long a finger rests on a message before its actions open. */
const LONG_PRESS_MS = 500;

const staffOrderHref = (orderId: string) => `/orders/${orderId}`;

/**
 * One message in a timeline or a thread: who and when (unless it joins the one above), its text, the message it
 * quotes, its files, reactions, replies and who has seen it, with the actions that belong to it. Nothing here adds an
 * order or a customer: it shows only what the message itself carries, which for a partner holds neither.
 */
export function MessageItem({
  message,
  joined,
  mode,
  onReply,
  onOpenThread,
  isLastOwn,
  inThread = false,
}: {
  message: ChatMessage;
  joined: boolean;
  mode: "panel" | "page";
  onReply: (message: ChatMessage) => void;
  onOpenThread: (rootId: string) => void;
  isLastOwn: boolean;
  /**
   * Shown inside its open thread (the root and every reply), where a "3 replies" link and "Reply in thread" would lead
   * nowhere: the pane's own box replies in it.
   */
  inThread?: boolean;
}) {
  const { api, closePanel } = useChat();
  const { timeZone } = useFormat();
  const router = useRouter();
  const conversation = useConversation(api, message.conversation_id).data;
  const edit = useEditMessage(api);
  const remove = useDeleteMessage(api);
  const react = useReact(api);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<PickedToken[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [seenOpen, setSeenOpen] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const seenBy = useSeenBy(api, message.id, seenOpen);

  // A long press holds the actions open; the next touch elsewhere puts them away.
  useEffect(() => {
    if (!shown) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setShown(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [shown]);

  if (message.system) return <p className="py-1.5 text-center text-caption text-ink-2">{systemLine(message)}</p>;

  const deleted = message.deleted_at !== null;
  const author = message.author?.name ?? "Someone";
  const rootId = message.thread_root_id ?? message.id;

  function openThread(id: string) {
    if (mode === "panel") {
      // The thread lives on the full page: hand it over out of sight, then go there.
      const href = api.pageHref(message.conversation_id);
      leaveArrivalNote(href, { chatThread: id });
      closePanel();
      router.push(href);
      return;
    }
    onOpenThread(id);
  }

  function toggleReaction(emoji: string) {
    setError(null);
    react.mutate({ message, emoji }, { onError: (failure) => setError(errorMessage(failure)) });
  }

  function startEdit() {
    setError(null);
    // The box shows names, not tokens; each name keeps its token so saving sends it back unchanged.
    const editable = editableText(message);
    setDraft(editable.text);
    setPicked(editable.picked);
    setEditing(true);
  }

  function saveEdit() {
    const body = withTokens(draft.trim(), picked);
    if (body === "" || body === message.body) {
      setEditing(false);
      return;
    }
    setError(null);
    edit.mutate(
      { messageId: message.id, body },
      { onSuccess: () => setEditing(false), onError: (failure) => setError(errorMessage(failure)) },
    );
  }

  function onEditKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      saveEdit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setEditing(false);
      setError(null);
    }
  }

  function confirmDelete() {
    setError(null);
    remove.mutate(
      { message },
      {
        onSuccess: () => setConfirming(false),
        onError: (failure) => {
          setConfirming(false);
          setError(errorMessage(failure));
        },
      },
    );
  }

  return (
    <div
      ref={root}
      role="group"
      tabIndex={0}
      aria-label={`Message from ${author}`}
      onPointerDown={(event) => {
        if (event.pointerType !== "touch") return;
        press.current = setTimeout(() => setShown(true), LONG_PRESS_MS);
      }}
      onPointerUp={() => press.current && clearTimeout(press.current)}
      onPointerLeave={() => press.current && clearTimeout(press.current)}
      onPointerCancel={() => press.current && clearTimeout(press.current)}
      className={`group relative rounded-md px-1 hover:bg-panel-soft focus-visible:bg-panel-soft focus-visible:outline-2 focus-visible:outline-violet ${joined ? "py-0.5" : "pt-2 pb-0.5"}`}
    >
      {!deleted && (
        <MessageActions
          message={message}
          conversation={conversation}
          mode={mode}
          shown={shown}
          onReact={toggleReaction}
          onQuote={() => onReply(message)}
          // Inside the open thread "Reply in thread" would lead to where the person already is: it isn't offered.
          onThread={inThread ? undefined : () => openThread(rootId)}
          onEdit={startEdit}
          onDelete={() => setConfirming(true)}
          onError={setError}
          onNote={setNote}
        />
      )}
      {!joined && (
        <p className="flex items-baseline gap-2 text-sm">
          <span className="font-medium text-ink">{author}</span>
          <time dateTime={message.created_at} className="text-caption text-ink-2">
            {formatTime(message.created_at, timeZone)}
          </time>
        </p>
      )}

      {message.reply_to && (
        <blockquote className="my-0.5 border-l-2 border-line pl-2 text-caption text-ink-2">
          <span className="font-medium">{message.reply_to.author_name ?? "Someone"}</span>:{" "}
          {message.reply_to.deleted ? <em>Message deleted</em> : <span className="line-clamp-2">{message.reply_to.preview}</span>}
        </blockquote>
      )}

      {deleted ? (
        <p className="text-sm text-ink-2 italic">Message deleted</p>
      ) : editing ? (
        <div className="flex flex-col gap-1">
          <Textarea
            aria-label="Edit message"
            autoFocus
            value={draft}
            maxLength={4000}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onEditKey}
            className="min-h-16"
          />
          <p className="text-caption text-ink-2">Enter saves, Esc cancels</p>
        </div>
      ) : (
        <div className="text-sm text-ink">
          <MessageBody
            message={message}
            meId={api.meId}
            orderHref={api.area === "staff" ? staffOrderHref : null}
            // In the panel an order link closes it, as "Open order" does: on a phone it covers the page that opens.
            onNavigate={mode === "panel" ? closePanel : undefined}
          />
          {message.edited_at && <span className="ml-1 text-caption text-ink-2">(edited)</span>}
        </div>
      )}

      {!deleted && <AttachmentList message={message} />}
      {!deleted && <Reactions message={message} onToggle={toggleReaction} />}

      {!inThread && !deleted && message.thread && message.thread.reply_count > 0 && message.thread_root_id === null && (
        // `data-replies-link`: where the Chat page puts focus back when the thread it opened closes.
        // `min-h-6`: small text, but still the 24px target WCAG 2.5.8 asks for, wherever its neighbours land.
        <Button type="button" variant="link" data-replies-link onClick={() => openThread(message.id)} className="min-h-6 text-caption">
          {message.thread.reply_count === 1 ? "1 reply" : `${message.thread.reply_count} replies`}
        </Button>
      )}

      {isLastOwn && !deleted && message.seen_count > 0 && (
        <div className="text-caption text-ink-2">
          <Button type="button" variant="link" aria-expanded={seenOpen} onClick={() => setSeenOpen((open) => !open)} className="min-h-6 text-caption">
            Seen by {message.seen_count}
          </Button>
          {seenOpen && (
            <p role="status">
              {seenBy.isPending ? "Loading…" : seenBy.isError ? errorMessage(seenBy.error) : seenBy.data.map((person) => person.name).join(", ")}
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-caption text-late-ink">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="text-caption text-ink-2">
          {note}
        </p>
      )}
      {editing && edit.isPending && <p className="sr-only" role="status">Saving…</p>}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this message?</DialogTitle>
            <DialogDescription>It is removed for everyone in the conversation. This can&apos;t be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={remove.isPending} onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
