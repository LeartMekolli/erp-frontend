"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import type { SentInvitation } from "@/lib/api/schema-types";
import type { SignOutReason } from "@/lib/session/client-session";

/**
 * A one-time message for the page AMI is about to open, kept out of the address (CLAUDE.md § Addresses).
 * Only for moves inside AMI: it lives in this tab's memory, so a reload or a link from outside never sees it.
 */
export type ArrivalNote = {
  /** A payout notification opens the partner's Payouts tab. */
  partnerTab?: "payouts";
  /** New order placed it: the order page says so. */
  placed?: true;
  /** Production's History linked to one of the order's pieces (a work order id): the order page opens its story. */
  piece?: string;
  /** A customer's page opened New order for them (a customer id): New order starts with them picked. */
  customer?: string;
  /** New customer made this customer: the page says so, and what became of the first person's invitation, if any. */
  created?: { invitation: SentInvitation | null };
  /** The Pricing page's "Open in Steps" handed over a step type id: `/steps` opens that step's panel once. */
  step?: string;
  /** A category's "Products in it" handed over a category id: `/catalog` opens filtered to it once. */
  catalogCategory?: string;
  /** The payment provider's answer after payout setup. */
  onboarding?: "done" | "expired";
  /** A message's "Reply in thread" from the chat panel opened the full page: it opens this thread (the root message id). */
  chatThread?: string;
  /** A chat link opened the page at this message (a message id). */
  chatMessage?: string;
  /** Sign-in: why this tab was signed out. */
  reason?: SignOutReason;
  /** Sign-in: the page to go back to, checked with `safeNext` before use. */
  next?: string;
  /** Sign-in and Forgot password: the workspace to fill in. */
  workspace?: string;
};

/**
 * How long a note stays good, in milliseconds. A move inside AMI opens its page within a moment, even on a slow
 * phone, so a note still waiting after this long belongs to a move that never arrived (the leave guard or the
 * router stopped it). Ten seconds covers a slow client navigation on a slow device and is short enough that a
 * later, unrelated visit to the same page never reads it.
 */
export const ARRIVAL_NOTE_MAX_AGE_MS = 10_000;

const notes = new Map<string, { note: ArrivalNote; leftAt: number }>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Leaves `note` for the page at `path`, replacing any note already there. Call it just before moving. */
export function leaveArrivalNote(path: string, note: ArrivalNote): void {
  notes.set(path, { note, leftAt: Date.now() });
  tell();
}

/**
 * The note waiting for `path`, or null. One older than the limit is removed here and ignored. Removing it
 * changes nothing a page can see (it already reads as none), so nobody is told.
 */
function freshNote(path: string): ArrivalNote | null {
  const entry = notes.get(path);
  if (entry === undefined) return null;
  if (Date.now() - entry.leftAt > ARRIVAL_NOTE_MAX_AGE_MS) {
    notes.delete(path);
    return null;
  }
  return entry.note;
}

/**
 * Whether a click on a link opens it in this tab: a plain left click. Cmd-, Ctrl-, Shift- and Alt-clicks open
 * another tab or window, or download, and a middle click a new tab. A note is per tab, so a link leaves one only
 * for this kind of click; otherwise it would wait here, unused, and greet the next visit to that page.
 */
export function opensHere(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Tests only: forgets every note. */
export function resetArrivalNotes(): void {
  notes.clear();
  tell();
}

/**
 * Hands the page at `path` the note left for it, once: on its first render when the note came first, or as
 * soon as one is left while the page is open (a notification for the page already on screen). `onArrive`
 * runs while rendering, so the state it sets is in the first paint; the note is deleted after that commit.
 */
export function useArrivalNote(path: string, onArrive: (note: ArrivalNote) => void): void {
  const note = useSyncExternalStore(
    subscribe,
    () => freshNote(path),
    () => null,
  );
  const [handled, setHandled] = useState<ArrivalNote | null>(null);
  if (note !== null && note !== handled) {
    setHandled(note);
    onArrive(note);
  }

  useEffect(() => {
    // Only this note: a newer one left meanwhile waits for its own render.
    if (note === null || notes.get(path)?.note !== note) return;
    notes.delete(path);
    tell();
  }, [note, path]);
}
