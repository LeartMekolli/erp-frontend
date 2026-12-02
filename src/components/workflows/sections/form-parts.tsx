"use client";

import { cn } from "cn";
import { TriangleAlert } from "lucide-react";

/** A message under the field it is about; the field points at it with `aria-describedby`. */
export function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {text}
    </p>
  );
}

/** One of a few choices as buttons in a group: the pressed one is dark, as Who does it is. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onPick: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex w-fit shrink-0 rounded-lg bg-panel-soft p-0.5">
      {options.map((option) => {
        const pressed = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={pressed}
            onClick={() => onPick(option.value)}
            className={cn(
              "min-h-9 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
              pressed ? "bg-ink text-white" : "text-ink-2 hover:text-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
