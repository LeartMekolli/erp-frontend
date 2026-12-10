"use client";

import { useId } from "react";

/** One radio of a group: a box with its label, and a line under it when `line` is given. */
export function Choice({
  name,
  checked,
  label,
  line,
  onChange,
}: {
  name: string;
  checked: boolean;
  label: string;
  line?: string;
  onChange: () => void;
}) {
  const lineId = useId();
  const labelId = useId();
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line px-3 py-2 text-sm text-ink has-[:checked]:border-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet pointer-coarse:min-h-11">
      {/* Named by the label alone: the line under it describes the choice and isn't part of its name. */}
      <input
        type="radio"
        name={name}
        checked={checked}
        aria-labelledby={labelId}
        aria-describedby={line ? lineId : undefined}
        onChange={onChange}
        className="mt-0.5 size-4 shrink-0 accent-ink"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span id={labelId} className="font-medium [overflow-wrap:anywhere]">
          {label}
        </span>
        {line && (
          <span id={lineId} className="text-caption text-ink-2">
            {line}
          </span>
        )}
      </span>
    </label>
  );
}
