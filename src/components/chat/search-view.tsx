"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useId, useMemo, useState, type ReactNode } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { SearchQuery } from "@/lib/chat/chat-api";
import { chatKeys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/provider";
import { useConversations, usePeople, useSearch } from "@/lib/chat/queries";
import type { ChatSearchHit } from "@/lib/chat/types";
import { conversationAbout, conversationName } from "@/lib/chat/words";
import { timeAgo } from "@/lib/format/relative";
import { leaveArrivalNote } from "@/lib/navigation/arrival-note";
import { SETTLE_DELAY_MS, useDebouncedValue } from "@/lib/use-debounced-value";

import { MORE_BY_TYPING } from "./people-picker";

/**
 * A snippet as pieces: erp-api marks each match between `<<` and `>>` (`chat-search.service.ts` `HEADLINE`). Split
 * as text, never read as HTML, so whatever the message said stays plain words. An unclosed `<<` marks the rest.
 */
export function snippetParts(snippet: string): { text: string; marked: boolean }[] {
  const parts: { text: string; marked: boolean }[] = [];
  const [first = "", ...rest] = snippet.split("<<");
  if (first) parts.push({ text: first, marked: false });
  for (const piece of rest) {
    const [marked = "", ...after] = piece.split(">>");
    if (marked) parts.push({ text: marked, marked: true });
    const tail = after.join(">>");
    if (tail) parts.push({ text: tail, marked: false });
  }
  return parts;
}

/** A day picked in a date box, as the date-time erp-api reads: the start of that day, or its last millisecond, in the person's time. */
function dayStart(day: string): string | undefined {
  return day ? new Date(`${day}T00:00:00`).toISOString() : undefined;
}
function dayEnd(day: string): string | undefined {
  return day ? new Date(`${day}T23:59:59.999`).toISOString() : undefined;
}

const HAS_OPTIONS = [
  { value: "", label: "Anything" },
  { value: "file", label: "Has a file" },
  { value: "mention", label: "Mentions me" },
  { value: "pin", label: "Pinned" },
] as const;

/** One filter: its label above its control. */
function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={htmlFor} className="text-caption text-ink-2">
        {label}
      </Label>
      {children}
    </div>
  );
}

/**
 * A filter over a list too long for one page (people, conversations): a box that asks the server with `q`, and the
 * matches to choose from. Typing again clears the choice, as the order filter does. The server answers one page, so
 * when it has more the filter says to type to find them.
 */
function SearchableFilter({
  id,
  label,
  noun,
  anyLabel,
  text,
  onText,
  value,
  onValue,
  options,
  more,
}: {
  id: string;
  label: string;
  /** "people", "conversations": what the list of matches is called. */
  noun: string;
  anyLabel: string;
  text: string;
  onText: (text: string) => void;
  value: string;
  onValue: (value: string) => void;
  options: { value: string; label: string }[] | undefined;
  more: boolean;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <Input
        id={id}
        type="search"
        autoComplete="off"
        placeholder="Type to search"
        maxLength={100}
        value={text}
        onChange={(event) => {
          onText(event.target.value);
          onValue("");
        }}
      />
      {options && (
        <NativeSelect aria-label={`Matching ${noun}`} value={value} onChange={(event) => onValue(event.target.value)}>
          <option value="">{options.length === 0 ? `No ${noun} found` : anyLabel}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      )}
      {more && <p className="text-caption text-ink-2">{MORE_BY_TYPING}</p>}
    </Field>
  );
}

/**
 * Search across every conversation the person can read (`GET /chat/search`). It takes the place of the list and the
 * conversation. The box waits for typing to settle; the filters (from, conversation, order, dates, has) and the box
 * are React state, never in the address. Opening a hit hands its message to the conversation's page
 * (`leaveArrivalNote` then `router.push`), which opens at that message. A partner has no order filter, and the hit
 * names a partner's conversation by the workspace and its job, never an order number (`words.ts`).
 *
 * `current` is the conversation already open, so a hit there doesn't need a trip: `onOpenHere` takes the message
 * (and its thread root, for a reply) instead.
 */
export function SearchView({
  onClose,
  current = null,
  onOpenHere,
}: {
  onClose: () => void;
  current?: string | null;
  onOpenHere?: (message: { id: string; threadRootId: string | null }) => void;
}) {
  const { api } = useChat();
  const router = useRouter();
  const ids = useId();

  const [text, setText] = useState("");
  const [authorText, setAuthorText] = useState("");
  const [authorId, setAuthorId] = useState("");
  const [conversationText, setConversationText] = useState("");
  const [conversationId, setConversationId] = useState("");
  const [orderText, setOrderText] = useState("");
  const [orderId, setOrderId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [has, setHas] = useState<"" | "file" | "mention" | "pin">("");

  const q = useDebouncedValue(text.trim(), SETTLE_DELAY_MS);
  const orderQ = useDebouncedValue(orderText.trim().replace(/^#/, ""), SETTLE_DELAY_MS);
  const authorQ = useDebouncedValue(authorText.trim(), SETTLE_DELAY_MS);
  const conversationQ = useDebouncedValue(conversationText.trim(), SETTLE_DELAY_MS);

  const query = useMemo<SearchQuery>(
    () => ({
      q,
      ...(authorId ? { authorId } : {}),
      ...(conversationId ? { conversationId } : {}),
      ...(orderId ? { orderId } : {}),
      ...(dayStart(from) ? { from: dayStart(from) } : {}),
      ...(dayEnd(to) ? { to: dayEnd(to) } : {}),
      ...(has ? { has } : {}),
    }),
    [q, authorId, conversationId, orderId, from, to, has],
  );

  // Both lists are longer than a page, so each is asked for with what was typed (`q`), never read whole.
  const people = usePeople(api, authorQ || undefined);
  const conversations = useConversations(api, { tab: "all", ...(conversationQ ? { q: conversationQ } : {}) });
  // Staff only: partners have no order filter (`partner-chat.controller.ts:56`).
  const orders = useQuery({
    queryKey: chatKeys(api.scope).orderSearch(orderQ),
    queryFn: () => api.searchOrders?.(orderQ) ?? Promise.resolve([]),
    enabled: api.searchOrders !== undefined && orderQ.length > 0,
  });
  const found = useSearch(api, query);

  const open = (hit: ChatSearchHit) => {
    const { message, conversation } = hit;
    if (onOpenHere && conversation.id === current) {
      onOpenHere({ id: message.id, threadRootId: message.thread_root_id });
      return;
    }
    const href = api.pageHref(conversation.id);
    // A reply isn't in the main timeline, so it opens its thread; anything else opens at the message.
    leaveArrivalNote(href, message.thread_root_id ? { chatThread: message.thread_root_id } : { chatMessage: message.id });
    router.push(href);
  };

  const now = new Date();
  const waiting = q.length > 0 && found.isPending;
  const id = (name: string) => `${ids}-${name}`;

  return (
    <section aria-label="Search" className="flex min-h-0 flex-1 flex-col rounded-2xl bg-card">
      <div className="flex flex-col gap-3 border-b border-line p-4">
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            <ArrowLeft aria-hidden />
            Back to chat
          </Button>
          <h2 className="text-lg font-semibold">Search</h2>
        </div>
        <Input
          type="search"
          aria-label="Search messages"
          placeholder="Search messages"
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={200}
          autoFocus
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SearchableFilter
            id={id("from")}
            label="From"
            noun="people"
            anyLabel="Anyone"
            text={authorText}
            onText={setAuthorText}
            value={authorId}
            onValue={setAuthorId}
            options={people.data?.data.map((person) => ({ value: person.id, label: person.name }))}
            more={!!people.data?.next_cursor}
          />
          <SearchableFilter
            id={id("conversation")}
            label="Conversation"
            noun="conversations"
            anyLabel="Any conversation"
            text={conversationText}
            onText={setConversationText}
            value={conversationId}
            onValue={setConversationId}
            options={
              conversations.isPending
                ? undefined
                : conversations.items.map((conversation) => {
                    const about = conversationAbout(conversation, api.area);
                    const name = conversationName(conversation, api.area, api.workspaceName);
                    return { value: conversation.id, label: about ? `${name} (${about})` : name };
                  })
            }
            more={conversations.hasNextPage}
          />
          {api.searchOrders && (
            <Field label="Order" htmlFor={id("order")}>
              <Input
                id={id("order")}
                inputMode="numeric"
                placeholder="Order number"
                value={orderText}
                onChange={(event) => {
                  setOrderText(event.target.value);
                  setOrderId("");
                }}
              />
              {orderQ.length > 0 && orders.data && (
                <NativeSelect aria-label="Matching orders" value={orderId} onChange={(event) => setOrderId(event.target.value)}>
                  <option value="">{orders.data.length === 0 ? "No orders found" : "Choose an order"}</option>
                  {orders.data.map((order) => (
                    <option key={order.id} value={order.id}>
                      #{order.number}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          )}
          <Field label="Only" htmlFor={id("has")}>
            <NativeSelect id={id("has")} value={has} onChange={(event) => setHas(event.target.value as typeof has)}>
              {HAS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="From date" htmlFor={id("from-date")}>
            <Input id={id("from-date")} type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          </Field>
          <Field label="To date" htmlFor={id("to-date")}>
            <Input id={id("to-date")} type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
          </Field>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {q.length === 0 ? (
          <p className="px-4 py-14 text-center text-sm text-ink-2">Type a word to search every conversation you can read</p>
        ) : waiting ? (
          <p role="status" className="p-4 text-sm text-ink-2">
            Searching…
          </p>
        ) : found.isError && found.items.length === 0 ? (
          <div className="p-4">
            <LoadFailure error={found.error} fallback="The search couldn't be completed." onRetry={() => void found.refetch()} />
          </div>
        ) : found.items.length === 0 ? (
          <p className="px-4 py-14 text-center text-sm text-ink-2">No messages found</p>
        ) : (
          <>
            <ul aria-label="Results" className="flex flex-col p-1.5">
              {found.items.map((hit) => {
                const name = conversationName(hit.conversation, api.area, api.workspaceName);
                const about = conversationAbout(hit.conversation, api.area);
                return (
                  <li key={hit.message.id}>
                    <button
                      type="button"
                      onClick={() => open(hit)}
                      className="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet"
                    >
                      <span className="text-caption text-ink-2">
                        {hit.message.author?.name ?? "Someone"} in {name}
                        {about ? ` · ${about}` : ""} · {timeAgo(hit.message.created_at, now)}
                      </span>
                      <span className="line-clamp-3 text-sm break-words text-ink">
                        {/* erp-api cuts the snippet from the text this reader sees, tokens already in words (`chat-search.service.ts` `readableBody`). */}
                        {snippetParts(hit.snippet).map((part, index) => (
                          <Fragment key={index}>{part.marked ? <mark className="rounded-sm bg-lilac px-0.5 text-ink">{part.text}</mark> : part.text}</Fragment>
                        ))}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <ListEnd list={found} />
          </>
        )}
      </div>
    </section>
  );
}
