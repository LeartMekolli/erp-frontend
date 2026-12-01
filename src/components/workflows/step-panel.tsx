"use client";

import { cn } from "cn";
import { ArrowDown, ArrowUp, MoreHorizontal, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { WorkflowStep } from "@/lib/api/schema-types";
import type { Change, DoneBy, DraftStep, Problem } from "@/lib/workflows/draft";
import { checkText, customerText, defectText, evidenceText, minutesText, samplingText, undoText } from "@/lib/workflows/words";

import { RenameStepDialog } from "./rename-step-dialog";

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
  /** A phone: Rename, Move up, Move down and Remove go into a ⋯ menu. */
  phone: boolean;
  /** Defect names by id (a saved step carries its own, which stand in when an id is missing). */
  defectNames?: Map<string, string>;
  /** Step names by key, for where a defect or a rework target sends a piece. */
  stepNames: Map<string, string>;
  /** Leave out the name, when the panel's own head already carries it. */
  hideTitle?: boolean;
  /** What erp-api refused about this step on the last save, in its words. */
  serverErrors?: string[];
  /** Take the keyboard's focus when the panel appears (after a removal, so focus isn't lost with the old panel). */
  focusOnMount?: boolean;
  onChange: (change: Change) => void;
  /** Replay the draft without the change at this index in `changes`. */
  onUndo: (cause: number) => void;
}

const SMALL = "h-9 px-3 pointer-coarse:h-11";

/** The selected step: its name and buttons, the facts, any broken rule, and what it carries in plain words. */
export function StepPanel({ step, index, count, paid, problems, changes, editable, phone, defectNames, stepNames, hideTitle, serverErrors, focusOnMount, onChange, onUndo }: StepPanelProps) {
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
  const saved = step.saved;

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
                  <Button variant="secondary" size="icon-sm" aria-label="More">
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
                <Button variant="secondary" className={SMALL} onClick={() => setRenaming(true)}>
                  <Pencil aria-hidden />
                  Rename
                </Button>
                <Button ref={upButton} variant="secondary" className={SMALL} disabled={first} onClick={moveUp}>
                  <ArrowUp aria-hidden />
                  Move up
                </Button>
                <Button ref={downButton} variant="secondary" className={SMALL} disabled={last} onClick={moveDown}>
                  <ArrowDown aria-hidden />
                  Move down
                </Button>
                <Button variant="secondary" className={cn(SMALL, "text-late-ink")} onClick={remove}>
                  <Trash2 aria-hidden />
                  Remove
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      <dl className="flex flex-col divide-y divide-line text-sm">
        <Fact label="Who does it">
          {editable ? <WhoSwitch value={step.doneBy} onPick={(doneBy) => onChange({ kind: "who", key: step.key, doneBy })} /> : step.doneBy === "partner" ? "Partner" : "In-house"}
        </Fact>
        <Fact label="Runs">{step.stepType.priced ? "Only when the piece’s price includes it" : "Always: nobody prices it"}</Fact>
        <Fact label="Place">{`Step ${index + 1} of ${count}`}</Fact>
        {paid && <Fact label="Partner paid">When a piece passes this step</Fact>}
      </dl>

      {problems.length > 0 && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink">
          {problems.map((problem, at) => (
            <div key={`${problem.kind}-${at}`} className="flex flex-col items-start gap-2">
              <p className="flex items-start gap-2 [overflow-wrap:anywhere]">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {problem.text}
              </p>
              {editable && (
                <Button variant="secondary" className={SMALL} onClick={() => onUndo(problem.cause)}>
                  {undoText(changes[problem.cause]?.kind ?? "move")}
                </Button>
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

      {saved ? <Rules step={step} saved={saved} defectNames={defectNames} stepNames={stepNames} /> : <Note>A new step starts with no checks, defects or photo rules, so pieces pass straight through it. Setting those comes later.</Note>}

      <RenameStepDialog open={renaming} name={step.name} onClose={() => setRenaming(false)} onRename={(name) => onChange({ kind: "rename", key: step.key, name })} />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5 first:pt-0">
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function WhoSwitch({ value, onPick }: { value: DoneBy; onPick: (doneBy: DoneBy) => void }) {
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
            onClick={() => !pressed && onPick(option.value)}
            className={cn(
              "min-h-9 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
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

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-panel-soft px-3.5 py-3 text-caption text-ink-2">{children}</p>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Lines({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col divide-y divide-line text-sm">{children}</ul>;
}

function Line({ label, text }: { label: string; text: string }) {
  return (
    <li className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <span className="font-medium text-ink [overflow-wrap:anywhere]">{label}</span>
      <span className="text-ink-2 sm:text-right [overflow-wrap:anywhere]">{text}</span>
    </li>
  );
}

const NONE = <p className="text-sm text-ink-2">None</p>;

/** What a saved step carries, read only: these go into the next version unchanged. */
function Rules({ step, saved, defectNames, stepNames }: { step: DraftStep; saved: WorkflowStep; defectNames?: Map<string, string>; stepNames: Map<string, string> }) {
  const sampling = samplingText(saved.sampling);
  return (
    <div className="flex flex-col gap-5">
      <Section title="Checks">
        {saved.checklist.length === 0 ? (
          NONE
        ) : (
          <Lines>
            {saved.checklist.map((item) => (
              <Line key={item.key} label={item.label} text={checkText(item)} />
            ))}
          </Lines>
        )}
      </Section>
      <Section title="When a piece fails">
        {saved.defects.length === 0 ? (
          NONE
        ) : (
          <Lines>
            {saved.defects.map((defect) => (
              <Line key={defect.defect_id} label={defectNames?.get(defect.defect_id) ?? defect.name} text={defectText(defect, step.key, stepNames)} />
            ))}
          </Lines>
        )}
        {saved.rework_targets.length > 0 && (
          <Lines>
            <Line label="May go back to" text={saved.rework_targets.map((target) => stepNames.get(target) ?? target).join(", ")} />
          </Lines>
        )}
      </Section>
      <Section title="Photos, comments and sampling">
        <Lines>
          <Line label="On a pass" text={evidenceText(saved.pass)} />
          <Line label="On a fail" text={evidenceText(saved.fail)} />
          {sampling && <Line label="Inspected" text={sampling} />}
        </Lines>
      </Section>
      <Section title="Customer and timing">
        <Lines>
          <Line label="Customer" text={customerText(saved.customer)} />
          <Line label="Expected time" text={minutesText(saved.expected_minutes)} />
        </Lines>
      </Section>
      <Note>These rules go into the next version unchanged. Changing them comes later.</Note>
    </div>
  );
}
