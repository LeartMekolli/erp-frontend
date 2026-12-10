"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Field } from "@/components/auth/field";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { OptionGroup, Product } from "@/lib/api/schema-types";
import { retiredOf } from "@/lib/catalog/conflicts";
import { optionProblems, optionRowsOf, optionsBody, type FormProblems, type OptionRow } from "@/lib/catalog/product-form";
import { useOptionGroups, useSetProductOptions } from "@/lib/catalog/queries";
import { useOnline } from "@/lib/query/use-online";

import { Section, useSectionDraft, useSectionEdit } from "./section";

const TITLE = "Options";

/** What the last Save said: whether it was pressed (so the form's own checks show), erp-api's problems by field, and a sentence for the rest. */
interface Feedback {
  attempted: boolean;
  server: FormProblems;
  general: string | null;
}

const NONE: Feedback = { attempted: false, server: {}, general: null };

/** The groups and values by id, with the words that name them: "(retired)" follows a retired one. */
function namesOf(groups: readonly OptionGroup[]) {
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const valueById = new Map(groups.flatMap((group) => group.values.map((value) => [value.id, value] as const)));
  const retired = (name: string, active: boolean) => (active ? name : `${name} (retired)`);
  return {
    groupById,
    group: (id: string) => {
      const found = groupById.get(id);
      return found ? retired(found.name, found.active) : "An option group";
    },
    value: (id: string) => {
      const found = valueById.get(id);
      return found ? retired(found.name, found.active) : "A value";
    },
    plainGroup: (id: string) => groupById.get(id)?.name ?? "This group",
    plainValue: (id: string) => valueById.get(id)?.name ?? "This value",
  };
}

type Names = ReturnType<typeof namesOf>;

/**
 * erp-api's refusal of a save, by field: `groups.0.value_ids` is that row's values. A 409 `option_group_retired` or
 * `option_value_retired` names its field in `path` (`groups.0.group_id`, `groups.0.value_ids.2`, `groups.0.default_value_id`):
 * the sentence is "{name} is retired." under that row. Anything else is a sentence.
 */
function feedbackOf(error: unknown, rows: readonly OptionRow[], names: Names): Feedback {
  const server: FormProblems = {};
  const rest: string[] = [];
  if (isApiProblem(error) && error.errors?.length) {
    for (const item of error.errors) {
      if (item.path === "groups" || item.path.startsWith("groups.")) server[item.path] = item.message;
      else rest.push(item.message);
    }
    return { attempted: true, server, general: rest.length > 0 ? rest.join(" ") : null };
  }
  const retired = retiredOf(error);
  const at = retired === null ? null : /^groups\.(\d+)\.(group_id|default_value_id|value_ids\.(\d+))$/.exec(retired.path);
  if (retired !== null && at !== null) {
    const row = rows[Number(at[1])];
    const id = at[2] === "group_id" ? row?.groupId : at[2] === "default_value_id" ? row?.defaultValueId : row?.valueIds[Number(at[3])];
    if (row !== undefined && id !== undefined && id !== null) {
      server[retired.path] = `${at[2] === "group_id" ? names.plainGroup(id) : names.plainValue(id)} is retired.`;
      return { attempted: true, server, general: null };
    }
  }
  return { attempted: true, server, general: errorMessage(error) };
}

/** What a row's fields say is wrong, each sentence once. */
function rowMessages(problems: FormProblems, index: number): string[] {
  const at = `groups.${index}`;
  const found = Object.entries(problems)
    .filter(([path]) => path === at || path.startsWith(`${at}.`))
    .map(([, message]) => message);
  return [...new Set(found)];
}

/**
 * Options: the option groups a product offers, and for each which values a customer can pick and which one is chosen to begin
 * with. At rest it reads, one row for a group; Edit changes them as a table with one save. Every kind of product has it.
 */
export function OptionsSection({ product, canWrite }: { product: Product; canWrite: boolean }) {
  const edit = useSectionEdit("options", TITLE);
  const groupsQuery = useOptionGroups(true);
  const groups = groupsQuery.data;
  const draft = useSectionDraft(optionRowsOf(product), edit.editing);
  const update = useSetProductOptions();
  const online = useOnline();
  const sending = useRef(false);
  const [feedback, setFeedback] = useState(NONE);
  if (!edit.editing && feedback !== NONE) setFeedback(NONE);

  const now = draft.value;
  const problems: FormProblems = { ...(feedback.attempted ? optionProblems(now) : {}), ...feedback.server };

  function change(next: (current: OptionRow[]) => OptionRow[]) {
    draft.update(next);
    setFeedback((last) => ({ ...last, server: {}, general: null }));
  }

  async function save() {
    if (sending.current || !online || groups === undefined) return;
    const failed = optionProblems(now);
    setFeedback({ attempted: true, server: {}, general: null });
    if (Object.keys(failed).length > 0) return;
    sending.current = true;
    try {
      await update.mutateAsync({ id: product.id, body: optionsBody(now) });
      edit.close();
    } catch (error) {
      setFeedback(feedbackOf(error, now, namesOf(groups)));
    } finally {
      sending.current = false;
    }
  }

  return (
    <Section
      title={TITLE}
      wide
      edit={edit}
      canEdit={canWrite && groups !== undefined}
      dirty={draft.changed}
      canSave={draft.changed}
      saving={update.isPending}
      error={feedback.general}
      onSave={save}
      form={groups === undefined ? undefined : <OptionsForm groups={groups} rows={now} problems={problems} onChange={change} />}
    >
      {groups === undefined ? (
        groupsQuery.isError ? (
          <LoadFailure error={groupsQuery.error} fallback="The options couldn’t be loaded." onRetry={() => void groupsQuery.refetch()} />
        ) : (
          <div role="status" aria-label="Loading the options" className="h-16 animate-pulse rounded-xl bg-ink/5 motion-reduce:animate-none" />
        )
      ) : (
        <OptionsAtRest product={product} names={namesOf(groups)} />
      )}
    </Section>
  );
}

/** Each offered group in order: its name, whether it is required, the values a customer can pick and the one chosen to begin with. */
function OptionsAtRest({ product, names }: { product: Product; names: Names }) {
  if (product.options.length === 0) return <p className="text-sm text-ink-2">No options.</p>;
  return (
    <ul className="flex flex-col divide-y divide-line">
      {product.options.map((option) => (
        <li key={option.group_id} className="flex min-w-0 flex-col gap-0.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:gap-4">
          <p className="text-sm font-medium text-ink [overflow-wrap:anywhere] sm:w-40 sm:shrink-0">{names.group(option.group_id)}</p>
          <p className="min-w-0 text-sm text-ink-2 [overflow-wrap:anywhere]">
            {[
              option.required ? "Required" : "Optional",
              option.value_ids.map(names.value).join(", "),
              ...(option.default_value_id === null ? [] : [`Default ${names.value(option.default_value_id)}`]),
            ].join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}

function OptionsForm({
  groups,
  rows,
  problems,
  onChange,
}: {
  groups: OptionGroup[];
  rows: OptionRow[];
  problems: FormProblems;
  onChange: (next: (current: OptionRow[]) => OptionRow[]) => void;
}) {
  const id = useId();
  const names = namesOf(groups);
  const offerable = groups.filter((group) => group.active && !rows.some((row) => row.groupId === group.id));

  const setRow = (index: number, patch: (row: OptionRow) => OptionRow) => onChange((current) => current.map((row, at) => (at === index ? patch(row) : row)));

  const [picked, setPicked] = useState("");
  // The control to focus once the new row is drawn: its first field.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (focusNext.current === null) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  function addPicked() {
    if (picked === "") return;
    focusNext.current = `${id}-${rows.length}-required`;
    onChange((current) => [...current, { groupId: picked, required: false, valueIds: [], defaultValueId: null }]);
    setPicked("");
  }

  /** Ticks or unticks a value. The values stay in the group's own order, and a default that is no longer ticked goes back to none. */
  const tick = (index: number, valueId: string, on: boolean) =>
    setRow(index, (row) => {
      const group = names.groupById.get(row.groupId);
      const ticked = new Set(on ? [...row.valueIds, valueId] : row.valueIds.filter((one) => one !== valueId));
      return {
        ...row,
        valueIds: group ? group.values.filter((value) => ticked.has(value.id)).map((value) => value.id) : [...ticked],
        defaultValueId: row.defaultValueId !== null && ticked.has(row.defaultValueId) ? row.defaultValueId : null,
      };
    });

  return (
    <>
      {rows.length === 0 && <p className="text-sm text-ink-2">No options yet. Offer a group below.</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const group = names.groupById.get(row.groupId);
          // Active values, and a retired one this row already allows (so it can be unticked).
          const shown = (group?.values ?? []).filter((value) => value.active || row.valueIds.includes(value.id));
          const messages = rowMessages(problems, index);
          const rowId = `${id}-${index}`;
          // The row's messages belong to its values (nothing ticked, a retired value), so those controls carry them.
          const problemId = messages.length > 0 ? `${rowId}-problems` : undefined;
          return (
            <li key={row.groupId} className="rounded-xl border border-line p-3">
              <fieldset className="flex min-w-0 flex-col gap-3">
                <legend className="px-1 text-sm font-semibold [overflow-wrap:anywhere]">{names.group(row.groupId)}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field id={`${rowId}-required`} label="Required">
                    {(aria) => (
                      <NativeSelect
                        {...aria}
                        className="pointer-coarse:h-11"
                        value={row.required ? "required" : "optional"}
                        onChange={(event) => setRow(index, (current) => ({ ...current, required: event.target.value === "required" }))}
                      >
                        <option value="required">Required</option>
                        <option value="optional">Optional</option>
                      </NativeSelect>
                    )}
                  </Field>
                  <Field id={`${rowId}-default`} label="Default">
                    {(aria) => (
                      <NativeSelect
                        {...aria}
                        className="pointer-coarse:h-11"
                        value={row.defaultValueId ?? ""}
                        onChange={(event) => setRow(index, (current) => ({ ...current, defaultValueId: event.target.value === "" ? null : event.target.value }))}
                      >
                        <option value="">No default</option>
                        {row.valueIds.map((valueId) => (
                          <option key={valueId} value={valueId}>
                            {names.value(valueId)}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </Field>
                </div>
                <fieldset aria-describedby={problemId} className="flex min-w-0 flex-col gap-1">
                  <legend className="mb-1 text-caption font-medium text-ink">Values</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {shown.map((value) => (
                      <label key={value.id} className="flex min-h-9 items-center gap-2 text-sm text-ink pointer-coarse:min-h-11">
                        <input
                          type="checkbox"
                          checked={row.valueIds.includes(value.id)}
                          aria-invalid={problemId !== undefined}
                          aria-describedby={problemId}
                          onChange={(event) => tick(index, value.id, event.target.checked)}
                          className="size-4 shrink-0 accent-ink"
                        />
                        <span className="[overflow-wrap:anywhere]">{names.value(value.id)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {problemId !== undefined && (
                  <div id={problemId} className="flex flex-col gap-0.5">
                    {messages.map((message) => (
                      <p key={message} className="text-caption text-late">
                        {message}
                      </p>
                    ))}
                  </div>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  className="h-9 self-start px-2 pointer-coarse:h-11"
                  aria-label={`Remove ${names.plainGroup(row.groupId)}`}
                  onClick={() => onChange((current) => current.filter((_, at) => at !== index))}
                >
                  <X aria-hidden />
                  Remove
                </Button>
              </fieldset>
            </li>
          );
        })}
      </ul>
      {problems.groups && <p className="text-caption text-late">{problems.groups}</p>}
      {/* Picking only chooses: a change of context (a new row) waits for the button, so arrowing through the list adds nothing. */}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 sm:max-w-xs">
          <Field id={`${id}-offer`} label="Offer another group">
            {(aria) => (
              <NativeSelect {...aria} className="pointer-coarse:h-11" value={picked} disabled={offerable.length === 0} onChange={(event) => setPicked(event.target.value)}>
                <option value="">{offerable.length === 0 ? "Every group is offered" : "Pick a group"}</option>
                {offerable.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" disabled={picked === ""} onClick={addPicked}>
          Add group
        </Button>
      </div>
    </>
  );
}
