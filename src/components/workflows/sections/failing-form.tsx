"use client";

import { Lock, Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NativeSelect } from "@/components/ui/native-select";
import type { DefectListItem } from "@/lib/api/schema-types";
import { copyDefect } from "@/lib/workflows/defaults";
import { checkFailing, type SectionValue, type StepRules } from "@/lib/workflows/rules";

import { AddDefect } from "./add-defect";
import { FieldError, Segmented } from "./form-parts";
import { Section, type SectionFrame } from "./section";

type Defect = StepRules["defects"][number];
type Outcome = Defect["outcome"];

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "rework", label: "Rework" },
  { value: "scrap", label: "Scrap" },
  { value: "continue", label: "Continue" },
];

const SMALL = "h-9 px-3 pointer-coarse:h-11";

export interface FailingFormProps {
  /** The step's defects and the steps a failed piece may go back to, as the draft has them. */
  value: SectionValue<"failing">;
  stepKey: string;
  /** This step and the ones before it, in order: the only places a piece may go back to. */
  steps: { key: string; name: string; stepTypeId: string }[];
  /** The steps after this one, in order. A step the draft left pointing at one of them is shown and has to be fixed. */
  later?: { key: string; name: string }[];
  /** Every defect, turned-off ones too: a turned-off one the step still has is named and marked, and never offered again. */
  defects: DefectListItem[];
  /** `notes` say what adding a defect changed from its usual settings, for the defects still on the step. */
  onDone: (value: SectionValue<"failing">, notes: string[]) => void;
  onCancel: () => void;
  frame: SectionFrame;
}

/**
 * The When a piece fails section: its frame, and while open each defect with what it does (Rework asks where the piece
 * goes back to), Add defect, and May go back to. Done keeps the defects, and `rework_targets` becomes the defects'
 * rework steps plus the ones picked here, in the order the steps run. Done is off while anything is wrong, with the
 * message beside it.
 */
export function FailingForm({ value, stepKey, steps, later = [], defects, onDone, onCancel, frame }: FailingFormProps) {
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Defect[]>(() => value.defects.map((defect) => ({ ...defect })));
  const [extra, setExtra] = useState<string[]>(() => [...value.rework_targets]);
  // What adding a defect changed from its usual settings (a rework step that isn't earlier, or is turned off).
  const [added, setAdded] = useState<{ defectId: string; text: string }[]>([]);

  // Each time the form opens it starts from what the draft has now.
  const [wasEditing, setWasEditing] = useState(frame.editing);
  if (frame.editing !== wasEditing) {
    setWasEditing(frame.editing);
    if (frame.editing) {
      setRows(value.defects.map((defect) => ({ ...defect })));
      setExtra([...value.rework_targets]);
      setAdded([]);
    }
  }

  const order = [...steps, ...later];
  const keys = order.map((one) => one.key);
  const names = new Map(order.map((one) => [one.key, one.name] as const));
  const here = steps.findIndex((one) => one.key === stepKey);
  const nameOf = (defect: Defect) => defects.find((one) => one.id === defect.defect_id)?.name ?? defect.name;
  const descriptionOf = (defect: Defect) => defects.find((one) => one.id === defect.defect_id)?.description ?? null;
  const isOff = (defect: Defect) => defects.find((one) => one.id === defect.defect_id)?.active === false;

  // Each step a defect sends pieces back to is locked in May go back to, with the defects that use it.
  const lockedBy = new Map<string, string[]>();
  for (const defect of rows) {
    if (defect.outcome !== "rework" || defect.rework_to === null) continue;
    lockedBy.set(defect.rework_to, [...(lockedBy.get(defect.rework_to) ?? []), nameOf(defect)]);
  }
  const wanted = new Set([...extra, ...lockedBy.keys()]);
  // In the order the steps run; a key no step has any more comes last, so it can be seen and removed.
  const targets = [...keys.filter((key) => wanted.has(key)), ...[...wanted].filter((key) => !keys.includes(key))];
  const addable = steps.filter((one) => !wanted.has(one.key));

  const errors = checkFailing({ defects: rows.map((defect) => ({ ...defect, name: nameOf(defect) })), rework_targets: targets }, keys, here < 0 ? steps.length - 1 : here, names);
  const errorAt = (at: string) => errors.find((error) => error.at === at);
  const listError = errorAt("defects");
  const targetErrors = errors.filter((error) => error.at.startsWith("rework_targets."));

  function change(id: string, next: Partial<Defect>) {
    setRows((list) => list.map((defect) => (defect.defect_id === id ? { ...defect, ...next } : defect)));
  }

  /** After a removal the removed button is gone: the keyboard's place moves to `to`, found by its `data-focus`. */
  function focusSoon(to: string) {
    setTimeout(() => root.current?.querySelector<HTMLElement>(`[data-focus="${to}"]`)?.focus(), 0);
  }

  function removeDefect(id: string) {
    const at = rows.findIndex((one) => one.defect_id === id);
    const near = rows[at + 1] ?? rows[at - 1];
    focusSoon(near ? `defect:${near.defect_id}` : "add-defect");
    setRows((list) => list.filter((one) => one.defect_id !== id));
  }

  function removeTarget(key: string) {
    // Only the pills that aren't locked have a button; the removed step becomes addable, so Add a step is there as a last resort.
    const loose = targets.filter((one) => !lockedBy.has(one) && one !== key);
    const at = targets.indexOf(key);
    const near = loose.find((one) => targets.indexOf(one) > at) ?? loose[loose.length - 1];
    focusSoon(near ? `pill:${near}` : "add-step");
    setExtra((list) => list.filter((one) => one !== key));
  }

  const taken = new Set(rows.map((defect) => defect.defect_id));

  /** The defect joins with its own usual outcome and rework step; a rework step it can't keep is said under the list. */
  function addDefect(defect: DefectListItem) {
    const copy = copyDefect(defect, { key: stepKey, index: here < 0 ? steps.length - 1 : here }, steps);
    setRows((list) => [...list, copy.row]);
    const text = copy.note;
    if (text !== null) setAdded((list) => (list.some((one) => one.text === text) ? list : [...list, { defectId: defect.id, text }]));
  }
  // A note goes with its defect: one removed from the list says nothing, and keeps nothing on the step.
  const notes = added.filter((one) => taken.has(one.defectId)).map((one) => one.text);
  const targetsId = `${uid}-targets`;

  const form = (
    <div ref={root} className="flex flex-col gap-3">
      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((defect, at) => {
            const name = nameOf(defect);
            const hint = descriptionOf(defect);
            const reworkError = errorAt(`defects.${at}.rework_to`);
            const errorId = `${uid}-${defect.defect_id}-error`;
            const picked = defect.rework_to !== null && steps.some((one) => one.key === defect.rework_to) ? defect.rework_to : "";
            return (
              <li key={defect.defect_id} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-card px-3 py-2">
                  <span className="flex min-w-32 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
                    {hint !== null && (
                      <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">
                        <span className="sr-only">{"From the defect's usual settings: "}</span>
                        {hint}
                      </span>
                    )}
                    {isOff(defect) && (
                      <span className="flex items-center gap-1.5 text-sm text-ink-2">
                        <span aria-hidden className="size-2 rounded-full bg-ink-2" />
                        Off, kept on this step
                      </span>
                    )}
                  </span>
                  <Segmented
                    label={`${name}: what happens`}
                    value={defect.outcome}
                    options={OUTCOMES}
                    onPick={(outcome) => change(defect.defect_id, { outcome, rework_to: outcome === "rework" ? defect.rework_to : null })}
                  />
                  {defect.outcome === "rework" && (
                    <span className="flex items-center gap-2">
                      <span aria-hidden className="text-sm text-ink-2">
                        back to
                      </span>
                      <NativeSelect
                        aria-label={`${name}: goes back to`}
                        aria-invalid={reworkError ? true : undefined}
                        aria-describedby={reworkError ? errorId : undefined}
                        className="h-9 w-44 pointer-coarse:h-11"
                        value={picked}
                        onChange={(event) => change(defect.defect_id, { rework_to: event.target.value === "" ? null : event.target.value })}
                      >
                        <option value="">Pick a step</option>
                        {steps.map((one) => (
                          <option key={one.key} value={one.key}>
                            {one.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </span>
                  )}
                  <Button type="button" variant="ghost" size="icon-sm" data-focus={`defect:${defect.defect_id}`} aria-label={`Remove ${name}`} onClick={() => removeDefect(defect.defect_id)}>
                    <X aria-hidden />
                  </Button>
                </div>
                {reworkError && <FieldError id={errorId} text={reworkError.text} />}
              </li>
            );
          })}
        </ul>
      )}
      {listError && <FieldError id={`${uid}-list`} text={listError.text} />}

      <AddDefect taken={taken} defects={defects} onPick={addDefect} />
      {notes.length > 0 && (
        <div role="status" className="flex flex-col gap-1 rounded-xl bg-lilac px-3.5 py-2.5 text-sm text-ink">
          {notes.map((note) => (
            <p key={note} className="[overflow-wrap:anywhere]">
              {note}
            </p>
          ))}
        </div>
      )}

      <div role="group" aria-labelledby={targetsId} className="flex flex-wrap items-center gap-2">
        <span id={targetsId} className="text-sm font-medium text-ink">
          May go back to
        </span>
        {targets.map((key) => {
          const name = names.get(key) ?? key;
          const users = lockedBy.get(key);
          return users ? (
            <span key={key} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-panel-soft px-2.5 text-sm text-ink [overflow-wrap:anywhere]">
              <Lock aria-hidden className="size-3.5 shrink-0 text-ink-2" />
              {name}
              <span className="text-ink-2">{`· used by ${users.join(", ")}`}</span>
            </span>
          ) : (
            <span key={key} className="inline-flex min-h-9 items-center gap-1 rounded-lg bg-panel-soft pl-2.5 text-sm text-ink [overflow-wrap:anywhere]">
              {name}
              <Button type="button" variant="ghost" size="icon-sm" className="size-8 pointer-coarse:size-11" data-focus={`pill:${key}`} aria-label={`Remove ${name} from May go back to`} onClick={() => removeTarget(key)}>
                <X aria-hidden />
              </Button>
            </span>
          );
        })}
        {addable.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" className={SMALL} data-focus="add-step">
                <Plus aria-hidden />
                Add a step
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              {addable.map((one) => (
                <DropdownMenuItem key={one.key} className="min-h-11" onSelect={() => setExtra((list) => [...list, one.key])}>
                  {one.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {targetErrors.map((error) => (
        <FieldError key={error.at} id={`${uid}-${error.at}`} text={error.text} />
      ))}
    </div>
  );

  return (
    <Section
      section="failing"
      {...frame}
      onCancel={onCancel}
      onDone={() => onDone({ defects: rows.map((defect) => ({ ...defect })), rework_targets: targets }, notes)}
      doneDisabled={errors.length > 0}
      form={form}
    />
  );
}
