"use client";

import { cn } from "cn";

/** "Show retired": a switch, with a word as well as its position. */
export function ShowRetired({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="inline-flex h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet md:h-9 pointer-coarse:h-11"
    >
      <span aria-hidden className={cn("relative h-[22px] w-9 shrink-0 rounded-full transition-colors", on ? "bg-ink" : "bg-ink-2")}>
        <span className={cn("absolute top-[3px] size-4 rounded-full bg-white transition-[left]", on ? "left-[17px]" : "left-[3px]")} />
      </span>
      Show retired
    </button>
  );
}
