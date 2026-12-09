"use client";

import { useId, useState } from "react";

import { useOptionGroups } from "@/lib/catalog/queries";
import type { RunRule } from "@/lib/workflows/draft";
import { runsText } from "@/lib/workflows/words";

export interface RunsFieldProps {
  rule: RunRule;
  /** Whether the person may change the workflow at all; without it the rule is only words. */
  editable: boolean;
  /** A priced step: its rule decides what customers are charged, so it also takes permission to edit pricing, which the person lacks. */
  lockedForPricing: boolean;
  /** Stops the controls while something else (an open section, a save) holds the steps. */
  disabled?: boolean;
  onChange: (rule: RunRule) => void;
}

/** The read-only line under a priced step's rule for someone who may edit workflows but not pricing. */
export const RUNS_LOCKED_NOTE = "Changing when a priced step runs changes what customers are charged, which needs permission to edit pricing.";

type Mode = RunRule["when"];

/**
 * When a step runs, in words, and (for someone who may change it) Always, Only when and Unless with the option values to
 * pick. Choosing Only when or Unless with no value picked changes nothing yet: the rule stays Always until a value is
 * picked, so what is sent is never a rule erp-api would refuse. Unticking the last value goes back to Always the same way.
 */
export function RunsField({ rule, editable, lockedForPricing, disabled = false, onChange }: RunsFieldProps) {
  return (
    // Words only sit to the right like the other facts; with controls or a note under them the block takes its own line, from the left.
    <div className={editable ? "flex flex-col items-start gap-2 text-left" : "flex flex-col items-end gap-2 text-right"}>
      <p className="font-medium text-ink [overflow-wrap:anywhere]">{runsText(rule)}</p>
      {editable && lockedForPricing && <p className="text-sm font-normal text-ink-2 [overflow-wrap:anywhere]">{RUNS_LOCKED_NOTE}</p>}
      {editable && !lockedForPricing && <RunsPicker rule={rule} disabled={disabled} onChange={onChange} />}
    </div>
  );
}

const MODES: { value: Mode; label: string }[] = [
  { value: "always", label: "Always" },
  { value: "chosen", label: "Only when" },
  { value: "not_chosen", label: "Unless" },
];

function RunsPicker({ rule, disabled, onChange }: { rule: RunRule; disabled: boolean; onChange: (rule: RunRule) => void }) {
  const uid = useId();
  // Only when or Unless picked before any value: nothing to send yet, so the draft's rule stays Always meanwhile.
  const [waiting, setWaiting] = useState<Exclude<Mode, "always"> | null>(null);
  const mode: Mode = rule.when !== "always" ? rule.when : (waiting ?? "always");
  const picked = rule.when === "always" ? [] : rule.values;

  function pickMode(next: Mode) {
    if (next === "always") {
      setWaiting(null);
      if (rule.when !== "always") onChange({ when: "always" });
    } else if (rule.when === "always") {
      setWaiting(next);
    } else if (rule.when !== next) {
      onChange({ when: next, values: rule.values });
    }
  }

  function toggle(value: { id: string; name: string }) {
    if (mode === "always") return;
    const has = picked.some((one) => one.id === value.id);
    const values = has ? picked.filter((one) => one.id !== value.id) : [...picked, { id: value.id, name: value.name }];
    if (values.length === 0) {
      setWaiting(mode);
      onChange({ when: "always" });
    } else {
      setWaiting(null);
      onChange({ when: mode, values });
    }
  }

  return (
    <div className="flex w-full flex-col gap-3 text-left text-sm font-normal">
      <div role="radiogroup" aria-label="When it runs" className="flex flex-wrap gap-x-4 gap-y-1">
        {MODES.map((one) => (
          <label key={one.value} className="flex min-h-9 items-center gap-2 rounded-lg px-1 text-ink hover:bg-panel-soft pointer-coarse:min-h-11">
            <input
              type="radio"
              name={`${uid}-mode`}
              className="size-4 shrink-0 accent-ink"
              checked={mode === one.value}
              disabled={disabled}
              onChange={() => pickMode(one.value)}
            />
            {one.label}
          </label>
        ))}
      </div>

      {mode !== "always" && <RunsValues mode={mode} picked={picked} disabled={disabled} onToggle={toggle} />}
    </div>
  );
}

/** The option values to pick, by option group. They are read only once Only when or Unless is chosen. */
function RunsValues({
  mode,
  picked,
  disabled,
  onToggle,
}: {
  mode: Exclude<Mode, "always">;
  picked: { id: string; name: string }[];
  disabled: boolean;
  onToggle: (value: { id: string; name: string }) => void;
}) {
  const groups = useOptionGroups(false);
  return (
    <>
      <p className="text-ink-2">{mode === "chosen" ? "Pick the values that make this step run." : "Pick the values that make this step be skipped."}</p>
      {picked.length === 0 && <p className="text-ink-2">Until one is picked, the step runs always.</p>}
      {groups.isPending && (
        <p role="status" className="text-ink-2">
          Loading the values…
        </p>
      )}
      {groups.isError && (
        <p role="alert" className="text-late-ink">
          The values couldn’t be loaded.
        </p>
      )}
      {groups.data?.map((group) => (
        <fieldset key={group.id} className="flex min-w-0 flex-col gap-0.5">
          <legend className="mb-0.5 font-medium text-ink-2 [overflow-wrap:anywhere]">{group.name}</legend>
          {group.values.map((value) => (
            <label key={value.id} className="flex min-h-9 items-center gap-2.5 rounded-lg px-1 text-ink hover:bg-panel-soft pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-ink"
                checked={picked.some((one) => one.id === value.id)}
                disabled={disabled}
                onChange={() => onToggle(value)}
              />
              <span className="[overflow-wrap:anywhere]">{value.name}</span>
            </label>
          ))}
        </fieldset>
      ))}
    </>
  );
}
