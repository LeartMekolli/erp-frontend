"use client";

import { Archive, MoreHorizontal, Pencil, Plus, TriangleAlert, Undo2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { cn } from "cn";

import { LoadFailure } from "@/components/data/load-failure";
import { submitErrorText } from "@/components/production/submit-error";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Skill } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { useOnline } from "@/lib/query/use-online";
import { useSkills, useUpdateSkill } from "@/lib/settings/queries";
import { TITLE_ACTIONS } from "@/lib/settings/tabs";
import { useMediaQuery } from "@/lib/use-media-query";

import type { TabProps } from "../page-api";
import { SkillFlag } from "../users/users-table";

import { ArchiveSkillDialog } from "./archive-skill-dialog";
import { RenameSkillDialog } from "./skill-name-dialog";

const NOBODY_HOLDS_IT = "Nobody holds it, so only the owner can work this step.";

function Head({ className, children }: { className?: string; children: ReactNode }) {
  return <th className={cn("px-3 pt-3 pb-2 text-left text-caption font-medium whitespace-nowrap text-ink-2", className)}>{children}</th>;
}

function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return <td className={cn("border-t border-line px-2.5 py-2.5 align-middle md:px-3", className)}>{children}</td>;
}

/** Whether a step needs a skill nobody holds, so only the owner can work it. Archived skills no longer count. */
const ownerOnly = (skill: Skill) => !skill.archived && skill.holders_count === 0 && skill.required_by.length > 0;

/**
 * What an archived skill's holder count means. erp-api keeps the counts when a skill is archived: they are who would hold it
 * again on restore, though nobody may use it now. So an archived row says "2 get it back on restore", not "2 people".
 */
export function restoreHoldersText(count: number): string {
  if (count === 0) return "Nobody holds it";
  return count === 1 ? "1 gets it back on restore" : `${count} get it back on restore`;
}

/**
 * The skill's last-day counts, from erp-api: expired in late ink with an alert, running out in warning ink with a clock.
 * An archived skill shows none: nobody may use it, so what runs out or has run out doesn't matter until it's restored.
 */
function Flags({ skill }: { skill: Skill }) {
  if (skill.archived) return null;
  if (skill.expired_count === 0 && skill.expiring_soon_count === 0) return <span className="text-ink-2">None</span>;
  return (
    <span className="flex flex-col gap-0.5 text-caption">
      {skill.expired_count > 0 && <SkillFlag text={`${skill.expired_count} expired`} tone="late" />}
      {skill.expiring_soon_count > 0 && <SkillFlag text={`${skill.expiring_soon_count} runs out soon`} tone="warn" />}
    </span>
  );
}

/** "Nobody holds it, so only the owner can work this step." in warning ink with an alert. */
function NobodyNote({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-start gap-1.5 text-caption text-warn", className)}>
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {NOBODY_HOLDS_IT}
    </span>
  );
}

/** Each step that requires the skill, "Casting · Cast metal parts" (`step.name · workflow.name`), or "No step yet". */
function RequiredBy({ skill, className }: { skill: Skill; className?: string }) {
  if (skill.required_by.length === 0) return <span className={cn("text-ink-2", className)}>{skill.archived ? "No step" : "No step yet"}</span>;
  return (
    <span className={cn("flex flex-col", className)}>
      {skill.required_by.map((entry) => (
        <span key={entry.step.id} className="[overflow-wrap:anywhere]">{`${entry.step.name} · ${entry.workflow.name}`}</span>
      ))}
    </span>
  );
}

/** The phone's line under the name: who holds it, then what's running out (or that only the owner can work its step). */
function PhoneLine({ skill }: { skill: Skill }) {
  if (skill.archived) return <span className="block text-caption text-ink-2">{restoreHoldersText(skill.holders_count)}</span>;
  const people = skill.holders_count === 0 ? "Nobody" : skill.holders_count === 1 ? "1 person" : `${skill.holders_count} people`;
  return (
    <span className="block text-caption text-ink-2">
      <span>{people}</span>
      {ownerOnly(skill) && (
        <>
          {" · "}
          <span className="inline-flex items-center gap-1 text-warn">
            <TriangleAlert aria-hidden className="size-3.5" />
            {`only the owner can work ${skill.required_by[0]?.step.name ?? "its step"}`}
          </span>
        </>
      )}
      {skill.expired_count > 0 && (
        <>
          {" · "}
          <SkillFlag text={`${skill.expired_count} expired`} tone="late" />
        </>
      )}
      {skill.expiring_soon_count > 0 && (
        <>
          {" · "}
          <SkillFlag text={`${skill.expiring_soon_count} runs out soon`} tone="warn" />
        </>
      )}
    </span>
  );
}

/** "Show archived": a switch, with a word as well as its position. */
function ShowArchived({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="inline-flex h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet md:h-9 pointer-coarse:h-11"
    >
      <span aria-hidden className={cn("relative h-[22px] w-9 shrink-0 rounded-full transition-colors", on ? "bg-ink" : "bg-ink-2")}>
        <span className={cn("absolute top-[3px] size-4 rounded-full bg-white transition-[left]", on ? "left-[17px]" : "left-[3px]")} />
      </span>
      Show archived
    </button>
  );
}

/**
 * Settings' Skills tab (Skills mock shots 1, 2, 5 and 6): the workspace's skills by name, from `GET /skills`, with
 * erp-api's counts: how many people hold each, how many run out within 30 days or have expired, and the steps that
 * require it. Counts are never worked out here. With `settings.write` there's Show archived, which adds archived
 * skills (marked Archived), and a ⋯ menu on each row: Rename and Archive, or Restore on an archived one. Archive
 * asks first. Who holds a skill is changed on a person's panel on Users.
 *
 * From 1280px every column; at 768 the steps move under the name; on a phone a line under the name says how many
 * people hold it and what's running out. Show archived is state: the address stays `/settings`.
 */
export function SkillsTab({ page }: TabProps) {
  const me = useMe().data;
  const online = useOnline();
  const wide = useMediaQuery("(min-width: 768px)");
  const full = useMediaQuery("(min-width: 1280px)");
  const mayWrite = can(me, "settings.write");
  const mayStart = me ? TITLE_ACTIONS.skills.allowed(me) : false;
  const [showArchived, setShowArchived] = useState(false);
  const list = useSkills(showArchived && mayWrite);
  const update = useUpdateSkill();
  const [renaming, setRenaming] = useState<Skill | null>(null);
  const [archiving, setArchiving] = useState<Skill | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const listBox = useRef<HTMLDivElement>(null);
  // The row whose menu opened a dialog, for focus once it closes.
  const lastAsked = useRef<string | undefined>(undefined);

  // Back to that row's ⋯, or, once the row is gone (archived, with archived ones hidden), to the list.
  function refocus() {
    const buttons = [...(listBox.current?.querySelectorAll<HTMLElement>("[data-skill-menu]") ?? [])];
    const control = buttons.find((button) => button.dataset.skillMenu === lastAsked.current);
    (control ?? listBox.current)?.focus();
  }

  async function restore(skill: Skill) {
    setRestoreError(null);
    try {
      await update.mutateAsync({ id: skill.id, archived: false });
    } catch (error) {
      setRestoreError(submitErrorText(error));
    }
  }

  const skills = list.data;
  const content = list.isPending ? (
    <div role="status" aria-label="Loading skills" className="flex flex-col gap-2 pt-3">
      {[0, 1, 2, 3].map((n) => (
        <div key={n} aria-hidden className="h-12 animate-pulse rounded-xl bg-ground motion-reduce:animate-none" />
      ))}
    </div>
  ) : !skills ? (
    <div className="px-1 pt-3">
      <LoadFailure error={list.error} fallback="Skills couldn't be loaded." onRetry={() => void list.refetch()} />
    </div>
  ) : skills.length === 0 ? (
    <div ref={listBox} tabIndex={-1} className="flex flex-col items-center gap-3 px-6 py-14 text-center outline-none">
      <p className="text-[15px] font-semibold text-ink">No skills yet.</p>
      <p className="max-w-[46ch] text-sm/normal text-ink-2">Skills let you say who may work a step, like Casting or Final QC.</p>
      {mayStart && (
        <Button variant="secondary" onClick={page.openTitleDialog}>
          <Plus aria-hidden />
          Add skill
        </Button>
      )}
    </div>
  ) : (
    <div ref={listBox} tabIndex={-1} className="outline-none">
      <table aria-busy={list.isPlaceholderData || undefined} className={cn("w-full border-collapse text-sm transition-opacity", list.isPlaceholderData && "opacity-60")}>
        <thead className="max-md:sr-only">
          <tr>
            <Head className="md:w-[20%]">Skill</Head>
            {wide && <Head className="text-right">People</Head>}
            {wide && <Head>Running out</Head>}
            {full && <Head>Required by</Head>}
            {mayWrite && (
              <Head className="w-px">
                <span className="sr-only">Actions</span>
              </Head>
            )}
          </tr>
        </thead>
        <tbody>
          {skills.map((skill) => (
            <tr key={skill.id} className={cn(skill.archived && "text-ink-2")}>
              {/* `w-full max-w-0` on a phone gives the name only the width left over, so a long one wraps instead of widening the table. */}
              <Cell className="w-full max-w-0 md:w-auto md:max-w-none">
                <div className="flex min-w-0 flex-col pointer-coarse:min-h-11 pointer-coarse:justify-center">
                  <span className={cn("[overflow-wrap:anywhere]", !skill.archived && "font-semibold text-ink")}>
                    {skill.name}
                    {skill.archived && (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-lg border border-line px-1.5 py-px align-middle text-caption font-medium whitespace-nowrap text-ink-2">
                        <Archive aria-hidden className="size-3" />
                        Archived
                      </span>
                    )}
                  </span>
                  {!wide && <PhoneLine skill={skill} />}
                  {wide && !full && (
                    <>
                      <RequiredBy skill={skill} className="text-caption text-ink-2" />
                      {ownerOnly(skill) && <NobodyNote className="mt-0.5" />}
                    </>
                  )}
                </div>
              </Cell>
              {wide && (
                <>
                  {skill.archived ? (
                    <Cell className="text-right">{restoreHoldersText(skill.holders_count)}</Cell>
                  ) : (
                    <Cell className="text-right tabular-nums">{skill.holders_count === 0 ? <span className="text-ink-2">None</span> : skill.holders_count}</Cell>
                  )}
                  <Cell>
                    <Flags skill={skill} />
                  </Cell>
                </>
              )}
              {full && (
                <Cell>
                  <RequiredBy skill={skill} />
                  {ownerOnly(skill) && <NobodyNote className="mt-1" />}
                </Cell>
              )}
              {mayWrite && (
                <Cell className="max-md:align-top">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`More for ${skill.name}`} data-skill-menu={skill.id}>
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
                      {skill.archived && (
                        <DropdownMenuItem disabled={!online || update.isPending} onSelect={() => void restore(skill)} className="min-h-11">
                          <Undo2 aria-hidden />
                          Restore
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem
                        onSelect={() => {
                          lastAsked.current = skill.id;
                          setRestoreError(null);
                          setRenaming(skill);
                        }}
                        className="min-h-11"
                      >
                        <Pencil aria-hidden />
                        Rename
                      </DropdownMenuItem>
                      {!skill.archived && (
                        <DropdownMenuItem
                          onSelect={() => {
                            lastAsked.current = skill.id;
                            setRestoreError(null);
                            setArchiving(skill);
                          }}
                          className="min-h-11"
                        >
                          <Archive aria-hidden />
                          Archive
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </Cell>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="py-4 text-center text-caption text-ink-2">Which step requires a skill is set in the workflow, under Production.</p>
    </div>
  );

  return (
    <>
      {mayWrite && (
        <div className="flex items-center border-b border-line px-1 pb-1">
          <ShowArchived
            on={showArchived}
            onChange={(on) => {
              setRestoreError(null);
              setShowArchived(on);
            }}
          />
        </div>
      )}
      {restoreError && (
        <p role="alert" className="px-1 pt-3 text-sm text-late-ink">
          {restoreError}
        </p>
      )}
      {content}
      <RenameSkillDialog skill={renaming} onClose={() => setRenaming(null)} returnFocus={refocus} />
      <ArchiveSkillDialog skill={archiving} onClose={() => setArchiving(null)} returnFocus={refocus} />
    </>
  );
}
