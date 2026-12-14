"use client";

import { SmilePlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** The fixed set: common reactions, so picking is one click and there is no search to build. */
export const COMMON_EMOJI = [
  "👍", "👎", "❤️", "😂", "🎉", "🙏", "👀", "🔥",
  "✅", "❌", "😮", "😢", "😍", "🤔", "👏", "💯",
  "🚀", "⚠️", "💪", "🙌", "😅", "😊", "🤝", "⏳",
] as const;

const RECENT_COUNT = 8;
/** The last emoji used, newest first. Module memory: it lasts as long as the tab and a reload starts clean. */
let recent: string[] = [];

/** Tests only: forgets what was used. */
export function resetRecentEmoji(): void {
  recent = [];
}

function remember(emoji: string) {
  recent = [emoji, ...recent.filter((item) => item !== emoji)].slice(0, RECENT_COUNT);
}

/** A button that opens the emoji to react with: the last ones used in this tab, then the common set. */
export function EmojiPicker({ onPick, label = "Add reaction" }: { onPick: (emoji: string) => void; label?: string }) {
  const [open, setOpen] = useState(false);

  function pick(emoji: string) {
    remember(emoji);
    setOpen(false);
    onPick(emoji);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label}>
          <SmilePlusIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2" aria-label="Emoji">
        {recent.length > 0 && (
          <div role="group" aria-label="Recently used" className="mb-2 flex flex-wrap gap-1 border-b border-line pb-2">
            {recent.map((emoji) => (
              <EmojiButton key={emoji} emoji={emoji} onPick={pick} />
            ))}
          </div>
        )}
        <div role="group" aria-label="Common emoji" className="flex flex-wrap gap-1">
          {COMMON_EMOJI.map((emoji) => (
            <EmojiButton key={emoji} emoji={emoji} onPick={pick} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function EmojiButton({ emoji, onPick }: { emoji: string; onPick: (emoji: string) => void }) {
  return (
    <button
      type="button"
      aria-label={emoji}
      onClick={() => onPick(emoji)}
      className="grid size-9 place-items-center rounded-md text-lg hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet pointer-coarse:size-11"
    >
      {emoji}
    </button>
  );
}
