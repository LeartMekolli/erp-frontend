"use client";

import { useId, useState } from "react";
import { useController, useForm, useWatch, type Control } from "react-hook-form";

import { cn } from "cn";

import { FormMessage } from "@/components/auth/form-message";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { applyFieldErrors, isApiProblem } from "@/lib/api/problem";
import type { Skill, StaffUser, UserSkill } from "@/lib/api/schema-types";
import { useFormat } from "@/lib/format/use-format";
import { daysBetween, workspaceToday } from "@/lib/orders/labels";
import { useOnline } from "@/lib/query/use-online";
import { firstName } from "@/lib/settings/labels";
import { useSetUserSkills, useSkills, useUserSkills } from "@/lib/settings/queries";
import { minLastDay, skillsBody, skillTicks, type SkillTick } from "@/lib/settings/skills-form";

import { SidePanelBody, SidePanelFoot, SidePanelHead } from "../side-panel";
import { useReportUnsaved } from "../unsaved-dialog";

import { refusalText } from "./refusal";

/** A new last day before the workspace's today (erp-api's 400 `expires_in_past`, `skills.controller.ts:113-121`). */
const PICK_LATER = "Pick today or a later day.";
const SOON_DAYS = 30;

interface Values {
  ticks: SkillTick[];
}

interface EditorProps {
  user: StaffUser;
  onBack: () => void;
  /** After a save: the person with the skills erp-api now holds for them. */
  onSaved: (user: StaffUser) => void;
}

/**
 * Change skills, inside the person's panel (Users mock shot 4): every skill that isn't archived, plus an archived
 * one the person still holds. A ticked skill has a Last day, empty for none. A new day can't be before today; a day
 * the person already holds is sent back as it was, even one already past. Never offered on your own panel.
 */
export function ChangeSkills({ user, onBack, onSaved }: EditorProps) {
  const all = useSkills(false);
  const held = useUserSkills(user.id);

  return (
    <>
      <SidePanelHead onBack={onBack} backLabel={`Back to ${user.name}`}>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.4px] text-ink [overflow-wrap:anywhere] md:text-xl">{`${user.name}'s skills`}</h2>
          <p className="mt-1 text-caption text-ink-2 md:text-sm">Only people with a step&apos;s skill can work that step.</p>
        </div>
      </SidePanelHead>
      {all.isPending || held.isPending ? (
        <SidePanelBody className="pt-4">
          <div role="status" aria-label="Loading the skills" className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
            ))}
          </div>
        </SidePanelBody>
      ) : !all.data || !held.data ? (
        <SidePanelBody className="pt-4">
          <LoadFailure
            error={all.error ?? held.error}
            fallback="The skills couldn't be loaded."
            onRetry={() => {
              if (all.isError) void all.refetch();
              if (held.isError) void held.refetch();
            }}
          />
        </SidePanelBody>
      ) : (
        <SkillsForm key={user.id} user={user} all={all.data} held={held.data} onBack={onBack} onSaved={onSaved} />
      )}
    </>
  );
}

/** The words under a Last day: none, how soon it runs out, or that it has. */
function lastDayHint(day: string | null, today: string): { text: string; tone: "plain" | "warn" | "late" } {
  if (day === null) return { text: "No end date.", tone: "plain" };
  const left = daysBetween(today, day);
  if (left < 0) return { text: "Expired.", tone: "late" };
  if (left === 0) return { text: "Runs out today.", tone: "warn" };
  if (left <= SOON_DAYS) return { text: `Runs out in ${left} day${left === 1 ? "" : "s"}.`, tone: "warn" };
  return { text: "", tone: "plain" };
}

const isChanged = (tick: SkillTick) => tick.ticked !== (tick.heldBefore !== undefined) || (tick.ticked && tick.expiresOn !== tick.heldBefore);

function SkillsForm({ user, all, held, onBack, onSaved }: EditorProps & { all: Skill[]; held: UserSkill[] }) {
  const format = useFormat();
  const today = workspaceToday(format.timeZone);
  const online = useOnline();
  const save = useSetUserSkills();
  const [refused, setRefused] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [defaults] = useState<Values>(() => ({ ticks: skillTicks(all, held) }));
  const { control, getValues, setError, clearErrors } = useForm<Values>({ defaultValues: defaults });
  const ticks = useWatch({ control, name: "ticks" });
  const first = firstName(user.name);
  const report = useReportUnsaved();

  const names = new Map<string, string>([...held.map((entry): [string, string] => [entry.skill.id, entry.skill.name]), ...all.map((skill): [string, string] => [skill.id, skill.name])]);
  const archived = new Set([...held.filter((entry) => entry.archived).map((entry) => entry.skill.id), ...all.filter((skill) => skill.archived).map((skill) => skill.id)]);
  const count = ticks.filter((tick) => tick.ticked).length;
  const blocked = !ticks.some(isChanged) || !online || save.isPending;

  const lastDay = (index: number) => `ticks.${index}.expiresOn` as const;

  const onSubmit = async (values: Values) => {
    setRefused(null);
    setMessage(null);
    // erp-api refuses a new day before today; one already held and left alone has no minimum.
    const early = values.ticks.flatMap((tick, index) => {
      const min = minLastDay(tick, today);
      return tick.ticked && tick.expiresOn !== null && min !== undefined && tick.expiresOn < min ? [index] : [];
    });
    if (early.length > 0) {
      for (const index of early) setError(lastDay(index), { type: "min", message: PICK_LATER });
      return;
    }

    let saved: UserSkill[];
    try {
      saved = await save.mutateAsync({ id: user.id, skills: skillsBody(values.ticks).skills });
    } catch (error) {
      if (isApiProblem(error) && error.errors?.length) {
        // erp-api's `skills.{n}.expires_on` is the n-th ticked skill. A day in the past (`expires_in_past`,
        // which can happen when erp-api's today has run ahead of AMI's) is named the same way, one entry per day.
        const ticked = values.ticks.flatMap((tick, index) => (tick.ticked ? [index] : []));
        const pastDay = error.code === "expires_in_past";
        const onForm = {
          ...error,
          errors: error.errors.map((entry) => {
            const at = /^skills\.(\d+)\.expires_on$/.exec(entry.path);
            const index = at ? ticked[Number(at[1])] : undefined;
            return index === undefined ? entry : { path: lastDay(index), message: pastDay ? PICK_LATER : entry.message };
          }),
        };
        setMessage(applyFieldErrors<Values>(onForm, setError, ticked.map(lastDay)));
        return;
      }
      setRefused(error);
      return;
    }
    report(null);
    onSaved({
      ...user,
      skills: saved.map((entry) => ({ id: entry.skill.id, name: entry.skill.name, expires_on: entry.expires_on, expired: entry.expired, archived: entry.archived })),
    });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (blocked) return;
        // No rules on the fields: the only errors are the last submit's, which this one decides again.
        clearErrors();
        void onSubmit(getValues());
      }}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <SidePanelBody>
        <ul className="flex flex-col">
          {ticks.map((tick, index) => (
            <SkillRow
              key={tick.skillId}
              control={control}
              index={index}
              tick={tick}
              name={names.get(tick.skillId) ?? ""}
              archived={archived.has(tick.skillId)}
              today={today}
              disabled={save.isPending}
              onEdit={() => {
                setMessage(null);
                clearErrors(lastDay(index));
                report(getValues("ticks").some(isChanged) ? `You changed ${first}'s skills. They'll be lost.` : null);
              }}
            />
          ))}
        </ul>
      </SidePanelBody>
      {(refused !== null || message) && (
        <div className="shrink-0 px-5 pb-3">
          <FormMessage tone="error">{message ?? refusalText(refused, { own: false, first, catalogue: undefined })}</FormMessage>
        </div>
      )}
      <SidePanelFoot>
        <span className="w-full text-caption text-ink-2 md:mr-auto md:w-auto">{online ? `${count} skill${count === 1 ? "" : "s"}` : "You're offline."}</span>
        <Button type="button" variant="ghost" onClick={onBack} className="max-md:hidden">
          Cancel
        </Button>
        <Button type="submit" disabled={blocked} aria-busy={save.isPending || undefined} className="max-md:w-full">
          {save.isPending ? "Saving…" : "Save skills"}
        </Button>
      </SidePanelFoot>
    </form>
  );
}

/** One skill: its tick and, once ticked, its Last day with how soon that is. */
function SkillRow({
  control,
  index,
  tick,
  name,
  archived,
  today,
  disabled,
  onEdit,
}: {
  control: Control<Values>;
  index: number;
  tick: SkillTick;
  name: string;
  archived: boolean;
  today: string;
  disabled: boolean;
  /** A tick or a day changed (called once the form holds it): the last submit's error on this skill no longer stands. */
  onEdit: () => void;
}) {
  const id = useId();
  const ticked = useController({ control, name: `ticks.${index}.ticked` as const });
  const day = useController({ control, name: `ticks.${index}.expiresOn` as const });
  const error = day.fieldState.error?.message;
  const hint = lastDayHint(tick.expiresOn, today);
  const hintId = hint.text ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  return (
    <li className="flex items-start gap-3 border-b border-line py-3 last:border-b-0">
      <Checkbox
        id={`${id}-tick`}
        checked={ticked.field.value}
        disabled={disabled}
        onCheckedChange={(checked) => {
          ticked.field.onChange(checked === true);
          onEdit();
        }}
        onBlur={ticked.field.onBlur}
        // 44px on a touch screen, inside the row's 12px padding.
        className="mt-0.5 pointer-coarse:after:-inset-x-3.5 pointer-coarse:after:-inset-y-3.5"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <label id={`${id}-name`} htmlFor={`${id}-tick`} className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
            {name}
          </label>
          {archived && <span className="text-caption text-ink-2">Archived</span>}
        </div>
        {tick.ticked && (
          <div className="mt-2 flex flex-col gap-1.5">
            <label id={`${id}-day-label`} htmlFor={`${id}-day`} className="text-caption font-medium text-ink-2">
              Last day
            </label>
            <Input
              id={`${id}-day`}
              // No `day.field.ref`: the React Compiler reads the controller as a ref and won't let the render touch it
              // (react-hooks/refs), as in customer-fields.tsx.
              type="date"
              value={day.field.value ?? ""}
              min={minLastDay(tick, today)}
              disabled={disabled || archived}
              onChange={(event) => {
                day.field.onChange(event.target.value === "" ? null : event.target.value);
                onEdit();
              }}
              onBlur={day.field.onBlur}
              aria-labelledby={`${id}-name ${id}-day-label`}
              aria-invalid={error ? true : undefined}
              aria-describedby={[errorId, hintId].filter(Boolean).join(" ") || undefined}
              className="md:w-48"
            />
            {error && (
              <p id={errorId} className="text-caption text-late-ink">
                {error}
              </p>
            )}
            {hint.text && (
              <p id={hintId} className={cn("text-caption", hint.tone === "warn" ? "text-warn" : hint.tone === "late" ? "text-late-ink" : "text-ink-2")}>
                {hint.text}
              </p>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
