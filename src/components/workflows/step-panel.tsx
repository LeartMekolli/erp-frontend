"use client";

import { cn } from "cn";
import { ArrowDown, ArrowUp, Coins, MoreHorizontal, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { DefectListItem, WorkflowSkill } from "@/lib/api/schema-types";
import type { Change, DoneBy, DraftStep, Problem } from "@/lib/workflows/draft";
import type { SectionKey, SectionValue, StepRules } from "@/lib/workflows/rules";
import { checkText, customerText, defectText, evidenceText, minutesText, samplingText, sectionTitle, skillText, undoText } from "@/lib/workflows/words";

import { RenameStepDialog } from "./rename-step-dialog";
import { RunsField } from "./runs-field";
import { ChecksForm } from "./sections/checks-form";
import { CustomerForm, isUnsaved, SopLink } from "./sections/customer-form";
import { EvidenceForm } from "./sections/evidence-form";
import { FailingForm } from "./sections/failing-form";
import type { SectionFrame } from "./sections/section";
import { SkillForm } from "./sections/skill-form";

export interface StepPanelProps {
  step: DraftStep;
  /** The step's place among the steps now, from 0. */
  index: number;
  count: number;
  /** Whether partners are paid when a piece passes this step. */
  paid: boolean;
  /** The problems on this step. */
  problems: Problem[];
  /** The draft's changes, so each problem's undo can be worded after the change that caused it. */
  changes: Change[];
  /** Whether the person may change the workflow: buttons and the switch show only then. */
  editable: boolean;
  /** Whether the person may edit pricing: a priced step's Runs rule changes what customers are charged, so it takes this too. */
  canPrice: boolean;
  /** A phone: Rename, Move up, Move down and Remove go into a ⋯ menu. */
  phone: boolean;
  /** Defect names by id (a saved step carries its own, which stand in when an id is missing). */
  defectNames?: Map<string, string>;
  /** Step names by key, for where a defect or a rework target sends a piece. */
  stepNames: Map<string, string>;
  /** The steps now, in order: When a piece fails offers this step and the ones before it. */
  order?: { key: string; name: string; stepTypeId: string }[];
  /** Leave out the name, when the panel's own head already carries it. */
  hideTitle?: boolean;
  /** What erp-api refused about this step on the last save that no section owns, in its words. */
  serverErrors?: string[];
  /** What erp-api refused about this step, by the section it belongs to. */
  sectionErrors: Map<SectionKey, string[]>;
  /** Take the keyboard's focus when the panel appears (after a removal, so focus isn't lost with the old panel). */
  focusOnMount?: boolean;
  /** The section whose form is open on this step, if any. While one is, the rest of the panel waits. */
  open: SectionKey | null;
  onOpen: (section: SectionKey | null) => void;
  /** Skills by id, archived ones too. */
  skills: Map<string, WorkflowSkill>;
  /** Every defect, turned-off ones too. */
  defects: DefectListItem[];
  workflowId: string;
  /** The name of the step partners are paid at while it is still a partner step; null when there is none. */
  payoutName?: string | null;
  /** Take the keyboard to the first partner step's row in the outline; missing when there is no partner step. */
  onChoosePartner?: () => void;
  onChange: (change: Change) => void;
  /** Replay the draft without the change at this index in `changes`. */
  onUndo: (cause: number) => void;
}

const SMALL = "h-9 px-3 pointer-coarse:h-11";

/** The selected step: its name and buttons, the facts, any broken rule, and its five sections, one of which can be open to edit. */
export function StepPanel({
  step,
  index,
  count,
  paid,
  problems,
  changes,
  editable,
  canPrice,
  phone,
  defectNames,
  stepNames,
  order = [],
  hideTitle,
  serverErrors,
  sectionErrors,
  focusOnMount,
  open,
  onOpen,
  skills,
  defects,
  workflowId,
  payoutName = null,
  onChoosePartner,
  onChange,
  onUndo,
}: StepPanelProps) {
  const [renaming, setRenaming] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const upButton = useRef<HTMLButtonElement>(null);
  const downButton = useRef<HTMLButtonElement>(null);
  const first = index === 0;
  const last = index === count - 1;
  // A move that reaches an end disables the button that was just pressed, which would drop the keyboard's place:
  // focus goes to the other move button first. With only two steps that button is still disabled when this runs,
  // so the panel itself takes the focus instead.
  const moveUp = () => {
    if (index - 1 === 0) (count === 2 ? root : downButton).current?.focus();
    onChange({ kind: "move", key: step.key, to: index - 1 });
  };
  const moveDown = () => {
    if (index + 1 === count - 1) (count === 2 ? root : upButton).current?.focus();
    onChange({ kind: "move", key: step.key, to: index + 1 });
  };
  const remove = () => onChange({ kind: "remove", key: step.key });
  // While a section is open, nothing else on the step changes.
  const waiting = open !== null;

  /** "Fix in {section}" opens the form of the section a broken rule belongs to; the payout problems have none. */
  function fixButton(section: SectionKey | null) {
    if (section === null) return null;
    return (
      <Button variant="secondary" className={SMALL} disabled={waiting} onClick={() => onOpen(section)}>
        {`Fix in ${sectionTitle(section)}`}
      </Button>
    );
  }

  /** One section's frame around its words, and its form. */
  function frame(section: SectionKey, read: ReactNode) {
    // A partner step's people are the partner's, so its Who may do it has no Edit, unless a rule about it is broken and needs fixing.
    const skillEditable = step.doneBy === "workspace" || problems.some((problem) => problem.section === "skill");
    const around: SectionFrame = {
      editing: open === section,
      canEdit: editable && (section !== "skill" || skillEditable),
      quiet: waiting && open !== section,
      errors: sectionErrors.get(section) ?? [],
      onEdit: () => onOpen(section),
      read,
    };
    const close = () => onOpen(null);
    // Done hands the section's part of the rules to the draft, which replaces that part and leaves the rest.
    const done = (value: SectionValue<SectionKey>) => {
      onChange({ kind: "section", key: step.key, section, value });
      onOpen(null);
    };
    if (section === "checks") {
      const saved = step.saved?.checklist ?? [];
      const savedKeys = new Set(saved.flatMap((item) => [item.key, ...(item.kind === "choice" ? item.options.map((option) => `${item.key}.${option.key}`) : [])]));
      return <ChecksForm frame={around} value={{ checklist: step.rules.checklist }} savedKeys={savedKeys} onDone={done} onCancel={close} />;
    }
    if (section === "failing") {
      const at = order.findIndex((one) => one.key === step.key);
      const here = at < 0 ? [{ key: step.key, name: step.name, stepTypeId: step.stepType.id }] : order.slice(0, at + 1);
      return (
        <FailingForm
          frame={around}
          value={{ defects: step.rules.defects, rework_targets: step.rules.rework_targets }}
          stepKey={step.key}
          steps={here}
          later={at < 0 ? [] : order.slice(at + 1)}
          defects={defects}
          onDone={(value, notes) => {
            // What adding a defect changed from its usual settings stays on the step, as Add step's notes do.
            onChange({ kind: "section", key: step.key, section, value, ...(notes.length > 0 ? { notes } : {}) });
            onOpen(null);
          }}
          onCancel={close}
        />
      );
    }
    if (section === "evidence") {
      return <EvidenceForm frame={around} value={{ pass: step.rules.pass, fail: step.rules.fail, sampling: step.rules.sampling }} onDone={done} onCancel={close} />;
    }
    if (section === "skill") {
      return (
        <SkillForm
          frame={around}
          value={{ required_skill_id: step.rules.required_skill_id }}
          skills={[...skills.values()]}
          partner={step.doneBy === "partner"}
          onDone={done}
          onCancel={close}
        />
      );
    }
    return (
      <CustomerForm
        frame={around}
        value={{ customer: step.rules.customer, expected_minutes: step.rules.expected_minutes, sop: step.rules.sop }}
        stepName={step.name}
        sop={{
          target: { area: "sop", workflowId },
          unsavedText: "Saved with the next version",
          // A step that isn't in a saved version has no how-to to open yet, so its name is plain.
          link: (name) =>
            step.saved === null ? (
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{name}</span>
            ) : (
              <SopLink workflowId={workflowId} stepKey={step.key} name={name} />
            ),
        }}
        onDone={done}
        onCancel={close}
      />
    );
  }

  // After a removal the page opens the next step in a new panel, and the keyboard's place moves to it.
  useEffect(() => {
    if (focusOnMount) root.current?.focus();
  }, [focusOnMount]);

  return (
    <div ref={root} tabIndex={-1} className="flex flex-col gap-5 outline-none">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        {hideTitle ? null : <h2 className="min-w-0 flex-1 basis-48 text-[17px] font-semibold [overflow-wrap:anywhere]">{step.name}</h2>}
        {editable && (
          <div className={cn("flex items-center gap-1.5", hideTitle && "ml-auto")}>
            {phone ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" size="icon-sm" aria-label="More" disabled={waiting}>
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem className="min-h-11" onSelect={() => setRenaming(true)}>
                    <Pencil aria-hidden />
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" disabled={first} onSelect={moveUp}>
                    <ArrowUp aria-hidden />
                    Move up
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" disabled={last} onSelect={moveDown}>
                    <ArrowDown aria-hidden />
                    Move down
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" variant="destructive" onSelect={remove}>
                    <Trash2 aria-hidden />
                    Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                <Button variant="secondary" className={SMALL} disabled={waiting} onClick={() => setRenaming(true)}>
                  <Pencil aria-hidden />
                  Rename
                </Button>
                <Button ref={upButton} variant="secondary" className={SMALL} disabled={waiting || first} onClick={moveUp}>
                  <ArrowUp aria-hidden />
                  Move up
                </Button>
                <Button ref={downButton} variant="secondary" className={SMALL} disabled={waiting || last} onClick={moveDown}>
                  <ArrowDown aria-hidden />
                  Move down
                </Button>
                <Button variant="secondary" className={cn(SMALL, "text-late-ink")} disabled={waiting} onClick={remove}>
                  <Trash2 aria-hidden />
                  Remove
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {step.stepType.description !== null && step.stepType.description !== "" && (
        <div className="flex flex-col gap-0.5 text-sm">
          <p className="text-caption text-ink-2">{"From the step's usual settings"}</p>
          <p className="text-ink [overflow-wrap:anywhere]">{step.stepType.description}</p>
        </div>
      )}

      <dl className="flex flex-col divide-y divide-line text-sm">
        <Fact label="Who does it">
          {editable ? <WhoSwitch value={step.doneBy} disabled={waiting} onPick={(doneBy) => onChange({ kind: "who", key: step.key, doneBy })} /> : step.doneBy === "partner" ? "Partner" : "In-house"}
        </Fact>
        <Fact label="Runs" wide={editable}>
          <RunsField
            rule={step.runs}
            editable={editable}
            // A priced step's rule decides what customers are charged, so it also takes permission to edit pricing.
            lockedForPricing={step.stepType.priced && !canPrice}
            disabled={waiting}
            onChange={(runs) => onChange({ kind: "runs", key: step.key, runs })}
          />
        </Fact>
        <Fact label="Place">{`Step ${index + 1} of ${count}`}</Fact>
        {paid && <Fact label="Partner paid">When a piece passes this step</Fact>}
        {!paid && step.doneBy === "partner" && (
          <Fact label="Partner paid">
            <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
              <span className="font-normal text-ink-2">{payoutName === null ? "Nowhere yet" : `When ${payoutName} passes`}</span>
              {editable && (
                <Button variant="secondary" className={SMALL} disabled={waiting} onClick={() => onChange({ kind: "payout", key: step.key })}>
                  <Coins aria-hidden />
                  Pay here
                </Button>
              )}
            </span>
          </Fact>
        )}
      </dl>

      {step.notes.length > 0 && (
        <div role="status" aria-label="What couldn't be added" className="flex flex-col gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink">
          {step.notes.map((text) => (
            <p key={text} className="flex items-start gap-2 [overflow-wrap:anywhere]">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {text}
            </p>
          ))}
        </div>
      )}

      {problems.length > 0 && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink">
          {problems.map((problem, at) => (
            <div key={`${problem.kind}-${at}`} className="flex flex-col items-start gap-2">
              <p className="flex items-start gap-2 [overflow-wrap:anywhere]">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {problem.text}
              </p>
              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  {fixButton(problem.section)}
                  {problem.section === null && onChoosePartner && (
                    <Button variant="secondary" className={SMALL} disabled={waiting} onClick={onChoosePartner}>
                      Choose another partner step
                    </Button>
                  )}
                  <Button variant="secondary" className={SMALL} disabled={waiting} onClick={() => onUndo(problem.cause)}>
                    {undoText(changes[problem.cause]?.kind ?? "move")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {serverErrors && serverErrors.length > 0 && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink">
          {serverErrors.map((text, at) => (
            <p key={`${at}-${text}`} className="flex items-start gap-2 [overflow-wrap:anywhere]">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {text}
            </p>
          ))}
        </div>
      )}

      <Rules step={step} skills={skills} defects={defects} defectNames={defectNames} stepNames={stepNames} workflowId={workflowId} frame={frame} />

      <RenameStepDialog open={renaming} name={step.name} onClose={() => setRenaming(false)} onRename={(name) => onChange({ kind: "rename", key: step.key, name })} />
    </div>
  );
}

/** A label and its value on one line; `wide` gives the value a line of its own, from the left, for one that carries controls. */
function Fact({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5 first:pt-0">
      <dt className="text-ink-2">{label}</dt>
      <dd className={cn("min-w-0 font-medium text-ink [overflow-wrap:anywhere]", wide ? "basis-full text-left" : "text-right")}>{children}</dd>
    </div>
  );
}

function WhoSwitch({ value, disabled, onPick }: { value: DoneBy; disabled: boolean; onPick: (doneBy: DoneBy) => void }) {
  const options: { value: DoneBy; label: string }[] = [
    { value: "partner", label: "A partner" },
    { value: "workspace", label: "In-house" },
  ];
  return (
    <div role="group" aria-label="Who does it" className="inline-flex rounded-lg bg-panel-soft p-0.5">
      {options.map((option) => {
        const pressed = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={pressed}
            disabled={disabled}
            onClick={() => !pressed && onPick(option.value)}
            className={cn(
              "min-h-9 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 pointer-coarse:min-h-11",
              pressed ? "bg-ink text-white" : "text-ink-2 hover:text-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Lines({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col divide-y divide-line text-sm">{children}</ul>;
}

export function Line({ label, text }: { label: string; text: ReactNode }) {
  return (
    <li className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <span className="font-medium text-ink [overflow-wrap:anywhere]">{label}</span>
      <span className="text-ink-2 sm:text-right [overflow-wrap:anywhere]">{text}</span>
    </li>
  );
}

const NONE = <p className="text-sm text-ink-2">None</p>;

interface RulesProps {
  step: DraftStep;
  skills: Map<string, WorkflowSkill>;
  defects: DefectListItem[];
  defectNames?: Map<string, string>;
  stepNames: Map<string, string>;
  workflowId: string;
  /** Puts a section's frame (title, Edit, form) around its words. */
  frame: (section: SectionKey, read: ReactNode) => ReactNode;
}

/** What the draft's step carries, in words, section by section. */
function Rules({ step, skills, defects, defectNames, stepNames, workflowId, frame }: RulesProps) {
  const rules: StepRules = step.rules;
  const sampling = samplingText(rules.sampling);
  const skill = rules.required_skill_id === null ? undefined : skills.get(rules.required_skill_id);
  // A skill that was archived since the step took it is a warning to read, not just a fact.
  const skillOff = step.doneBy === "workspace" && rules.required_skill_id !== null && (skill === undefined ? skills.size > 0 : skill.archived);
  const sop = rules.sop;
  return (
    <div className="flex flex-col gap-5">
      {frame(
        "checks",
        rules.checklist.length === 0 ? (
          NONE
        ) : (
          <Lines>
            {rules.checklist.map((item) => (
              <Line key={item.key} label={item.label} text={checkText(item)} />
            ))}
          </Lines>
        ),
      )}
      {frame(
        "failing",
        <>
          {rules.defects.length === 0 ? (
            NONE
          ) : (
            <Lines>
              {rules.defects.map((defect) => (
                <Line
                  key={defect.defect_id}
                  label={defects.find((one) => one.id === defect.defect_id)?.name ?? defectNames?.get(defect.defect_id) ?? defect.name}
                  text={defectText(defect, step.key, stepNames)}
                />
              ))}
            </Lines>
          )}
          {rules.rework_targets.length > 0 && (
            <Lines>
              <Line label="May go back to" text={rules.rework_targets.map((target) => stepNames.get(target) ?? target).join(", ")} />
            </Lines>
          )}
        </>,
      )}
      {frame(
        "evidence",
        <Lines>
          <Line label="To pass" text={evidenceText(rules.pass)} />
          <Line label="To fail" text={evidenceText(rules.fail)} />
          {sampling && <Line label="Checked" text={sampling} />}
        </Lines>,
      )}
      {frame(
        "skill",
        step.doneBy === "partner" ? (
          <p className="text-sm text-ink-2">A partner’s own team does this step.</p>
        ) : skillOff ? (
          <p className="flex items-start gap-2 rounded-xl bg-collect/15 px-3 py-2 text-sm text-warn [overflow-wrap:anywhere]">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {skillText(rules.required_skill_id, skills)}
          </p>
        ) : (
          <p className="text-sm text-ink-2">{skillText(rules.required_skill_id, skills)}</p>
        ),
      )}
      {frame(
        "customer",
        <Lines>
          <Line label="Customers see" text={customerText(rules.customer)} />
          <Line label="Takes about" text={minutesText(rules.expected_minutes)} />
          <Line
            label="How-to (SOP)"
            text={
              sop === null ? (
                "None"
              ) : isUnsaved(sop) || step.saved === null ? (
                <>
                  {sop.name}
                  {isUnsaved(sop) && <span className="block">Saved with the next version</span>}
                </>
              ) : (
                <SopLink workflowId={workflowId} stepKey={step.key} name={sop.name} />
              )
            }
          />
        </Lines>,
      )}
    </div>
  );
}
