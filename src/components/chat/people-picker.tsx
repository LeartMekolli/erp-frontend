"use client";

import { useId, useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useChat } from "@/lib/chat/provider";
import { usePeople } from "@/lib/chat/queries";
import type { ChatPerson } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { SETTLE_DELAY_MS, useDebouncedValue } from "@/lib/use-debounced-value";

import { ChatAvatar } from "./chat-avatar";

/**
 * Searches the people one may write to (`GET /chat/people`, `q` matches part of a name) and lists them. A row is a
 * button: with `selected` it toggles (`aria-pressed`) and with none it just calls `onPick`. A person who is
 * inactive is listed with the word "Inactive" and can't be picked (erp-api answers 404 for a direct conversation with
 * one who isn't in the list, and 400 for a group member who isn't active staff); `blocked` says in words why someone
 * else can't be, and `already` marks people who are in the group.
 */
export function PeoplePicker({
  label,
  selected,
  blocked,
  already,
  onPick,
}: {
  label: string;
  /** The ids picked so far; leave out for a list where a click acts at once. */
  selected?: ReadonlySet<string>;
  /** Why this person can't be picked, in words, or null. */
  blocked?: (person: ChatPerson) => string | null;
  /** People already in the group being added to. */
  already?: ReadonlySet<string>;
  onPick: (person: ChatPerson) => void;
}) {
  const { api } = useChat();
  const id = useId();
  const [text, setText] = useState("");
  const q = useDebouncedValue(text.trim(), SETTLE_DELAY_MS);
  const people = usePeople(api, q || undefined);
  const found = people.data?.data;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-q`}>{label}</Label>
        <Input
          id={`${id}-q`}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          autoComplete="off"
          placeholder="Search by name"
          // erp-api's `q` is 1 to 100 characters (`conversations.service.ts:37`, `peopleQuerySchema`).
          maxLength={100}
        />
      </div>

      {people.isPending ? (
        <p role="status" className="text-sm text-ink-2">
          Loading people…
        </p>
      ) : people.isError && !people.data ? (
        <LoadFailure error={people.error} fallback="The people couldn't be loaded." onRetry={() => void people.refetch()} />
      ) : found && found.length === 0 ? (
        <p role="status" className="text-sm text-ink-2">
          {q ? "No one matches that name" : "There is no one to write to yet"}
        </p>
      ) : (
        <ul aria-label="People" className="flex flex-col gap-0.5">
          {(found ?? []).map((person) => {
            const note = person.active ? (already?.has(person.id) ? "In the group" : (blocked?.(person) ?? null)) : "Inactive";
            const picked = selected?.has(person.id) ?? false;
            return (
              <li key={person.id}>
                <button
                  type="button"
                  disabled={note !== null}
                  aria-pressed={selected ? picked : undefined}
                  onClick={() => onPick(person)}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent",
                    picked && "bg-lilac text-violet-ink hover:bg-lilac",
                  )}
                >
                  <ChatAvatar name={person.name} round className="size-8 text-xs" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium break-words">{person.name}</span>
                    {(person.kind === "partner" || note) && (
                      <span className="block text-caption text-ink-2">{[person.kind === "partner" ? "Partner" : null, note].filter(Boolean).join(" · ")}</span>
                    )}
                  </span>
                  {picked && <span className="shrink-0 text-caption font-medium">Picked</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {/* One page of names: erp-api orders them by id, so anyone past it is found by typing. */}
      {people.data?.next_cursor && <p className="text-caption text-ink-2">{MORE_BY_TYPING}</p>}
    </div>
  );
}

/** What a list of one page of names says when the server has more. */
export const MORE_BY_TYPING = "Type to find more";
