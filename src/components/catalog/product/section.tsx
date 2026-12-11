"use client";

import { cn } from "cn";
import { TriangleAlert } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { LeaveDialog } from "@/components/new-order/leave-dialog";
import { useLeaveGuard } from "@/components/new-order/use-leave-guard";
import { DiscardDialog } from "@/components/steps/discard-dialog";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/query/use-online";

interface Active {
  id: string;
  title: string;
}

interface Sections {
  /** The section being edited, or null. Only one at a time. */
  active: Active | null;
  /** Starts editing a section; asks first when the one being edited holds changes. */
  request: (id: string, title: string) => void;
  /** Stops editing a section, if it is the one being edited. */
  close: (id: string) => void;
  /** A section says whether its form holds changes. */
  setDirty: (id: string, dirty: boolean) => void;
  /** Goes to another page, asking first when a section holds changes. */
  leave: (href: string) => void;
}

const SectionsContext = createContext<Sections | null>(null);

function useSections(): Sections {
  const sections = useContext(SectionsContext);
  if (sections === null) throw new Error("A Section must sit inside SectionsProvider");
  return sections;
}

/**
 * The page's sections edit one at a time. Pressing another section's Edit while the open one holds changes asks "Discard changes
 * to {section}?"; leaving the page with changes asks too (and the browser asks before the tab closes). The state lives here, so
 * the address never changes.
 */
export function SectionsProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Active | null>(null);
  // The sections that hold something unsaved: the one being edited, and Model while a file is uploading, measuring or waiting to be used.
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [asking, setAsking] = useState<Active | null>(null);
  const guard = useLeaveGuard(dirtyIds.size > 0);

  const request = useCallback(
    (id: string, title: string) => {
      if (active?.id === id) return;
      if (active !== null && dirtyIds.has(active.id)) setAsking({ id, title });
      else setActive({ id, title });
    },
    [active, dirtyIds],
  );
  const close = useCallback((id: string) => setActive((now) => (now?.id === id ? null : now)), []);
  const setDirty = useCallback(
    (id: string, dirty: boolean) =>
      setDirtyIds((now) => {
        if (now.has(id) === dirty) return now;
        const next = new Set(now);
        if (dirty) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  const { requestLeave } = guard;
  const value = useMemo<Sections>(() => ({ active, request, close, setDirty, leave: requestLeave }), [active, request, close, setDirty, requestLeave]);

  return (
    <SectionsContext.Provider value={value}>
      {children}
      <DiscardDialog
        open={asking !== null}
        name={active?.title ?? "this section"}
        kind="section"
        onKeep={() => setAsking(null)}
        onDiscard={() => {
          setActive(asking);
          setAsking(null);
        }}
      />
      <LeaveDialog
        open={guard.dialog.open}
        leave={guard.dialog.leave}
        stay={guard.dialog.stay}
        title="Leave without saving?"
        text="What you changed here is lost. The saved settings stay."
        stayLabel="Keep editing"
        leaveLabel="Leave"
      />
    </SectionsContext.Provider>
  );
}

/** Goes to another page of AMI, asking first when a section holds changes. */
export function useLeave(): (href: string) => void {
  return useSections().leave;
}

/** One section's way to start and stop editing. */
export interface SectionEdit {
  editing: boolean;
  open: () => void;
  close: () => void;
  setDirty: (dirty: boolean) => void;
}

/** A section's editing state, shared with the other sections so only one edits at a time. `id` is stable; `title` is what the discard question names. */
export function useSectionEdit(id: string, title: string): SectionEdit {
  const { active, request, close, setDirty } = useSections();
  const open = useCallback(() => request(id, title), [request, id, title]);
  const stop = useCallback(() => close(id), [close, id]);
  const mark = useCallback((dirty: boolean) => setDirty(id, dirty), [setDirty, id]);
  return { editing: active?.id === id, open, close: stop, setDirty: mark };
}

/**
 * What a section's form holds while it is edited. It is the saved value until something changes, and goes back to it the moment
 * editing stops (Cancel, Save, or another section taking over), so a form always opens on what is saved now.
 */
export function useSectionDraft<T>(saved: T, editing: boolean) {
  const [draft, setDraft] = useState<T | null>(null);
  if (!editing && draft !== null) setDraft(null);
  return {
    value: draft ?? saved,
    update: (change: (current: T) => T) => setDraft((now) => change(now ?? saved)),
    changed: draft !== null && JSON.stringify(draft) !== JSON.stringify(saved),
  };
}

export interface SectionProps {
  title: string;
  /** What the section says about itself, beside the title. */
  hint?: string;
  /** Editing state from `useSectionEdit`. Without it, or without `form`, the section only reads. */
  edit?: SectionEdit;
  /** Whether the person may edit. */
  canEdit?: boolean;
  /** The button's word when it isn't "Edit". */
  editLabel?: string;
  /** The form holds changes. */
  dirty?: boolean;
  saving?: boolean;
  /** A sentence about the last save, shown above the buttons. */
  error?: ReactNode;
  /** Save was pressed. The section does the work and calls `edit.close()` once it worked. */
  onSave?: () => void | Promise<void>;
  /** Save stays off while false (nothing changed). */
  canSave?: boolean;
  saveLabel?: string;
  /** Spans both columns of the sections grid. */
  wide?: boolean;
  /** At rest: what the section says. */
  children: ReactNode;
  /** While editing: the fields, in place of `children`. */
  form?: ReactNode;
}

/**
 * A panel of the product page. At rest it reads, with Edit (or Change); editing outlines it in violet and swaps in the form with
 * Cancel and Save. The sections of the page edit one at a time (`SectionsProvider`).
 */
export function Section({
  title,
  hint,
  edit,
  canEdit = false,
  editLabel = "Edit",
  dirty = false,
  saving = false,
  error,
  onSave,
  canSave = true,
  saveLabel = "Save",
  wide = false,
  children,
  form,
}: SectionProps) {
  const headingId = useId();
  const online = useOnline();
  const editing = edit !== undefined && form !== undefined && edit.editing;
  const root = useRef<HTMLElement>(null);
  const formNode = useRef<HTMLFormElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const setDirty = edit?.setDirty;
  // Counts the Saves that have been answered, so focus can go to the first problem once the form shows it.
  const [answered, setAnswered] = useState(0);

  // A Save that didn't go through (the form's own checks, or erp-api's refusal) leaves the form open with the problems marked
  // `aria-invalid`: focus moves to the first of them, which a screen reader reads with its description. A Save that worked
  // closed the form, so there is nothing to focus.
  useEffect(() => {
    if (answered > 0) formNode.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [answered]);

  useEffect(() => {
    setDirty?.(editing && dirty);
  }, [setDirty, editing, dirty]);
  useEffect(() => () => setDirty?.(false), [setDirty]);

  // Editing starts in the first field; when it ends and focus was left on nothing (the form is gone), it goes back to Edit.
  useEffect(() => {
    if (editing) {
      formNode.current?.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), textarea:not([disabled])")?.focus();
    } else if (wasEditing.current && (document.activeElement === document.body || root.current?.contains(document.activeElement))) {
      editButton.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing]);

  return (
    <section
      ref={root}
      aria-labelledby={headingId}
      className={cn("flex min-w-0 flex-col gap-3 rounded-[20px] bg-card p-4 md:p-5", wide && "md:col-span-2 xl:col-span-1 2xl:col-span-2", editing && "outline-2 outline-violet")}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={headingId} className="text-[15px] font-semibold">
          {title}
        </h2>
        {hint && <p className="min-w-0 text-caption text-ink-2">{hint}</p>}
        {canEdit && !editing && edit !== undefined && form !== undefined && (
          <Button
            ref={editButton}
            type="button"
            variant="secondary"
            className="ml-auto h-9 px-3 pointer-coarse:h-11"
            aria-label={`${editLabel} ${title.toLowerCase()}`}
            onClick={edit.open}
          >
            {editLabel}
          </Button>
        )}
      </div>
      {editing ? (
        <form
          ref={formNode}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving && online && canSave) void Promise.resolve(onSave?.()).then(() => setAnswered((count) => count + 1));
          }}
        >
          <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4">
            {form}
          </fieldset>
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" disabled={saving} onClick={() => edit?.close()}>
              Cancel
            </Button>
            <Button type="submit" className="pointer-coarse:h-11" disabled={!online || saving || !canSave} aria-busy={saving || undefined}>
              {saving ? "Saving…" : saveLabel}
            </Button>
          </div>
        </form>
      ) : (
        children
      )}
    </section>
  );
}

/** Facts in two columns: a label and what it says. Put `Fact`s inside. */
export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(0,8rem)_minmax(0,1fr)]">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}
