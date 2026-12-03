"use client";

import { TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";

export interface SaveBarProps {
  /** How many changes the draft holds; the bar is shown only while there are some. */
  count: number;
  /** The version the draft is based on; null before the first save. */
  version: number | null;
  /** "Fix {name} to save" or "Fix the problems above to save" while a rule is broken, else null. */
  blockedBy: string | null;
  /** The draft has no steps: erp-api needs at least one. */
  empty: boolean;
  saving: boolean;
  /** No connection: Save waits, and the bar says so. */
  offline?: boolean;
  /** The title of the section being edited: Undo, Discard and Save wait, and the bar says "Finish editing {section} first". */
  editing?: string | null;
  /** The changes in words, one each, for screen readers; the bar shows only how many there are. */
  changes?: string[];
  onUndo: () => void;
  onDiscard: () => void;
  onSave: () => void;
}

const SMALL = "h-9 px-3 pointer-coarse:h-11";

/** The bar under both panels while there are unsaved changes: what they are, what saving does, and Undo, Discard and Save. */
export function SaveBar({ count, version, blockedBy, empty, saving, offline = false, editing = null, changes = [], onUndo, onDiscard, onSave }: SaveBarProps) {
  const problem = blockedBy ?? (empty ? "Add a step first" : null);
  const waiting = editing !== null;

  return (
    <section aria-label="Unsaved changes" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-card px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        <p className="text-sm font-semibold text-ink">{count === 1 ? "1 unsaved change" : `${count} unsaved changes`}</p>
        {changes.length > 0 && (
          <ul aria-label="Changes" className="sr-only">
            {changes.map((text, at) => (
              <li key={`${at}-${text}`}>{text}</li>
            ))}
          </ul>
        )}
        {waiting ? (
          <p className="text-sm font-medium text-ink-2 [overflow-wrap:anywhere]">{`Finish editing ${editing} first.`}</p>
        ) : problem ? (
          <p className="flex items-start gap-1.5 text-sm font-medium text-late-ink [overflow-wrap:anywhere]">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {problem}
          </p>
        ) : offline ? (
          <p className="text-sm text-ink-2">You&apos;re offline.</p>
        ) : version !== null ? (
          <p className="text-sm text-ink-2">{`Pieces already in production stay on version ${version}.`}</p>
        ) : null}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button variant="ghost" className={SMALL} disabled={saving || waiting} onClick={onUndo}>
          Undo
        </Button>
        <Button variant="secondary" className={SMALL} disabled={saving || waiting} onClick={onDiscard}>
          Discard
        </Button>
        <Button className="h-9 px-4 pointer-coarse:h-11" disabled={saving || waiting || offline || problem !== null} onClick={onSave}>
          {`Save as version ${(version ?? 0) + 1}`}
        </Button>
      </div>
    </section>
  );
}
