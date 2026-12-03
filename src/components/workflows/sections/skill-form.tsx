"use client";

import { useId, useState } from "react";

import type { WorkflowSkill } from "@/lib/api/schema-types";
import type { SectionValue } from "@/lib/workflows/rules";

import { Section, type SectionFrame } from "./section";

export interface SkillFormProps {
  /** The skill the step requires now, as the draft has it. */
  value: SectionValue<"skill">;
  /** Every skill, archived ones too: a kept archived skill is named from here. */
  skills: WorkflowSkill[];
  /** A partner step: its people are the partner's, so only Anyone (and the skill it still has, to take off) is listed. */
  partner?: boolean;
  onDone: (value: SectionValue<"skill">) => void;
  onCancel: () => void;
  frame: SectionFrame;
}

/**
 * The Who may do it section: its frame, and while open Anyone plus the active skills. A skill that is archived (or no
 * longer listed) and that the step still has stays listed as the current choice, marked, until another is picked; it
 * can't be picked again after that.
 */
export function SkillForm({ value, skills, partner = false, onDone, onCancel, frame }: SkillFormProps) {
  const uid = useId();
  const [picked, setPicked] = useState<string | null>(value.required_skill_id);

  // Each time the form opens it starts from what the draft has now.
  const [wasEditing, setWasEditing] = useState(frame.editing);
  if (frame.editing !== wasEditing) {
    setWasEditing(frame.editing);
    if (frame.editing) setPicked(value.required_skill_id);
  }

  const kept = value.required_skill_id === null ? undefined : skills.find((skill) => skill.id === value.required_skill_id);
  const keptOff = value.required_skill_id !== null && (kept === undefined || kept.archived);
  // On a partner step only the skill it still has is listed, next to Anyone: the form is there to take it off.
  const active = skills.filter((skill) => !skill.archived && (!partner || skill.id === value.required_skill_id));
  const group = `${uid}-skill`;

  const form = (
    <div role="radiogroup" aria-label="Who may do it" className="flex flex-col gap-1">
      <Choice name={group} label="Anyone who may move pieces" checked={picked === null} onPick={() => setPicked(null)} />
      {keptOff && picked === value.required_skill_id && (
        <Choice
          name={group}
          label={`${kept?.name ?? "A skill that’s no longer listed"} (${kept ? "archived" : "not listed"})`}
          note="The step keeps it"
          checked
          onPick={() => setPicked(value.required_skill_id)}
        />
      )}
      {active.map((skill) => (
        <Choice key={skill.id} name={group} label={skill.name} checked={picked === skill.id} onPick={() => setPicked(skill.id)} />
      ))}
    </div>
  );

  return <Section section="skill" {...frame} onCancel={onCancel} onDone={() => onDone({ required_skill_id: picked })} form={form} />;
}

function Choice({ name, label, note, checked, onPick }: { name: string; label: string; note?: string; checked: boolean; onPick: () => void }) {
  const noteId = useId();
  return (
    <label className="flex min-h-9 items-center gap-2.5 rounded-lg px-1 text-sm text-ink hover:bg-panel-soft pointer-coarse:min-h-11">
      <input type="radio" name={name} className="size-4 shrink-0 accent-ink" checked={checked} aria-describedby={note ? noteId : undefined} onChange={onPick} />
      <span className="[overflow-wrap:anywhere]">{label}</span>
      {note && (
        <span id={noteId} className="text-ink-2">
          {note}
        </span>
      )}
    </label>
  );
}
