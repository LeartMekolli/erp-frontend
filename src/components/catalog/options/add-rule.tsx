"use client";

import { TriangleAlert } from "lucide-react";
import { useId, useRef, useState } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { CreateRuleBody, OptionGroup, OptionRule, OptionValue } from "@/lib/api/schema-types";
import { retiredOf, ruleConflictOf } from "@/lib/catalog/conflicts";
import { ruleSentence, ruleText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

type Kind = CreateRuleBody["kind"];

const KINDS: { kind: Kind; label: string; line: string }[] = [
  { kind: "requires", label: "Only with", line: "Needs one of these" },
  { kind: "excludes", label: "Not with", line: "Rules these out" },
];

export interface AddRuleProps {
  /** The value the rule is for. */
  value: OptionValue;
  /** Every group, retired ones too: the picker offers the live values of the live ones, except those of `value`'s own group. */
  groups: OptionGroup[];
  /** The value's rules now, so no rule that already exists is offered again. */
  rules: OptionRule[];
  /** Makes the rule. A refusal it throws is told here, in words; nothing else changes. */
  onAdd: (body: CreateRuleBody) => Promise<void>;
}

/** Whether `ids` are exactly the targets of `rule`, in any order. */
const sameTargets = (rule: OptionRule, ids: string[]) => rule.target_value_ids.length === ids.length && ids.every((id) => rule.target_value_ids.includes(id));

/**
 * Why a rule is refused as a contradiction: it would leave a value that could never be picked, because every value it needs is
 * ruled out. The value is the existing rule's own when that rule is the one needing values (a "Only with" rule); otherwise it is
 * the value the new rule is for. The existing rule is named when erp-api sends it.
 */
function neverPickedText(rule: OptionRule | null, valueName: string): string {
  const stuck = rule !== null && rule.kind === "requires" ? rule.value.name : valueName;
  return rule === null ? `With this rule, ${stuck} could never be picked.` : `With this rule, ${stuck} could never be picked: it conflicts with "${ruleText(rule)}".`;
}

/**
 * Add rule, in place: "Only with" (choosing the value needs one of the targets) or "Not with" (it rules them out), then the
 * values from any other group, and a sentence saying what the rule will do before it is made. A rule is never edited, only removed
 * and added again. erp-api's refusals (the rule is there, it contradicts another, a value was retired meanwhile) are told in
 * words under the picker.
 */
export function AddRule({ value, groups, rules, onAdd }: AddRuleProps) {
  const id = useId();
  const online = useOnline();
  const sending = useRef(false);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("requires");
  const [chosen, setChosen] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A value already alone in a rule of this kind isn't offered again; a set of them that repeats a rule is refused below.
  const taken = new Set(rules.filter((rule) => rule.kind === kind && rule.target_value_ids.length === 1).map((rule) => rule.target_value_ids[0]));
  const offered = groups
    // A configuration holds one value per group, so a rule between two values of a group could never be met: that group isn't offered.
    .filter((group) => group.active && group.id !== value.group_id)
    .map((group) => ({ group, values: group.values.filter((one) => one.active && !taken.has(one.id)) }))
    .filter((entry) => entry.values.length > 0);
  const all = groups.flatMap((group) => group.values);
  // In the order the groups list them, so what is sent doesn't depend on the order of the clicks.
  const targets = offered.flatMap((entry) => entry.values).filter((one) => chosen.includes(one.id));
  const targetIds = targets.map((one) => one.id);
  const repeated = targetIds.length > 0 && rules.some((rule) => rule.kind === kind && sameTargets(rule, targetIds));
  const sentence = ruleSentence(kind, value.name, targets.map((one) => one.name));

  function close() {
    setOpen(false);
    setKind("requires");
    setChosen([]);
    setProblem(null);
  }

  function toggle(valueId: string) {
    setChosen((now) => (now.includes(valueId) ? now.filter((one) => one !== valueId) : [...now, valueId]));
    setProblem(null);
  }

  /** erp-api's refusal in words. A retired value names itself by the field erp-api points at. */
  function refusalText(error: unknown, sentTargets: string[]): string {
    const conflict = ruleConflictOf(error);
    if (conflict?.code === "rule_exists") return "That rule already exists.";
    if (conflict) return neverPickedText(conflict.rule, value.name);
    const retired = retiredOf(error);
    if (retired?.code === "option_value_retired") {
      const at = /^target_value_ids\.(\d+)$/.exec(retired.path)?.[1];
      const named = at === undefined ? value.id : sentTargets[Number(at)];
      const name = all.find((one) => one.id === named)?.name;
      return `${name ?? "A value"} was retired meanwhile. Pick the values again.`;
    }
    // erp-api's 400 for a target in the value's own group, which the picker never offers: a fixed sentence, not erp-api's own.
    if (isApiProblem(error) && error.status === 400 && error.errors?.some((one) => one.path.startsWith("target_value_ids."))) {
      return "A rule can't point at a value of the same group.";
    }
    return errorMessage(error);
  }

  async function add() {
    if (sending.current || !online || targetIds.length === 0 || repeated) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await onAdd({ kind, value_id: value.id, target_value_ids: targetIds });
      close();
    } catch (error) {
      setProblem(refusalText(error, targetIds));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div>
        <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => setOpen(true)}>
          Add rule
        </Button>
      </div>
    );
  }

  return (
    <form
      noValidate
      aria-label={`Add a rule for ${value.name}`}
      className="flex flex-col gap-3.5 rounded-xl bg-panel-soft p-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3.5">
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="text-caption font-medium text-ink-2">Add rule</legend>
          <div className="flex flex-col gap-1.5 sm:flex-row">
            {KINDS.map((one) => (
              <label key={one.kind} className="flex min-h-11 flex-1 cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-card px-3 py-2 text-sm has-[:checked]:border-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet md:min-h-0">
                <input
                  type="radio"
                  name={`${id}-kind`}
                  checked={kind === one.kind}
                  onChange={() => {
                    setKind(one.kind);
                    setProblem(null);
                  }}
                  className="mt-0.5 size-4 shrink-0 accent-ink"
                />
                <span className="flex flex-col">
                  <span className="font-semibold text-ink">{one.label}</span>
                  <span className="text-caption text-ink-2">{one.line}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="text-caption font-medium text-ink-2">Values</legend>
          {offered.length === 0 ? (
            <p className="text-sm text-ink-2">No value in another group is left to pick for this rule.</p>
          ) : (
            offered.map((entry) => (
              <fieldset key={entry.group.id} className="flex min-w-0 flex-col gap-0.5">
                <legend className="pb-0.5 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{entry.group.name}</legend>
                {entry.values.map((one) => (
                  <label key={one.id} className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-ink pointer-coarse:min-h-11">
                    <input type="checkbox" checked={chosen.includes(one.id)} onChange={() => toggle(one.id)} className="size-4 shrink-0 accent-ink" />
                    <span className="[overflow-wrap:anywhere]">{one.name}</span>
                  </label>
                ))}
              </fieldset>
            ))
          )}
        </fieldset>
      </fieldset>

      {/* Always there, empty until a value is picked: a live region added with its text isn't reliably announced. */}
      <p aria-live="polite" className="text-sm text-ink [overflow-wrap:anywhere] empty:hidden">
        {repeated ? "That rule already exists." : sentence}
      </p>
      {problem && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!online && <span className="mr-auto text-caption text-ink-2">{OFFLINE}</span>}
        <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" className="pointer-coarse:h-11" disabled={!online || busy || targetIds.length === 0 || repeated} aria-busy={busy || undefined}>
          {busy ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );
}
