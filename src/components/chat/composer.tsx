"use client";

import { useQuery } from "@tanstack/react-query";
import { LockIcon, PaperclipIcon, SendHorizontalIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { chatKeys } from "@/lib/chat/keys";
import { distinctShown, triggerAt, withTokens, type PickedToken } from "@/lib/chat/mentions";
import { draftKey, type PendingMessage } from "@/lib/chat/outbox";
import { useChat } from "@/lib/chat/provider";
import { useSendMessage } from "@/lib/chat/queries";
import type { ChatConversation, ChatMessage, ChatReadOnlyProblem } from "@/lib/chat/types";
import { plainText, readersLine, readOnlyLine } from "@/lib/chat/words";

import { AttachmentUpload, MAX_ATTACHMENTS, type AttachedFile, type AttachmentStatus } from "./composer-attachments";
import { MentionMenu, mentionOptionId, type MentionOption } from "./mention-menu";

/** erp-api's limit on a message's text, after trimming (`messages.service.ts` `sendSchema`). */
const MAX_LENGTH = 4000;
/** The count shows from here, so it never nags a short message. */
const COUNT_FROM = 3600;

const numberFormat = new Intl.NumberFormat("en-US");

/** What one box holds besides the draft in the outbox: the caret, the mentions picked, the files and a refusal. */
interface Field {
  key: string;
  text: string;
  caret: number;
  picked: PickedToken[];
  files: AttachedFile[];
  notice: string | null;
  /** The removed message whose words this box took back (`outbox.restored`), so it is taken once. */
  restored?: PendingMessage["shown"];
}

const emptyField = (key: string, text: string): Field => ({ key, text, caret: text.length, picked: [], files: [], notice: null });

export interface ComposerProps {
  conversation: ChatConversation;
  /** Set inside a thread: what is sent is a reply to this root, and the draft is the thread's own. */
  threadRootId?: string | null;
  /** The message being quoted, shown above the box. */
  replyTo?: ChatMessage | null;
  onCancelReply?: () => void;
  /** Up on an empty box: the caller opens the person's last message for editing. */
  onEditLast?: () => void;
}

/**
 * Where a message is written. The line above the box says who will read it, always (a message can't be taken back once
 * read). A conversation the person can read but not write in shows a bar with the reason instead of the box.
 */
export function Composer({ conversation, threadRootId = null, replyTo = null, onCancelReply, onEditLast }: ComposerProps) {
  const { api, outbox, sendTyping } = useChat();
  const id = conversation.id;
  const hintId = useId();

  // The server can say the conversation is read-only before the conversation itself has been read again.
  const [refused, setRefused] = useState<{ id: string; reason: ChatReadOnlyProblem["reason"] } | null>(null);
  const onReadOnly = useCallback((reason: ChatReadOnlyProblem["reason"] | null) => setRefused({ id, reason: reason ?? null }), [id]);
  const { send } = useSendMessage(id, onReadOnly);

  // The text lives in the outbox under the conversation (or thread), so it survives switching away and back while
  // the tab is open. Switching to another key reads that key's draft.
  // The files and picked mentions belong to the box they were made in, so they start over with it (a file still
  // uploading is stopped when its row goes).
  // A message removed from the timeline after it failed comes back into an empty box with its mentions.
  const key = draftKey(id, threadRootId);
  const [field, setField] = useState<Field>(() => emptyField(key, outbox.draft(key)));
  const restored = useSyncExternalStore(
    outbox.subscribe,
    () => outbox.restored(key),
    () => undefined,
  );
  let shownField = field.key === key ? field : emptyField(key, outbox.draft(key));
  if (restored && shownField.restored !== restored) {
    shownField = { ...shownField, text: restored.text, caret: restored.text.length, picked: restored.picked, restored };
  }
  if (shownField !== field) setField(shownField);
  const { text, files, picked, notice } = shownField;
  const patch = (changes: Partial<Field>) => setField((current) => ({ ...(current.key === key ? current : shownField), ...changes }));

  // Where each file's upload is, by its local id.
  const [statuses, setStatuses] = useState<Record<string, AttachmentStatus>>({});
  const report = useCallback((fileId: string, status: AttachmentStatus) => setStatuses((current) => ({ ...current, [fileId]: status })), []);
  const versionIds = files.flatMap((item) => {
    const status = statuses[item.id];
    return status?.phase === "done" && status.versionId ? [status.versionId] : [];
  });
  // erp-api takes a version once it is uploaded; AMI waits for "done" (measured) so a file that failed is never sent.
  const uploading = versionIds.length < files.length;

  // The `@` / `#` menu the caret is in. Esc closes it for that word only.
  const [dismissed, setDismissed] = useState<{ key: string; start: number } | null>(null);
  const [active, setActive] = useState(0);
  const found = triggerAt(text, shownField.caret);
  const trigger = found && (found.char === "@" || api.searchOrders) && !(dismissed?.key === key && dismissed.start === found.start) ? found : null;
  const orderQuery = trigger?.char === "#" ? trigger.query : "";
  const orders = useQuery({
    queryKey: chatKeys(api.scope).orderSearch(orderQuery),
    queryFn: () => api.searchOrders?.(orderQuery) ?? Promise.resolve([]),
    enabled: orderQuery.length > 0 && api.searchOrders !== undefined,
  });

  const menu: (MentionOption & { shown: string; token: string })[] = [];
  if (trigger?.char === "@") {
    const needle = trigger.query.toLowerCase();
    const seen = new Set<string>([api.meId]);
    for (const person of [...conversation.participants, ...conversation.members]) {
      if (!person.active || seen.has(person.id) || !person.name.toLowerCase().includes(needle)) continue;
      seen.add(person.id);
      menu.push({ key: person.id, label: person.name, shown: `@${person.name}`, token: `<@${person.id}>` });
    }
    if (conversation.kind !== "direct" && "everyone".startsWith(needle)) {
      menu.push({ key: "everyone", label: "everyone", detail: "Notifies everyone in this conversation", shown: "@everyone", token: "<!everyone>" });
    }
  } else if (trigger?.char === "#" && orderQuery.length > 0) {
    for (const order of orders.data ?? []) menu.push({ key: order.id, label: `#${order.number}`, shown: `#${order.number}`, token: `<#order:${order.id}>` });
  }
  const shownMenu = trigger !== null && menu.length > 0;
  const activeIndex = Math.min(active, Math.max(menu.length - 1, 0));
  const menuId = `${hintId}-menu`;

  // After a pick the caret goes behind the inserted name; the box can only be told once it shows the new text.
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const caretAfter = useRef<number | null>(null);
  useEffect(() => {
    if (caretAfter.current !== null && box.current) box.current.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  });

  // What erp-api counts is what is sent, where "@Ana Kola" is a 39-character `<@uuid>` (`messages.service.ts:45`).
  const body = withTokens(text.trim(), picked);
  const length = body.length;
  const tooLong = length > MAX_LENGTH;
  const blocked = conversation.read_only || refused?.id === id;

  if (blocked) {
    const reason = conversation.read_only_reason ?? (refused?.id === id ? refused.reason : null);
    return (
      <div className="flex items-start gap-2 border-t border-line bg-ground px-4 py-3 text-sm text-ink-2">
        <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <p>{reason ? readOnlyLine(reason, conversation.other_person?.name) : "You can't write in this conversation."}</p>
      </div>
    );
  }

  function change(next: string, caret = next.length) {
    patch({ text: next, caret });
    setActive(0);
    outbox.setDraft(key, next);
    // The socket throttles what it sends.
    if (next) sendTyping(id);
  }

  function pick(index: number) {
    const option = menu[index];
    if (!trigger || !option) return;
    const before = text.slice(0, trigger.start);
    const shown = distinctShown(picked, option.shown, option.token);
    const insert = `${shown} `;
    caretAfter.current = before.length + insert.length;
    change(before + insert + text.slice(shownField.caret), before.length + insert.length);
    patch({ picked: [...picked.filter((p) => p.shown !== shown), { shown, token: option.token }] });
  }

  function addFiles(chosen: File[]) {
    const allowed = api.acceptedFileTypes;
    const fitting = allowed ? chosen.filter((file) => allowed.includes(file.type)) : chosen;
    const room = Math.max(MAX_ATTACHMENTS - files.length, 0);
    const taken = fitting.slice(0, room);
    const turnedAway = fitting.length - taken.length;
    const notes: string[] = [];
    if (fitting.length < chosen.length) notes.push("Only JPEG, PNG and WebP photos can be attached.");
    if (turnedAway > 0) {
      notes.push(`You can attach up to ${MAX_ATTACHMENTS} files. ${turnedAway} ${turnedAway === 1 ? "file wasn't" : "files weren't"} added.`);
    }
    patch({ files: [...files, ...taken.map((file) => ({ id: crypto.randomUUID(), file }))], notice: notes.join(" ") || null });
  }

  function removeFile(fileId: string) {
    patch({ files: files.filter((item) => item.id !== fileId), notice: null });
  }

  const canSend = !tooLong && !uploading && (length > 0 || files.length > 0);

  function submit() {
    if (!canSend) return;
    void send({
      text: body,
      threadRootId,
      replyToId: replyTo?.id ?? null,
      attachments: versionIds,
      shown: { text: text.trim(), picked },
    });
    change("");
    patch({ files: [], picked: [], notice: null });
    onCancelReply?.();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // While an input method is composing, Enter picks a candidate; it isn't "send".
    if (event.nativeEvent.isComposing) return;
    if (shownMenu) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((activeIndex + (event.key === "ArrowDown" ? 1 : menu.length - 1)) % menu.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pick(activeIndex);
        return;
      }
      if (event.key === "Escape" && trigger) {
        event.preventDefault();
        setDismissed({ key, start: trigger.start });
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
      return;
    }
    if (event.key === "ArrowUp" && text === "" && onEditLast) {
      event.preventDefault();
      onEditLast();
    }
  }

  return (
    <div className="flex flex-col gap-1 border-t border-line px-4 py-3">
      {replyTo && (
        <div className="flex items-start gap-2 rounded-lg border-l-2 border-line bg-ground px-2 py-1 text-caption text-ink-2">
          <p className="min-w-0 flex-1">
            <span className="font-medium">{replyTo.author?.name ?? "Someone"}</span>:{" "}
            {replyTo.deleted_at ? <em>Message deleted</em> : <span className="line-clamp-2 break-words">{plainText(replyTo)}</span>}
          </p>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Cancel reply" onClick={onCancelReply}>
            <XIcon aria-hidden />
          </Button>
        </div>
      )}

      <p className="text-caption text-ink-2">{readersLine(conversation, api.area, api.workspaceName)}</p>

      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex flex-col gap-1">
          {files.map((item) => (
            <AttachmentUpload key={item.id} item={item} target={api.uploadTargetFor(item.file)} onReport={report} onRemove={removeFile} />
          ))}
        </ul>
      )}
      {notice && (
        <p role="status" className="text-caption text-late-ink">
          {notice}
        </p>
      )}

      {shownMenu && (
        <MentionMenu id={menuId} label={trigger?.char === "@" ? "Mention someone" : "Link an order"} options={menu} active={activeIndex} onPick={pick} />
      )}
      {trigger?.char === "#" && !shownMenu && (
        <p role="status" className="text-caption text-ink-2">
          {orderQuery.length === 0 ? "Type an order number" : orders.isPending ? "Searching…" : "No orders found"}
        </p>
      )}

      <div className="flex items-end gap-2">
        {api.canAttach && (
          <>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              aria-label="Choose files"
              accept={api.acceptedFileTypes?.join(",")}
              onChange={(event) => {
                addFiles([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
            <Button type="button" variant="ghost" size="icon" aria-label="Attach files" onClick={() => picker.current?.click()}>
              <PaperclipIcon aria-hidden />
            </Button>
          </>
        )}
        <Textarea
          ref={box}
          aria-label="Message"
          aria-describedby={tooLong || length >= COUNT_FROM ? hintId : undefined}
          aria-invalid={tooLong || undefined}
          {...(shownMenu
            ? {
                role: "combobox",
                "aria-expanded": true,
                "aria-haspopup": "listbox" as const,
                "aria-autocomplete": "list" as const,
                "aria-controls": menuId,
                "aria-activedescendant": mentionOptionId(menuId, activeIndex),
              }
            : {})}
          className="max-h-40 min-h-11 flex-1 resize-none"
          rows={1}
          value={text}
          onChange={(event) => change(event.target.value, event.target.selectionStart)}
          onSelect={(event) => {
            if (event.currentTarget.selectionStart !== shownField.caret) patch({ caret: event.currentTarget.selectionStart });
          }}
          onKeyDown={onKeyDown}
        />
        <Button type="button" aria-label="Send" size="icon" disabled={!canSend} onClick={submit}>
          <SendHorizontalIcon aria-hidden />
        </Button>
      </div>

      {(tooLong || length >= COUNT_FROM) && (
        <div id={hintId} className={`flex gap-2 text-caption ${tooLong ? "text-late-ink" : "text-ink-2"}`}>
          <p>
            {numberFormat.format(length)} / {numberFormat.format(MAX_LENGTH)}
          </p>
          {tooLong && <p>Use at most 4,000 characters.</p>}
        </div>
      )}
    </div>
  );
}
