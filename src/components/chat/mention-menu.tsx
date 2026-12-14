"use client";

import type { MouseEvent } from "react";

export interface MentionOption {
  key: string;
  /** What the row says: "Ana Kola", "everyone" or "#1042". */
  label: string;
  /** A second, quieter line: who a person is, or what "@everyone" does. */
  detail?: string;
}

/** The id of an option, so the box can say which one is active (`aria-activedescendant`). */
export const mentionOptionId = (menuId: string, index: number) => `${menuId}-option-${index}`;

interface MentionMenuProps {
  id: string;
  label: string;
  options: MentionOption[];
  active: number;
  onPick(index: number): void;
}

/** The list that opens under `@` or `#`: arrows move, Enter or Tab picks, Esc closes (the box handles the keys). */
export function MentionMenu({ id, label, options, active, onPick }: MentionMenuProps) {
  return (
    <ul id={id} role="listbox" aria-label={label} className="max-h-48 overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-sm">
      {options.map((option, index) => (
        <li
          key={option.key}
          id={mentionOptionId(id, index)}
          role="option"
          aria-selected={index === active}
          className={`flex cursor-pointer flex-col rounded-md px-2 py-1 text-sm ${index === active ? "bg-ground" : ""}`}
          // The box keeps the focus, so the caret stays where it was.
          onMouseDown={(event: MouseEvent) => event.preventDefault()}
          onClick={() => onPick(index)}
        >
          <span className="font-medium">{option.label}</span>
          {option.detail && <span className="text-caption text-ink-2">{option.detail}</span>}
        </li>
      ))}
    </ul>
  );
}
