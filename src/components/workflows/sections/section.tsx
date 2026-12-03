"use client";

import { cn } from "cn";
import { Pencil, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { SectionKey } from "@/lib/workflows/rules";
import { sectionTitle } from "@/lib/workflows/words";

export interface SectionProps {
  section: SectionKey;
  /** This section's form is open. */
  editing: boolean;
  /** Whether the person may edit this section: without it there is no Edit button. */
  canEdit: boolean;
  /** Another section is open: Edit goes quiet (disabled) until that one is closed. */
  quiet: boolean;
  /** What erp-api refused about this section on the last save, in its words. */
  errors: string[];
  onEdit: () => void;
  onCancel: () => void;
  onDone: () => void;
  doneDisabled?: boolean;
  /** The section in words, shown while it isn't being edited. */
  read: ReactNode;
  /** The section's fields, shown while it is being edited. */
  form: ReactNode;
}

/** What a section's form component gets from the step panel to frame itself: everything of `SectionProps` but the form's own parts. */
export type SectionFrame = Pick<SectionProps, "editing" | "canEdit" | "quiet" | "errors" | "onEdit" | "read">;

const SMALL = "h-9 px-3 pointer-coarse:h-11";

/**
 * One section of the step panel: its title with Edit, then either the rules in words or the form with Cancel and
 * Done. Done is the form's submit, so Enter in a text field presses it; Esc is Cancel. Below 640px Cancel and Done
 * stick to the bottom of the screen. Keyboard focus follows: into the form on Edit, back to Edit on the way out.
 */
export function Section({ section, editing, canEdit, quiet, errors, onEdit, onCancel, onDone, doneDisabled = false, read, form }: SectionProps) {
  const headingId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (editing) formRef.current?.focus();
    else if (wasEditing.current) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h3 id={headingId} className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">
          {sectionTitle(section)}
        </h3>
        {canEdit && !editing && (
          <Button ref={editRef} variant={quiet ? "ghost" : "secondary"} className={cn(SMALL, "shrink-0")} disabled={quiet} aria-describedby={headingId} onClick={onEdit}>
            <Pencil aria-hidden />
            Edit
          </Button>
        )}
      </div>

      {errors.length > 0 && (
        <div role="alert" className="flex flex-col gap-1.5 rounded-xl bg-late/10 px-3.5 py-2.5 text-sm text-late-ink">
          {errors.map((text, at) => (
            <p key={`${at}-${text}`} className="flex items-start gap-2 [overflow-wrap:anywhere]">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {text}
            </p>
          ))}
        </div>
      )}

      {editing ? (
        <form
          ref={formRef}
          tabIndex={-1}
          aria-labelledby={headingId}
          noValidate
          className="flex flex-col gap-4 outline-none"
          onSubmit={(event) => {
            event.preventDefault();
            if (!doneDisabled) onDone();
          }}
          onKeyDown={(event) => {
            // A popover or menu inside the form takes its own Esc first and marks it handled.
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.stopPropagation();
              onCancel();
            }
          }}
        >
          {form}
          <div className="flex items-center justify-end gap-2 max-sm:sticky max-sm:bottom-0 max-sm:-mx-1 max-sm:bg-card max-sm:px-1 max-sm:py-3">
            <Button type="button" variant="ghost" className={SMALL} onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" className={SMALL} disabled={doneDisabled}>
              Done
            </Button>
          </div>
        </form>
      ) : (
        read
      )}
    </section>
  );
}
