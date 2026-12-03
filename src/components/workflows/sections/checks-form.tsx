"use client";

import { cn } from "cn";
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ChecklistItem } from "@/lib/api/schema-types";
import { checkChecks, decimalOrNull, keyFor, type FormError, type SectionValue } from "@/lib/workflows/rules";
import { checkKindText, checkSummary } from "@/lib/workflows/words";

import { FieldError, Segmented } from "./form-parts";
import { Section, type SectionFrame } from "./section";

type Kind = ChecklistItem["kind"];

/** One answer of a Pick one check while it is being edited; `key` is null until Done gives a new one its key. */
interface FormAnswer {
  id: string;
  key: string | null;
  label: string;
  passing: boolean;
}

/** One check while the form is open: every kind's fields as typed text, so a half-typed number can be refused with a message. */
interface FormCheck {
  id: string;
  /** null for a check added in this form: Done makes its key from its label. */
  key: string | null;
  kind: Kind;
  label: string;
  required: boolean;
  answers: FormAnswer[];
  passingAnswer: boolean;
  unit: string;
  min: string;
  max: string;
}

const KINDS: { kind: Kind; example: string }[] = [
  { kind: "choice", example: "Surface: smooth or pitted" },
  { kind: "yes_no", example: "Clasp works?" },
  { kind: "number", example: "Ring size, 52–54 mm" },
  { kind: "text", example: "Notes on the stone setting" },
];

const MAX_ANSWERS = 20;
const SMALL = "h-9 px-3 pointer-coarse:h-11";

let lastId = 0;
/** An id for a check or answer added in the form; only ever asked for by an event, never while rendering. */
function newId(): string {
  lastId += 1;
  return `new:${lastId}`;
}

function fromItem(item: ChecklistItem): FormCheck {
  const base: FormCheck = {
    id: `saved:${item.key}`,
    key: item.key,
    kind: item.kind,
    label: item.label,
    required: item.required,
    answers: [],
    passingAnswer: true,
    unit: "",
    min: "",
    max: "",
  };
  switch (item.kind) {
    case "choice":
      return { ...base, answers: item.options.map((option) => ({ id: `saved:${item.key}:${option.key}`, key: option.key, label: option.label, passing: option.passing })) };
    case "yes_no":
      return { ...base, passingAnswer: item.passing_answer };
    case "number":
      return { ...base, unit: item.unit ?? "", min: item.min ?? "", max: item.max ?? "" };
    case "text":
      return base;
  }
}

/** A typed lowest or highest as the check keeps it; text that isn't a number stays as typed, so the check refuses it. */
function bound(text: string): string | null {
  const result = decimalOrNull(text);
  return result.ok ? result.value : text.trim();
}

/** The form's check as erp-api's check, with these keys (answer keys in the order of the answers). */
function toItem(form: FormCheck, key: string, answerKeys: string[]): ChecklistItem {
  const base = { key, label: form.label.trim(), required: form.required };
  switch (form.kind) {
    case "choice":
      return { ...base, kind: "choice", options: form.answers.map((answer, at) => ({ key: answerKeys[at] ?? "answer", label: answer.label.trim(), passing: answer.passing })) };
    case "yes_no":
      return { ...base, kind: "yes_no", passing_answer: form.passingAnswer };
    case "number":
      return { ...base, kind: "number", unit: form.unit.trim() === "" ? null : form.unit.trim(), min: bound(form.min), max: bound(form.max) };
    case "text":
      return { ...base, kind: "text" };
  }
}

/** The check as it will be checked: a new one has no key yet, which nothing checks. */
function draftItem(form: FormCheck): ChecklistItem {
  return toItem(
    form,
    form.key ?? "new",
    form.answers.map((answer) => answer.key ?? "answer"),
  );
}

/**
 * The checks as Done keeps them. A check or answer that was there keeps its key whatever its label becomes; a new one
 * gets a key from its label that no saved or present one has. `saved` holds the saved version's check keys, and its
 * answer keys as `check.answer`, so a removed one's key is never handed out again.
 */
function finish(forms: FormCheck[], saved: ReadonlySet<string>): ChecklistItem[] {
  const taken = new Set<string>([...saved].filter((key) => !key.includes(".")));
  for (const form of forms) if (form.key !== null) taken.add(form.key);
  return forms.map((form) => {
    const key = form.key ?? keyFor(form.label, taken, "check");
    taken.add(key);
    const answerTaken = new Set<string>([...saved].filter((one) => one.startsWith(`${key}.`)).map((one) => one.slice(key.length + 1)));
    for (const answer of form.answers) if (answer.key !== null) answerTaken.add(answer.key);
    const answerKeys = form.answers.map((answer) => {
      const answerKey = answer.key ?? keyFor(answer.label, answerTaken, "answer");
      answerTaken.add(answerKey);
      return answerKey;
    });
    return toItem(form, key, answerKeys);
  });
}

/** A value as text with its keys sorted, so two checks with the same fields in a different order read the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Done's checks, with each one nobody changed handed back as the draft had it, so pressing Done on nothing adds nothing. */
function keepUntouched(built: ChecklistItem[], was: ChecklistItem[]): ChecklistItem[] {
  return built.map((item) => {
    const original = was.find((one) => one.key === item.key);
    return original !== undefined && canonical(original) === canonical(item) ? original : item;
  });
}

export interface ChecksFormProps {
  /** The step's checks as the draft has them. */
  value: SectionValue<"checks">;
  /** Every key the step's saved version had: its checks' keys, and its answers' as `check.answer`. */
  savedKeys: ReadonlySet<string>;
  onDone: (value: SectionValue<"checks">) => void;
  onCancel: () => void;
  frame: SectionFrame;
}

/**
 * The Checks section: its frame, and while open the checks as rows, one of which can be open to edit. Done keeps the
 * list and is off while a check is open or has something to fix. Keys are never shown: AMI makes them from the labels.
 */
export function ChecksForm({ value, savedKeys, onDone, onCancel, frame }: ChecksFormProps) {
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  // Set while a Remove from a ⋯ menu is settling, so the menu doesn't hand the focus back to its (removed) button.
  const removing = useRef(false);
  const [items, setItems] = useState<FormCheck[]>(() => value.checklist.map(fromItem));
  const [editingId, setEditingId] = useState<string | null>(null);
  // What the open check was when it was opened, so Cancel puts it back; null for a check added in this form.
  const [before, setBefore] = useState<FormCheck | null>(null);
  const [picking, setPicking] = useState(false);
  // Checks whose Keep check was pressed with something to fix: their messages show from then on.
  const [tried, setTried] = useState<string[]>([]);

  // Each time the form opens it starts from what the draft has now.
  const [wasEditing, setWasEditing] = useState(frame.editing);
  if (frame.editing !== wasEditing) {
    setWasEditing(frame.editing);
    if (frame.editing) {
      setItems(value.checklist.map(fromItem));
      setEditingId(null);
      setBefore(null);
      setPicking(false);
      setTried([]);
    }
  }

  const errors = checkChecks({ checklist: items.map(draftItem) });
  const open = items.find((form) => form.id === editingId) ?? null;
  const busy = editingId !== null || picking;
  const listError = errors.find((error) => error.at === "checklist");

  function patch(id: string, change: Partial<FormCheck>) {
    setItems((list) => list.map((form) => (form.id === id ? { ...form, ...change } : form)));
  }

  function add(kind: Kind) {
    const id = newId();
    const answers: FormAnswer[] = kind === "choice" ? [0, 1].map(() => ({ id: newId(), key: null, label: "", passing: false })) : [];
    setItems((list) => [...list, { id, key: null, kind, label: "", required: true, answers, passingAnswer: true, unit: "", min: "", max: "" }]);
    setEditingId(id);
    setBefore(null);
    setPicking(false);
  }

  function edit(id: string) {
    setEditingId(id);
    setBefore(items.find((form) => form.id === id) ?? null);
  }

  function keep() {
    if (open === null) return;
    const at = items.indexOf(open);
    if (errors.some((error) => error.at.startsWith(`${at}.`))) {
      setTried((now) => (now.includes(open.id) ? now : [...now, open.id]));
      return;
    }
    setEditingId(null);
    setBefore(null);
  }

  function cancelCheck() {
    if (open === null) return;
    setItems((list) => (before === null ? list.filter((form) => form.id !== open.id) : list.map((form) => (form.id === open.id ? before : form))));
    setEditingId(null);
    setBefore(null);
  }

  function remove(id: string) {
    // The removed row's menu button goes with it: the keyboard's place moves to the next row's, else the previous row's, else Add check.
    const at = items.findIndex((form) => form.id === id);
    const near = items[at + 1] ?? items[at - 1];
    removing.current = true;
    setTimeout(() => root.current?.querySelector<HTMLElement>(near ? `[data-focus="menu:${near.id}"]` : '[data-focus="add"]')?.focus(), 0);
    setItems((list) => list.filter((form) => form.id !== id));
  }

  function move(id: string, by: -1 | 1) {
    setItems((list) => {
      const at = list.findIndex((form) => form.id === id);
      const to = at + by;
      if (at < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      next[at] = list[to]!;
      next[to] = list[at]!;
      return next;
    });
  }

  const doneDisabled = busy || errors.length > 0;
  const why = picking ? "Pick a kind of answer, or cancel adding the check" : open !== null ? `Finish or cancel ${open.label.trim() || "the new check"} first` : null;

  const form = (
    <div ref={root} className="flex flex-col gap-3">
      {items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {items.map((one, at) => {
            const mine = errors.filter((error) => error.at.startsWith(`${at}.`));
            if (one.id === editingId) {
              return (
                <li key={one.id}>
                  <CheckEditor
                    form={one}
                    isNew={before === null}
                    index={at}
                    errors={tried.includes(one.id) ? mine : []}
                    idPrefix={`${uid}-${one.id}`}
                    onChange={(change) => patch(one.id, change)}
                    onKeep={keep}
                    onCancel={cancelCheck}
                  />
                </li>
              );
            }
            const label = one.label.trim();
            return (
              <li key={one.id} className="flex flex-col gap-1">
                <div className="flex items-center gap-1 rounded-xl border border-line bg-card pr-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => edit(one.id)}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
                  >
                    <span aria-hidden className="w-4 shrink-0 text-sm text-ink-2">
                      {at + 1}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{label}</span>
                      <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">{checkSummary(draftItem(one))}</span>
                    </span>
                    <span className={cn("shrink-0 text-sm", one.required ? "font-medium text-ink" : "text-ink-2")}>{one.required ? "Required" : "Optional"}</span>
                  </button>
                  <DropdownMenu onOpenChange={(next) => next && (removing.current = false)}>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon-sm" data-focus={`menu:${one.id}`} aria-label={`More for ${label}`} disabled={busy}>
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={(event) => removing.current && event.preventDefault()}>
                      <DropdownMenuItem className="min-h-11" onSelect={() => edit(one.id)}>
                        <Pencil aria-hidden />
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem className="min-h-11" disabled={at === 0} onSelect={() => move(one.id, -1)}>
                        <ArrowUp aria-hidden />
                        Move up
                      </DropdownMenuItem>
                      <DropdownMenuItem className="min-h-11" disabled={at === items.length - 1} onSelect={() => move(one.id, 1)}>
                        <ArrowDown aria-hidden />
                        Move down
                      </DropdownMenuItem>
                      <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={() => remove(one.id)}>
                        <Trash2 aria-hidden />
                        Remove
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {mine.map((error) => (
                  <FieldError key={error.at} id={`${uid}-${one.id}-${error.at}`} text={error.text} />
                ))}
              </li>
            );
          })}
        </ul>
      )}

      {picking ? (
        <div className="flex flex-col gap-3 rounded-xl border border-line bg-ground p-3.5">
          <div className="flex items-center gap-2">
            <b className="flex-1 text-sm font-semibold">Add check</b>
            <Button type="button" variant="ghost" className={SMALL} aria-label="Cancel adding a check" onClick={() => setPicking(false)}>
              Cancel
            </Button>
          </div>
          <p className="text-sm text-ink-2">What kind of answer does it take?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {KINDS.map((one) => (
              <button
                key={one.kind}
                type="button"
                onClick={() => add(one.kind)}
                className="flex min-h-11 flex-col items-start gap-0.5 rounded-lg border border-line bg-card px-3 py-2 text-left outline-none hover:bg-ground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="text-sm font-semibold text-ink">{checkKindText(one.kind)}</span>
                <span className="text-sm text-ink-2">{one.example}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <Button type="button" variant="secondary" className={cn(SMALL, "w-fit")} data-focus="add" disabled={editingId !== null} onClick={() => setPicking(true)}>
          <Plus aria-hidden />
          Add check
        </Button>
      )}

      {listError && <FieldError id={`${uid}-list`} text={listError.text} />}
      {why !== null && (
        <p className="flex items-start gap-1.5 text-sm text-ink-2 [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {why}
        </p>
      )}
    </div>
  );

  return (
    <Section
      section="checks"
      {...frame}
      onCancel={onCancel}
      onDone={() => onDone({ checklist: keepUntouched(finish(items, savedKeys), value.checklist) })}
      doneDisabled={doneDisabled}
      form={form}
    />
  );
}

interface CheckEditorProps {
  form: FormCheck;
  isNew: boolean;
  /** The check's place in the list, which its messages' `at` starts with. */
  index: number;
  /** What to fix; empty until Keep check was pressed once. */
  errors: FormError[];
  idPrefix: string;
  onChange: (change: Partial<FormCheck>) => void;
  onKeep: () => void;
  onCancel: () => void;
}

/** One check open for editing: its fields by kind, and Keep check or Cancel. The kind can't change once the check is made. */
function CheckEditor({ form, isNew, index, errors, idPrefix, onChange, onKeep, onCancel }: CheckEditorProps) {
  const error = (suffix: string) => errors.find((one) => one.at === `${index}.${suffix}`);
  const field = (suffix: string, id: string) => {
    const one = error(suffix);
    return { "aria-invalid": one ? true : undefined, "aria-describedby": one ? id : undefined } as const;
  };
  // Enter in a field keeps the check; Done is off while one is open, so it would do nothing otherwise.
  const keepOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    onKeep();
  };

  const labelId = `${idPrefix}-label`;
  const labelError = error("label");
  const unitId = `${idPrefix}-unit`;
  const minId = `${idPrefix}-min`;
  const maxId = `${idPrefix}-max`;
  const requiredId = `${idPrefix}-required`;
  const optionsId = `${idPrefix}-options`;
  const optionsErrors = errors.filter((one) => one.at === `${index}.options`);

  const setAnswer = (id: string, change: Partial<FormAnswer>) => onChange({ answers: form.answers.map((answer) => (answer.id === id ? { ...answer, ...change } : answer)) });

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-ground p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm font-semibold">{isNew ? "New check" : "Edit check"}</b>
        <span className="rounded-full bg-panel-soft px-2 py-0.5 text-caption font-medium text-ink-2">{checkKindText(form.kind)}</span>
        <span className="flex-1" />
        <Button type="button" variant="ghost" className={SMALL} aria-label="Cancel this check" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="secondary" className={SMALL} onClick={onKeep}>
          Keep check
        </Button>
      </div>

      <div className={cn("grid gap-3", form.kind === "number" && "md:grid-cols-2")}>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={labelId}>Label</Label>
          <Input id={labelId} autoFocus value={form.label} onChange={(event) => onChange({ label: event.target.value })} onKeyDown={keepOnEnter} {...field("label", `${labelId}-error`)} />
          {labelError && <FieldError id={`${labelId}-error`} text={labelError.text} />}
        </div>
        {form.kind === "number" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={unitId}>
              Unit <span className="font-normal text-ink-2">(optional)</span>
            </Label>
            <Input id={unitId} maxLength={20} value={form.unit} onChange={(event) => onChange({ unit: event.target.value })} onKeyDown={keepOnEnter} />
          </div>
        )}
      </div>

      {form.kind === "number" && (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={minId}>
              Lowest <span className="font-normal text-ink-2">(optional)</span>
            </Label>
            <Input id={minId} inputMode="decimal" value={form.min} onChange={(event) => onChange({ min: event.target.value })} onKeyDown={keepOnEnter} {...field("min", `${minId}-error`)} />
            {error("min") && <FieldError id={`${minId}-error`} text={error("min")!.text} />}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={maxId}>
              Highest <span className="font-normal text-ink-2">(optional)</span>
            </Label>
            <Input id={maxId} inputMode="decimal" value={form.max} onChange={(event) => onChange({ max: event.target.value })} onKeyDown={keepOnEnter} {...field("max", `${maxId}-error`)} />
            {error("max") && <FieldError id={`${maxId}-error`} text={error("max")!.text} />}
          </div>
        </div>
      )}

      {form.kind === "yes_no" && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-ink">Passes when the answer is</span>
          <Segmented
            label="Passes when the answer is"
            value={form.passingAnswer ? "yes" : "no"}
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
            ]}
            onPick={(next) => onChange({ passingAnswer: next === "yes" })}
          />
        </div>
      )}

      {form.kind === "choice" && (
        <fieldset className="flex flex-col gap-2" aria-describedby={optionsErrors.length > 0 ? `${optionsId} ${optionsId}-error` : optionsId}>
          <legend className="mb-1.5 text-caption font-medium text-ink">Answers</legend>
          {form.answers.map((answer, at) => {
            const answerError = error(`options.${at}.label`);
            const answerId = `${idPrefix}-answer-${answer.id}`;
            return (
              <div key={answer.id} className="flex flex-wrap items-start gap-2">
                <div className="flex min-w-40 flex-1 flex-col gap-1">
                  <Input
                    aria-label={`Answer ${at + 1}`}
                    aria-invalid={answerError ? true : undefined}
                    aria-describedby={answerError ? `${answerId}-error` : undefined}
                    value={answer.label}
                    onChange={(event) => setAnswer(answer.id, { label: event.target.value })}
                    onKeyDown={keepOnEnter}
                  />
                  {answerError && <FieldError id={`${answerId}-error`} text={answerError.text} />}
                </div>
                <Segmented
                  label={`Answer ${at + 1}: passes or fails`}
                  value={answer.passing ? "passes" : "fails"}
                  options={[
                    { value: "passes", label: "Passes" },
                    { value: "fails", label: "Fails" },
                  ]}
                  onPick={(next) => setAnswer(answer.id, { passing: next === "passes" })}
                />
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove answer ${at + 1}`} onClick={() => onChange({ answers: form.answers.filter((one) => one.id !== answer.id) })}>
                  <X aria-hidden />
                </Button>
              </div>
            );
          })}
          <Button
            type="button"
            variant="ghost"
            className={cn(SMALL, "w-fit")}
            disabled={form.answers.length >= MAX_ANSWERS}
            onClick={() => onChange({ answers: [...form.answers, { id: newId(), key: null, label: "", passing: false }] })}
          >
            <Plus aria-hidden />
            Add answer
          </Button>
          <p id={optionsId} className="text-sm text-ink-2">
            2 to 20 answers. At least one passes.
          </p>
          {optionsErrors.length > 0 && (
            <div id={`${optionsId}-error`} className="flex flex-col gap-1">
              {optionsErrors.map((one, n) => (
                <FieldError key={one.text} id={`${optionsId}-error-${n}`} text={one.text} />
              ))}
            </div>
          )}
        </fieldset>
      )}

      <div className="flex items-center gap-2.5">
        <Checkbox id={requiredId} checked={form.required} onCheckedChange={(next) => onChange({ required: next === true })} />
        <Label htmlFor={requiredId} className="text-sm leading-snug">
          Required: a piece can’t pass without an answer
        </Label>
      </div>
    </div>
  );
}
