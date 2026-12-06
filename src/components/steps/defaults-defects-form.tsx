"use client";

import { X } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { DefectListItem, StepTypeListItem } from "@/lib/api/schema-types";
import { NOTE, type DefaultDefect } from "@/lib/workflows/defaults";

import { AddDefect } from "../workflows/sections/add-defect";
import { Segmented } from "../workflows/sections/form-parts";
import { Section, type SectionFrame } from "../workflows/sections/section";

type Outcome = DefaultDefect["outcome"];

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "rework", label: "Rework" },
  { value: "scrap", label: "Scrap" },
  { value: "continue", label: "Continue" },
];

export interface DefaultsDefectsFormProps {
  /** The defects the step usually allows, as the panel has them. */
  value: DefaultDefect[];
  /** Every defect, turned-off ones too: a turned-off one the defaults keep is marked Off, and never offered again. */
  defects: DefectListItem[];
  /** Every step type, turned-off ones too: a rework goes back to this step or to an active one (a kept turned-off one stays listed). */
  stepTypes: StepTypeListItem[];
  /** The step these defaults belong to (null for a new one): it is "This step", so it isn't listed as another step. */
  stepTypeId?: string | null;
  onDone: (value: DefaultDefect[]) => void;
  onCancel: () => void;
  frame: SectionFrame;
}

/**
 * The step's usual defects section: its frame, and while open one row per defect with what usually happens (Rework asks
 * where the piece goes back to: this step, or an active step) and Add defect. A defect added starts from its own usual
 * outcome and rework step, which is left out when that step is turned off, and a defect made here by name is made at once.
 * Unlike a workflow step's "When a piece fails" it names step types, not the keys of a workflow's steps.
 */
export function DefaultsDefectsForm({ value, defects, stepTypes, stepTypeId = null, onDone, onCancel, frame }: DefaultsDefectsFormProps) {
  const root = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<DefaultDefect[]>(() => value.map((row) => ({ ...row })));
  // What adding a defect left out (its rework step is turned off), and the defects this form made.
  const [notes, setNotes] = useState<string[]>([]);
  const [made, setMade] = useState<string[]>([]);

  // Each time the form opens it starts from what the panel has now.
  const [wasEditing, setWasEditing] = useState(frame.editing);
  if (frame.editing !== wasEditing) {
    setWasEditing(frame.editing);
    if (frame.editing) {
      setRows(value.map((row) => ({ ...row })));
      setNotes([]);
      setMade([]);
    }
  }

  const nameOf = (row: DefaultDefect) => defects.find((one) => one.id === row.defect_id)?.name ?? row.name;
  const isOff = (row: DefaultDefect) => defects.find((one) => one.id === row.defect_id)?.active === false;
  const taken = new Set(rows.map((row) => row.defect_id));

  function change(id: string, next: Partial<DefaultDefect>) {
    setRows((list) => list.map((row) => (row.defect_id === id ? { ...row, ...next } : row)));
  }

  function remove(id: string) {
    // The removed button goes with its row: the keyboard's place moves to Add defect.
    setTimeout(() => root.current?.querySelector<HTMLElement>('[data-focus="add-defect"]')?.focus(), 0);
    setRows((list) => list.filter((row) => row.defect_id !== id));
  }

  function add(defect: DefectListItem, created: boolean) {
    const target = defect.outcome === "rework" ? defect.rework_to_step_type : null;
    const goesTo = target !== null && target.active ? target.id : null;
    setRows((list) => [...list, { defect_id: defect.id, name: defect.name, outcome: defect.outcome, rework_to_step_type_id: goesTo }]);
    if (target !== null && !target.active) setNotes((list) => [...list, NOTE.reworkStepOff(defect.name, target.name)]);
    if (created) setMade((list) => [...list, defect.name]);
  }

  const form = (
    <div ref={root} className="flex flex-col gap-3">
      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => {
            const name = nameOf(row);
            // A rework that names the step's own type is the same as "This step".
            const target = row.rework_to_step_type_id === stepTypeId ? null : row.rework_to_step_type_id;
            const known = target === null ? undefined : stepTypes.find((one) => one.id === target);
            return (
              <li key={row.defect_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-card px-3 py-2">
                <span className="flex min-w-32 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
                  {isOff(row) && (
                    <span className="flex items-center gap-1.5 text-sm text-ink-2">
                      <span aria-hidden className="size-2 rounded-full bg-ink-2" />
                      Off
                    </span>
                  )}
                </span>
                <Segmented
                  label={`${name}: what usually happens`}
                  value={row.outcome}
                  options={OUTCOMES}
                  onPick={(outcome) => change(row.defect_id, { outcome, rework_to_step_type_id: outcome === "rework" ? row.rework_to_step_type_id : null })}
                />
                {row.outcome === "rework" && (
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="text-sm text-ink-2">
                      goes back to
                    </span>
                    <NativeSelect
                      aria-label={`${name}: goes back to`}
                      className="h-9 w-44 pointer-coarse:h-11"
                      value={target ?? ""}
                      onChange={(event) => change(row.defect_id, { rework_to_step_type_id: event.target.value === "" ? null : event.target.value })}
                    >
                      <option value="">This step</option>
                      {stepTypes
                        .filter((one) => one.active && one.id !== stepTypeId)
                        .map((one) => (
                          <option key={one.id} value={one.id}>
                            {one.name}
                          </option>
                        ))}
                      {/* A step the defaults already name stays listed when it is turned off (or gone), so what is kept can be seen. */}
                      {target !== null && !(known?.active ?? false) && (
                        <option value={target}>{known ? `${known.name} (off)` : "A step that’s no longer listed"}</option>
                      )}
                    </NativeSelect>
                  </span>
                )}
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={() => remove(row.defect_id)}>
                  <X aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <AddDefect taken={taken} defects={defects} onPick={add} />
      {(made.length > 0 || notes.length > 0) && (
        <div role="status" className="flex flex-col gap-1 rounded-xl bg-lilac px-3.5 py-2.5 text-sm text-ink">
          {made.map((name) => (
            <p key={`made-${name}`} className="[overflow-wrap:anywhere]">{`${name} is created now, even if you cancel.`}</p>
          ))}
          {notes.map((note) => (
            <p key={note} className="[overflow-wrap:anywhere]">
              {note}
            </p>
          ))}
        </div>
      )}
    </div>
  );

  return <Section section="failing" {...frame} onCancel={onCancel} onDone={() => onDone(rows.map((row) => ({ ...row })))} form={form} />;
}
