"use client";

import type { ChatMessage } from "@/lib/chat/types";

/**
 * A message's reactions as pills: the emoji and how many. A pill is a toggle, pressed when it is mine, so the state is
 * said in words to a screen reader and by the filled look, never by colour alone.
 */
export function Reactions({ message, onToggle }: { message: ChatMessage; onToggle: (emoji: string) => void }) {
  if (message.reactions.length === 0) return null;
  return (
    <ul aria-label="Reactions" className="mt-1 flex flex-wrap gap-1">
      {message.reactions.map((reaction) => (
        <li key={reaction.emoji}>
          <button
            type="button"
            aria-pressed={reaction.mine}
            aria-label={`${reaction.emoji} ${reaction.count}`}
            onClick={() => onToggle(reaction.emoji)}
            className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-card px-2 text-caption text-ink hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet aria-pressed:border-violet aria-pressed:bg-lilac aria-pressed:font-semibold pointer-coarse:h-9"
          >
            <span aria-hidden>{reaction.emoji}</span>
            <span aria-hidden>{reaction.count}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
