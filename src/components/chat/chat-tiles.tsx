"use client";

import type { ChatUnreadTotals } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

export type TileName = "need_you" | "unanswered" | "threads";

/** "2 mentions and 1 partner waiting": what the Need you count is made of, in words. */
export function needYouWords(totals: ChatUnreadTotals, partner: boolean): string {
  const parts: string[] = [];
  if (totals.mentions > 0) parts.push(`${totals.mentions} ${totals.mentions === 1 ? "mention" : "mentions"}`);
  // A partner is never "waiting": that count is the staff's jobs waiting for an answer.
  if (!partner && totals.waiting > 0) parts.push(`${totals.waiting} ${totals.waiting === 1 ? "partner" : "partners"} waiting`);
  return parts.length > 0 ? parts.join(" and ") : "Nothing waiting";
}

/**
 * The row above the list, as the server counts it: Need you (lilac and wider, in words), Unanswered (`chat.inbox`,
 * staff only) and Threads. A tile with nothing in it stays, quiet; when all are zero (a new workspace) the row is
 * gone. On a phone it is one row that scrolls sideways. Each tile is a button that opens its list; the open one is
 * pressed, so it never shows only in colour.
 */
export function ChatTiles({
  totals,
  partner,
  inbox,
  active,
  onOpen,
}: {
  totals: ChatUnreadTotals;
  partner: boolean;
  inbox: boolean;
  active: TileName | null;
  onOpen: (tile: TileName) => void;
}) {
  const needYou = partner ? totals.mentions : totals.mentions + totals.waiting;
  const showUnanswered = inbox && !partner;
  if (needYou === 0 && totals.threads === 0 && (!showUnanswered || totals.unanswered === 0)) return null;

  return (
    <ul aria-label="What needs you" className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      <li className="min-w-56 flex-[2]">
        <Tile
          name="need_you"
          label="Need you"
          count={needYou}
          words={needYouWords(totals, partner)}
          lilac
          active={active === "need_you"}
          onOpen={onOpen}
        />
      </li>
      {showUnanswered && (
        <li className="min-w-36 flex-1">
          <Tile name="unanswered" label="Unanswered" count={totals.unanswered} active={active === "unanswered"} onOpen={onOpen} />
        </li>
      )}
      <li className="min-w-36 flex-1">
        <Tile name="threads" label="Threads" count={totals.threads} active={active === "threads"} onOpen={onOpen} />
      </li>
    </ul>
  );
}

function Tile({
  name,
  label,
  count,
  words,
  lilac = false,
  active,
  onOpen,
}: {
  name: TileName;
  label: string;
  count: number;
  words?: string;
  lilac?: boolean;
  active: boolean;
  onOpen: (tile: TileName) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onOpen(name)}
      className={cn(
        "flex min-h-11 w-full flex-col items-start gap-0.5 rounded-xl px-4 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet",
        count > 0 && lilac ? "bg-lilac text-violet-ink hover:bg-lilac-2" : "bg-card text-ink hover:bg-ground",
        count === 0 && "text-ink-2",
        active && "outline-2 -outline-offset-2 outline-ink",
      )}
    >
      <span className="text-caption font-medium">{label}</span>
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className={cn("text-title tabular-nums", count > 0 ? "font-semibold" : "font-normal")}>{count}</span>
        {words && <span className="text-caption">{words}</span>}
      </span>
    </button>
  );
}
