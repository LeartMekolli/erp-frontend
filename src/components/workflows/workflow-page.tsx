"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Pencil } from "lucide-react";
import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { LeaveDialog } from "@/components/new-order/leave-dialog";
import { useLeaveGuard } from "@/components/new-order/use-leave-guard";
import { SettingsNotice } from "@/components/settings/settings-notice";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { isApiProblem } from "@/lib/api/problem";
import type { WorkflowDetail } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { formatDayMonth } from "@/lib/format/dates";
import { useOnline } from "@/lib/query/use-online";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  added,
  draftFrom,
  moved,
  newStepKey,
  payoutKey,
  problems,
  stepsBody,
  stepsOf,
  undoLast,
  withChange,
  without,
  changeText,
  type Change,
  type Draft,
} from "@/lib/workflows/draft";
import { useDefects, useSaveSteps, useWorkflow, useWorkflowSkills, workflowKeys } from "@/lib/workflows/queries";
import { sectionOf, type SectionKey } from "@/lib/workflows/rules";
import { pricingRefusalText, sectionTitle, usedByText } from "@/lib/workflows/words";

import { AddStepButton, type AddedStep } from "./add-step";
import { Outline } from "./outline";
import { SaveBar } from "./save-bar";
import { StepPanel } from "./step-panel";
import { WorkflowNameDialog } from "./workflow-name-dialog";

/** `/workflows/:id`: the outline beside the selected step. Without `workflow.read`, or for an id that isn't a workflow, it isn't found. */
export function WorkflowPage() {
  const { id } = useParams<{ id: string }>();
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "workflow.read")) notFound();
  return <OneWorkflow key={id} id={id} editable={can(me, "workflow.write")} canPrice={can(me, "pricing.write")} timeZone={me.workspace.timezone} />;
}

function OneWorkflow({ id, editable, canPrice, timeZone }: { id: string; editable: boolean; canPrice: boolean; timeZone: string }) {
  const query = useWorkflow(id);

  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading workflow" className="flex flex-col gap-3 pt-1">
        <div aria-hidden className="h-8 w-64 animate-pulse rounded-lg bg-card motion-reduce:animate-none" />
        <div aria-hidden className="h-64 animate-pulse rounded-[20px] bg-card motion-reduce:animate-none" />
      </div>
    );
  }
  if (query.isError) {
    // An id erp-api doesn't know is a 404, one that isn't a uuid a 400: neither is a workflow.
    if (isApiProblem(query.error) && (query.error.status === 404 || query.error.status === 400)) notFound();
    return (
      <div className="rounded-[20px] bg-card p-3">
        <LoadFailure error={query.error} fallback="This workflow couldn't be loaded." onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <LoadedWorkflow workflow={query.data} editable={editable} canPrice={canPrice} timeZone={timeZone} />;
}

/** The title row's line: the version and what uses the workflow. */
function metaText(workflow: WorkflowDetail, timeZone: string): string {
  const version = workflow.current_version;
  const saved = version ? `Version ${version.number} · saved ${formatDayMonth(version.created_at, timeZone)}` : "Not saved yet";
  const usedBy = usedByText(workflow);
  return `${saved} · ${usedBy ? `Used by ${usedBy}` : "Not used yet"}`;
}

const SAVE_FAILED = "The workflow couldn't be saved. Try again.";

/** What erp-api refused about one step on a save, kept by the step's key so a reorder afterwards doesn't move it. */
interface StepError {
  stepKey: string;
  /** The section the refused field belongs to; null when no section owns it, and the message stays on the step. */
  section: SectionKey | null;
  text: string;
}

/** The section whose form is open, and the step it is on. */
interface OpenSection {
  stepKey: string;
  section: SectionKey;
}

/** What the person was doing when the "Stop editing" question came up. */
type Pending = { kind: "step"; key: string } | { kind: "close" };

/** Someone else saved first: the version they made, when erp-api says, and how many changes weren't saved. */
interface Conflict {
  version: number | null;
  count: number;
}

const changesText = (n: number) => `${n} change${n === 1 ? "" : "s"}`;

function LoadedWorkflow({ workflow, editable, canPrice, timeZone }: { workflow: WorkflowDetail; editable: boolean; canPrice: boolean; timeZone: string }) {
  const client = useQueryClient();
  const saveSteps = useSaveSteps(workflow.id);
  // The changes made since the saved version. With none, the draft is the saved version as last read, so a
  // version saved elsewhere shows up by itself; with some, they stay on screen.
  const [stored, setStored] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  // `count` is kept while the dialog fades out, so its words don't change as it closes.
  const [theirs, setTheirs] = useState<{ open: boolean; count: number }>({ open: false, count: 0 });
  const [stepErrors, setStepErrors] = useState<StepError[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stepOpen, setStepOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [focusPanel, setFocusPanel] = useState(false);
  // One section's form is open at a time, on the selected step. While it is, the outline and the save bar wait.
  const [open, setOpenState] = useState<OpenSection | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  // The last section that was open, so the "Stop editing" dialog keeps its words while it fades out.
  const [lastSection, setLastSection] = useState<SectionKey | null>(null);
  const skills = useWorkflowSkills(true);
  const defects = useDefects();
  const stepsSection = useRef<HTMLElement>(null);
  const online = useOnline();
  // While a save is in flight the steps can't change: what's sent is what gets saved, and nothing made meanwhile is lost.
  const saving = saveSteps.isPending;
  const canEdit = editable && !saving;
  const desktop = useMediaQuery("(min-width: 1024px)");
  const phone = !useMediaQuery("(min-width: 640px)");

  // While a section is open the draft stays on the version it was opened against, even with no changes yet: a newer
  // version read meanwhile mustn't slip under what's being typed, or Save would send the new base and overwrite it.
  const draft = stored !== null && (stored.changes.length > 0 || open !== null) ? stored : draftFrom(workflow);
  const steps = stepsOf(draft);
  // The first step is open until another is picked; a step that's gone (undone, removed) leaves the first.
  const current = steps.find((step) => step.key === selectedKey) ?? steps[0] ?? null;

  // A form that's open is unsaved work too: links ask first, as they do for a draft with changes.
  const guard = useLeaveGuard(draft.changes.length > 0 || open !== null);

  /** Opens a section's form on the selected step, or closes the open one. A question about leaving it is moot either way. */
  function setOpen(section: SectionKey | null) {
    setPending(null);
    if (section !== null) {
      setLastSection(section);
      // Opening freezes the draft as it is now (see `draft` above). One already open keeps its own.
      if (open === null) setStored(draft);
    }
    setOpenState(section !== null && current ? { stepKey: current.key, section } : null);
  }

  // Removing the only step leaves no panel to take the keyboard's place, so the list of steps takes it.
  const noStep = current === null;
  useEffect(() => {
    if (focusPanel && noStep) stepsSection.current?.focus();
  }, [focusPanel, noStep]);

  /**
   * Every edit to the draft goes through here. What erp-api refused about the step the edit touched may be fixed now, so
   * it goes (for a section change, only what that section owns, and what no section owns); what it refused about other
   * steps still stands. With no `touched` change (Discard, "See their version") every refusal goes.
   */
  function edit(next: Draft | null, touched?: Change) {
    setStored(next);
    const alive = new Set(stepsOf(next ?? draftFrom(workflow)).map((step) => step.key));
    setStepErrors((now) =>
      touched === undefined
        ? []
        : now.filter(
            (one) => alive.has(one.stepKey) && (one.stepKey !== touched.key || (touched.kind === "section" && one.section !== null && one.section !== touched.section)),
          ),
    );
    setSaveError(null);
    setFocusPanel(false);
    // With nothing left to save, a "someone saved first" notice no longer describes the draft (a new one is based on their version).
    if (next === null || next.changes.length === 0) setConflict(null);
  }

  function change(next: Change) {
    if (saving) return;
    const after = withChange(draft, next);
    if (next.kind === "remove" && next.key === current?.key) {
      // The step now at the removed one's place opens, or the last one when it was last.
      const rest = stepsOf(after);
      const at = steps.findIndex((step) => step.key === next.key);
      setSelectedKey(rest[Math.min(at, rest.length - 1)]?.key ?? null);
    }
    // The step just added opens beside the outline (on a phone it waits to be picked, so the sheet doesn't cover the list).
    if (next.kind === "add") {
      setSelectedKey(next.key);
      // A sheet left "open" while there was no step to show would pop up over the outline now.
      if (steps.length === 0) setStepOpen(false);
    }
    edit(after, next);
    // The removed step's panel goes with it: the keyboard's place moves to the step that opens.
    if (next.kind === "remove") setFocusPanel(true);
  }

  // A key is never reused, even one a removed or undone step had: undoing that removal would bring it back beside the new one.
  function newKey(stepTypeKey: string) {
    const taken = new Set([...draft.base, ...steps].map((step) => step.key));
    for (const one of draft.changes) if (one.kind === "add") taken.add(one.key);
    return newStepKey(stepTypeKey, taken);
  }

  // The step arrives with what its step type's usual settings gave it, and what they couldn't give is on the step.
  function addStep({ stepType, key, copied }: AddedStep) {
    change({ kind: "add", key, stepType, doneBy: copied.doneBy, rules: copied.rules, notes: copied.notes });
  }

  // Undoing replays the draft without the one change that caused a problem, not the latest one.
  function undo(cause: number) {
    if (saving) return;
    edit(without(draft, cause), draft.changes[cause]);
  }

  const found = problems(draft);
  const stepNames = new Map([...draft.base, ...steps].map((step) => [step.key, step.name] as const));
  const defectNames = new Map(draft.base.flatMap((step) => (step.saved?.defects ?? []).map((defect) => [defect.defect_id, defect.name] as const)));
  const payout = payoutKey(draft);

  // Save is off while a rule is broken: one step names it, anything else points at the boxes above.
  const broken = [...new Set(found.map((problem) => problem.stepKey))];
  const onlyKey = broken.length === 1 ? broken[0] : null;
  const blockedBy = broken.length === 0 ? null : onlyKey ? `Fix ${stepNames.get(onlyKey) ?? onlyKey} to save` : "Fix the problems above to save";
  const count = draft.changes.length;

  async function save() {
    // Server errors name a step by its place in what was sent, so they're turned into keys now, before anything reorders.
    const keys = steps.map((step) => step.key);
    setStepErrors([]);
    setSaveError(null);
    setSaved(null);
    setConflict(null);
    setFocusPanel(false);
    try {
      const version = await saveSteps.mutateAsync(stepsBody(draft));
      client.setQueryData<WorkflowDetail>(workflowKeys.one(workflow.id), (old) =>
        old ? { ...old, current_version: version, steps_count: version.steps.length, changed_at: version.created_at } : old,
      );
      setStored(null);
      setSaved(version.number === 1 ? "Saved as version 1." : `Saved as version ${version.number}. Pieces already in production stay on version ${version.number - 1}.`);
    } catch (error) {
      if (!isApiProblem(error)) {
        setSaveError(SAVE_FAILED);
        return;
      }
      if (error.status === 409 && error.code === "version_changed") {
        // The draft stays as it is, still based on the version it started from, so another save answers the same way.
        setConflict({ version: typeof error.current_version === "number" ? error.current_version : null, count });
        return;
      }
      if (error.status === 403 && error.code === "pricing_permission_required") {
        // Nothing was saved and the draft stays, so the person can undo the pricing change and save the rest. erp-api names
        // the steps by key; the draft's names are the ones on screen.
        const named = Array.isArray(error.steps) ? error.steps.filter((one): one is string => typeof one === "string") : [];
        setSaveError(pricingRefusalText(named, [...steps, ...draft.base]));
        return;
      }
      const mapped: StepError[] = [];
      const rest: string[] = [];
      for (const refusal of error.status === 400 ? (error.errors ?? []) : []) {
        const place = /^steps\.(\d+)(?:\.|$)/.exec(refusal.path);
        const stepKey = place ? keys[Number(place[1])] : undefined;
        if (stepKey) mapped.push({ stepKey, section: sectionOf(refusal.path), text: refusal.message });
        else rest.push(refusal.message);
      }
      setStepErrors(mapped);
      // The first refused step in the outline opens, as a click on its row would, so the message under its section is in view.
      const first = keys.find((key) => mapped.some((one) => one.stepKey === key));
      if (first) openStep(first);
      if (rest.length > 0) setSaveError(rest.join(" "));
      else if (mapped.length === 0) setSaveError(error.detail ?? SAVE_FAILED);
    }
  }

  /** "See their version": the draft goes, and the workflow is read again. */
  function dropDraft() {
    setTheirs((now) => ({ ...now, open: false }));
    setConflict(null);
    edit(null);
    void client.invalidateQueries({ queryKey: workflowKeys.one(workflow.id) });
  }

  const hasPartner = steps.some((step) => step.doneBy === "partner");

  /** "Choose another partner step": the keyboard goes to the first partner step's row, to pick it and press Pay here. */
  function choosePartner() {
    const first = steps.find((step) => step.doneBy === "partner");
    if (!first) return;
    // On a phone the step's sheet is open over the list: it closes first, then the row takes the focus.
    if (!desktop) setStepOpen(false);
    setTimeout(() => stepsSection.current?.querySelector<HTMLElement>(`[data-step-key="${first.key}"]`)?.focus(), 0);
  }

  /** The selected step's panel; it starts over when another step is picked. */
  function stepPanel(hideTitle: boolean) {
    if (!current) return null;
    const own = stepErrors.filter((one) => one.stepKey === current.key);
    const bySection = new Map<SectionKey, string[]>();
    for (const one of own) if (one.section !== null) bySection.set(one.section, [...(bySection.get(one.section) ?? []), one.text]);
    return (
      <StepPanel
        key={current.key}
        step={current}
        index={steps.indexOf(current)}
        count={steps.length}
        paid={current.key === payout}
        problems={found.filter((problem) => problem.stepKey === current.key)}
        changes={draft.changes}
        editable={canEdit}
        canPrice={canPrice}
        phone={phone}
        defectNames={defectNames}
        stepNames={stepNames}
        order={steps.map((one) => ({ key: one.key, name: one.name, stepTypeId: one.stepType.id }))}
        hideTitle={hideTitle}
        focusOnMount={focusPanel}
        serverErrors={own.filter((one) => one.section === null).map((one) => one.text)}
        sectionErrors={bySection}
        open={open?.stepKey === current.key ? open.section : null}
        onOpen={setOpen}
        skills={new Map((skills.data ?? []).map((skill) => [skill.id, skill] as const))}
        defects={defects.data ?? []}
        workflowId={workflow.id}
        payoutName={steps.find((step) => step.key === payout)?.name ?? null}
        onChoosePartner={hasPartner ? choosePartner : undefined}
        onChange={change}
        onUndo={undo}
      />
    );
  }

  function openStep(key: string) {
    setFocusPanel(false);
    setSelectedKey(key);
    if (!desktop) setStepOpen(true);
  }

  // Another step, or the sheet closing, would drop what was typed in the open section: ask first.
  function select(key: string) {
    if (open !== null && key !== current?.key) setPending({ kind: "step", key });
    else openStep(key);
  }

  const stoppedName = sectionTitle(open?.section ?? lastSection ?? "checks");

  function closeSheet() {
    if (open !== null) setPending({ kind: "close" });
    else setStepOpen(false);
  }

  /** "Keep editing": whatever asked is dropped, the section stays. */
  function keepEditing() {
    setPending(null);
    guard.dialog.stay();
  }

  /** "Stop editing": the section's form goes, then what was asked for happens (a link with changes still asks about those). */
  function stopEditing() {
    const asked = pending;
    setOpen(null);
    if (asked?.kind === "step") openStep(asked.key);
    else if (asked?.kind === "close") setStepOpen(false);
    else if (count === 0) guard.dialog.leave();
  }

  return (
    <>
      <div className="flex flex-col gap-1 pt-1">
        <Link href="/workflows" className="-ml-1 inline-flex w-fit items-center gap-0.5 rounded-md text-sm text-ink-2 outline-none hover:text-ink focus-visible:ring-3 focus-visible:ring-ring/50">
          <ChevronLeft aria-hidden className="size-4" />
          Workflows
        </Link>
        <div className="flex items-start gap-3">
          <h1 className="min-w-0 flex-1 text-title font-semibold [overflow-wrap:anywhere]">{workflow.name}</h1>
          {editable && (
            <Button variant="secondary" className="min-h-11 shrink-0 md:min-h-0" onClick={() => setRenaming(true)}>
              <Pencil aria-hidden />
              {/* The space sits outside the hidden span: a name is worked out from each element trimmed. */}
              Rename <span className="sr-only">workflow</span>
            </Button>
          )}
        </div>
        <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{metaText(workflow, timeZone)}</p>
      </div>

      {saved && (
        <SettingsNotice key={saved} tone="info" onDismiss={() => setSaved(null)}>
          {saved}
        </SettingsNotice>
      )}
      {conflict && count > 0 && (
        <SettingsNotice
          tone="warn"
          onDismiss={() => setConflict(null)}
          action={
            <div className="flex items-center gap-2">
              <Button variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => setTheirs({ open: true, count: conflict.count })}>
                See their version
              </Button>
              <Button variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => setConflict(null)}>
                Keep editing
              </Button>
            </div>
          }
        >
          {`${conflict.version === null ? "Someone saved a newer version" : `Someone saved version ${conflict.version}`} while you were editing. Your ${changesText(conflict.count)} ${conflict.count === 1 ? "isn't" : "aren't"} saved.`}
        </SettingsNotice>
      )}

      <div className="flex min-h-0 flex-col gap-3 lg:grid lg:grid-cols-[440px_1fr] lg:items-start">
        <section ref={stepsSection} tabIndex={-1} aria-label="Steps" className="flex min-h-0 flex-col rounded-[20px] bg-card p-2 outline-none md:p-3 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto">
          <Outline
            steps={steps}
            selected={current?.key ?? null}
            onSelect={select}
            problems={found}
            changes={draft.changes}
            moved={moved(draft)}
            added={added(draft)}
            payoutKey={payout}
            editable={canEdit}
            onMove={(key, to) => change({ kind: "move", key, to })}
            onUndo={undo}
            onChoosePartner={hasPartner ? choosePartner : undefined}
            addSlot={canEdit ? <AddStepButton onAdd={addStep} before={steps.map((step) => ({ key: step.key, stepTypeId: step.stepType.id }))} keyFor={newKey} disabled={open !== null} /> : undefined}
            flagged={new Set(stepErrors.map((one) => one.stepKey))}
            waiting={open !== null}
            waitNote={open ? `Finish editing ${sectionTitle(open.section)} first.` : null}
          />
        </section>
        {desktop && (
          <section aria-label="Step" className="min-h-48 rounded-[20px] bg-card p-5 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto">
            {current ? stepPanel(false) : <p className="text-sm text-ink-2">Pick a step on the left to see what it carries.</p>}
          </section>
        )}
      </div>

      {saveError && (
        <p role="alert" className="rounded-xl bg-late/10 px-3.5 py-2.5 text-sm text-late-ink [overflow-wrap:anywhere]">
          {saveError}
        </p>
      )}
      {editable && count > 0 && (
        <SaveBar
          count={count}
          version={draft.basedOn}
          blockedBy={blockedBy}
          empty={steps.length === 0}
          saving={saving}
          offline={!online}
          editing={open ? sectionTitle(open.section) : null}
          changes={draft.changes.map((one) => changeText(one, [...steps, ...draft.base]))}
          onUndo={() => edit(undoLast(draft), draft.changes.at(-1))}
          onDiscard={() => {
            setConflict(null);
            edit(null);
          }}
          onSave={() => void save()}
        />
      )}

      {!desktop && current && (
        <SidePanel
          open={stepOpen}
          width="narrow"
          label={current.name}
          onClose={closeSheet}
          // As on desktop, Esc is the open section's Cancel and the sheet stays; with none open it closes the sheet.
          onEscapeKeyDown={(event) => {
            if (open === null) return;
            event.preventDefault();
            setOpen(null);
          }}
        >
          <SidePanelHead>
            <h2 className="min-w-0 flex-1 text-[17px] font-semibold [overflow-wrap:anywhere]">{current.name}</h2>
          </SidePanelHead>
          {/* The head carries the step's name, so the panel leaves its own out. */}
          <SidePanelBody className="pt-4">{stepPanel(true)}</SidePanelBody>
        </SidePanel>
      )}

      <LeaveDialog
        open={open !== null && (pending !== null || guard.dialog.open)}
        leave={stopEditing}
        stay={keepEditing}
        title={`Stop editing ${stoppedName}?`}
        text={`What you typed in ${stoppedName} will be lost. Your other changes stay.`}
        stayLabel="Keep editing"
        leaveLabel="Stop editing"
      />
      <LeaveDialog
        open={guard.dialog.open && open === null}
        leave={guard.dialog.leave}
        stay={guard.dialog.stay}
        title="Leave without saving?"
        text={`Your ${changesText(count)} to ${workflow.name} will be lost.`}
      />
      <LeaveDialog
        open={theirs.open}
        leave={dropDraft}
        stay={() => setTheirs((now) => ({ ...now, open: false }))}
        title="Leave without saving?"
        text={`Your ${changesText(theirs.count)} to ${workflow.name} will be lost.`}
      />
      <WorkflowNameDialog mode="rename" id={workflow.id} initial={workflow.name} open={renaming} onClose={() => setRenaming(false)} onSaved={() => {}} />
    </>
  );
}
