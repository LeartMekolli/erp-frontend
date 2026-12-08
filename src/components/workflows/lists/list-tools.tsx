"use client";

import { cn } from "cn";
import { MoreHorizontal, Search } from "lucide-react";
import { useId, useRef, type ReactNode, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/ui/native-select";

/** The Status filter's choices, in the words of each tab. */
export type StatusFilter = "any" | "on" | "off";

/** What the search and the filter above a list are set to. React state: a reload starts clean. */
export interface ListView {
  q: string;
  status: StatusFilter;
}

export const EMPTY_VIEW: ListView = { q: "", status: "any" };

export const filtersSet = (view: ListView) => view.q.trim() !== "" || view.status !== "any";

/** Whether an item shows under the view: its name holds the search (in any case) and its status is the one asked for. */
export function matchesView(view: ListView, name: string, on: boolean): boolean {
  if (view.status !== "any" && (view.status === "on") !== on) return false;
  return name.toLowerCase().includes(view.q.trim().toLowerCase());
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The search by name, the Status filter and the count on the right: the Customers list's toolbar for all three tabs. */
export function ListTools({
  noun,
  view,
  onChange,
  statusOptions,
  count,
}: {
  /** What the list holds, plural and lower case: "steps". */
  noun: string;
  view: ListView;
  onChange: (view: ListView) => void;
  statusOptions: { value: StatusFilter; label: string }[];
  /** "13 steps": how many the view leaves. */
  count: string;
}) {
  const statusId = useId();
  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-line px-1 pt-1 pb-3">
      <label className="relative flex min-w-0 basis-full items-center sm:w-64 sm:basis-auto">
        <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-ink-2" />
        <input
          type="search"
          aria-label={`Search ${noun}`}
          placeholder={`Search ${noun} by name`}
          value={view.q}
          onChange={(event) => onChange({ ...view, q: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Escape" && view.q) {
              event.preventDefault();
              onChange({ ...view, q: "" });
            }
          }}
          className="h-11 w-full rounded-lg border border-line bg-card pr-3 pl-9 text-base text-ink placeholder:text-placeholder focus-visible:outline-2 focus-visible:outline-violet md:h-9 md:text-sm pointer-coarse:h-11"
        />
      </label>
      <div className="flex w-40 min-w-0 flex-col gap-1">
        <label htmlFor={statusId} className="text-caption font-medium text-ink-2">
          Status
        </label>
        <NativeSelect
          id={statusId}
          value={view.status}
          onChange={(event) => onChange({ ...view, status: event.target.value as StatusFilter })}
          className="md:h-9 pointer-coarse:h-11"
        >
          {statusOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <p aria-live="polite" className="ml-auto self-center text-caption text-ink-2 tabular-nums">
        {count}
      </p>
    </div>
  );
}

export function Head({ className, children }: { className?: string; children?: ReactNode }) {
  return <th className={cn("px-3 pt-3 pb-2 text-left text-caption font-medium text-ink-2", className)}>{children}</th>;
}

export function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return <td className={cn("border-t border-line px-2.5 py-2.5 align-middle md:px-3", className)}>{children}</td>;
}

/** A status as a dot plus a word, never colour alone. */
export function StatusText({ on, word }: { on: boolean; word: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-ink">
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", on ? "bg-ship" : "bg-ink-2")} />
      {word}
    </span>
  );
}

/** The skeleton rows while a list loads. */
export function ListLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-2 pt-3">
      {[0, 1, 2, 3].map((n) => (
        <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
      ))}
    </div>
  );
}

/** What a list says when nothing is in it yet: a title and one line on what it holds, and the way to make the first, for those who may. */
export function ListEmpty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-1 py-8 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="max-w-[52ch] text-sm text-ink-2">{children}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** What a list says when the search or the filter leaves nothing, with the way back. */
export function NoMatch({ noun, view, onClear }: { noun: string; view: ListView; onClear: () => void }) {
  const q = view.q.trim();
  return (
    <div className="flex flex-col items-center gap-3 px-1 py-8">
      <p className="text-sm text-ink-2">{q ? `No ${noun} match “${q}”` : `No ${noun} match.`}</p>
      <Button variant="secondary" onClick={onClear}>
        {q && view.status === "any" ? "Clear search" : "Clear filters"}
      </Button>
    </div>
  );
}

export interface RowMenuItem {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

/** A row's ⋯ menu. `id` marks the button, so focus can come back to it once a dialog the menu opened has closed. */
export function RowMenu({ id, name, items }: { id: string; name: string; items: RowMenuItem[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`More for ${name}`} data-list-menu={id}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
        {items.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={item.onSelect} className="min-h-11">
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Which row's menu opened a dialog, and a way back to that menu's ⋯ button once it closes (the menu has closed by then, so
 * Radix can't say). `box` wraps the table; it takes focus itself if the row is gone. The caller owns `box` and puts it on the
 * element itself, so no ref is read while rendering.
 */
export function useMenuFocus(box: RefObject<HTMLDivElement | null>) {
  const last = useRef<string | undefined>(undefined);
  return {
    remember(id: string) {
      last.current = id;
    },
    refocus() {
      const buttons = [...(box.current?.querySelectorAll<HTMLElement>("[data-list-menu]") ?? [])];
      (buttons.find((button) => button.dataset.listMenu === last.current) ?? box.current)?.focus();
    },
  };
}
