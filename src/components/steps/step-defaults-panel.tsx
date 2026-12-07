"use client";

import { Info, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { LoadFailure } from "@/components/data/load-failure";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { StepTypeDetail } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { createStepBody, stepDefaultsBody, stepDefaultsOf, type StepDefaults } from "@/lib/workflows/defaults";
import type { DoneBy } from "@/lib/workflows/draft";
import { useCreateStepType, useSaveStepType, useStepType } from "@/lib/workflows/queries";
import { sectionOf, type SectionKey } from "@/lib/workflows/rules";

import { PriceSection } from "../pricing/price-section";
import { Segmented } from "../workflows/sections/form-parts";

import { DiscardDialog } from "./discard-dialog";
import { StepSections } from "./step-sections";

/** erp-api's step name: 1 to 200 characters; a description is 1 to 2000 or none. */
const NAME_LIMIT = 200;
const DESCRIPTION_LIMIT = 2000;

const WHO: { value: DoneBy; label: string }[] = [
  { value: "partner", label: "A partner" },
  { value: "workspace", label: "In-house" },
];

export interface StepDefaultsPanelProps {
  /** The step to show, `"new"` for the empty one, or `null` for no panel. */
  stepTypeId: string | "new" | null;
  /** Without it there is no Edit, Upload, Create or Save. */
  canWrite: boolean;
  /** `pricing.write`: the Price section can start pricing and edit prices. */
  canPrice: boolean;
  /** `pricing.read`: an existing step shows its Price section. */
  seesPrices: boolean;
  onClose: () => void;
  /** Switch to another step: after a Create (to the one just made) or "Open {name}", the latter after the discard prompt. */
  onOpen: (id: string) => void;
  /**
   * Lets the list behind the panel switch it through the discard prompt: the panel hands over a function that opens another
   * step (or `"new"`), asking first when it holds changes, and hands over `null` when it goes away.
   */
  onRegisterOpen?: (request: ((id: string) => void) | null) => void;
}

/**
 * The panel from the right for New step and for any step: its name, description, who usually does it and the sections of
 * its usual settings, with one Create or Save at the end. Nothing is sent before that. The state lives only here and in
 * the sections' forms; the address never changes.
 */
export function StepDefaultsPanel({ stepTypeId, ...rest }: StepDefaultsPanelProps) {
  if (stepTypeId === null) return null;
  // Another step starts the panel afresh: its own state, nothing left over from the last one.
  return <OpenPanel key={stepTypeId} stepTypeId={stepTypeId} {...rest} />;
}

function OpenPanel({ stepTypeId, canWrite, canPrice, seesPrices, onClose, onOpen, onRegisterOpen }: StepDefaultsPanelProps & { stepTypeId: string }) {
  const isNew = stepTypeId === "new";
  const detail = useStepType(isNew ? null : stepTypeId);
  const shared = { canWrite, canPrice, seesPrices, onClose, onOpen, onRegisterOpen };
  if (isNew) return <Editor detail={null} {...shared} />;
  if (detail.data) return <Editor detail={detail.data} {...shared} />;
  const gone = isApiProblem(detail.error) && detail.error.status === 404;
  return (
    <SidePanel open width="wide" label="Step" onClose={onClose}>
      <SidePanelHead>
        <h2 className="min-w-0 flex-1 text-[17px] font-semibold">Step</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-4">
        {detail.isError ? (
          gone ? (
            <Alert>{REMOVED}</Alert>
          ) : (
            <LoadFailure error={detail.error} fallback="The step couldn’t be loaded." onRetry={() => void detail.refetch()} />
          )
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Loading the step…
          </p>
        )}
      </SidePanelBody>
    </SidePanel>
  );
}

const REMOVED = "Something here was removed; reload the list";

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

/** What erp-api refused on the last Create or Save, placed where it belongs. */
interface Refusal {
  name: string | null;
  /** Another step already has the name: it can be opened instead. */
  taken: { id: string; name: string } | null;
  description: string | null;
  sections: Map<SectionKey, string[]>;
  /** Refused fields no section owns, and failures with no field, in erp-api's words. */
  other: string[];
  /** A 404: an unknown defect, skill or step since removed elsewhere. */
  removed: boolean;
}

const noRefusal = (): Refusal => ({ name: null, taken: null, description: null, sections: new Map(), other: [], removed: false });

function takenOf(value: unknown): { id: string; name: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, name } = value as Record<string, unknown>;
  return typeof id === "string" && typeof name === "string" ? { id, name } : null;
}

/** erp-api's refusal of a Create or Save: a path names a field or a section (the workflow save's mapping, without the step's place). */
function refusalOf(error: unknown): Refusal {
  const refusal = noRefusal();
  if (!isApiProblem(error)) {
    refusal.other.push(errorMessage(error));
  } else if (error.status === 404) {
    refusal.removed = true;
  } else if (error.status === 409 && error.code === "name_taken") {
    refusal.taken = takenOf(error.step_type);
    if (refusal.taken === null) refusal.name = "A step with this name already exists.";
  } else if (error.status === 400 && error.errors?.length) {
    for (const item of error.errors) {
      const section = sectionOf(`steps.0.${item.path}`);
      if (item.path === "name") refusal.name = item.message;
      else if (item.path === "description") refusal.description = item.message;
      else if (section !== null) refusal.sections.set(section, [...(refusal.sections.get(section) ?? []), item.message]);
      else refusal.other.push(item.message);
    }
  } else {
    refusal.other.push(errorMessage(error));
  }
  return refusal;
}

type Pending = { kind: "close" } | { kind: "open"; id: string };

function Editor({
  detail,
  canWrite,
  canPrice,
  seesPrices,
  onClose,
  onOpen,
  onRegisterOpen,
}: { detail: StepTypeDetail | null } & Omit<StepDefaultsPanelProps, "stepTypeId">) {
  const uid = useId();
  const online = useOnline();
  const create = useCreateStepType();
  const save = useSaveStepType();
  const sending = useRef(false);
  const skillBeforePartner = useRef<string | null>(null);
  const [state, setState] = useState<StepDefaults>(() => stepDefaultsOf(detail));
  // The body of what is saved: "changed" compares the body built from the state with this one.
  const [base, setBase] = useState(() => JSON.stringify(stepDefaultsBody(stepDefaultsOf(detail))));
  const [savedName, setSavedName] = useState<string | null>(detail?.name ?? null);
  const [open, setOpen] = useState<SectionKey | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(noRefusal);
  const [justSaved, setJustSaved] = useState(false);
  // The Price section's editor holds changes that aren't saved. Its own Save is separate from the footer's.
  const [priceDirty, setPriceDirty] = useState(false);

  const changed = JSON.stringify(stepDefaultsBody(state)) !== base;
  // A section still open counts as a change: what is typed in its form isn't kept yet. So does the price editor, and one
  // prompt covers both.
  const dirty = changed || open !== null || priceDirty;
  const busy = create.isPending || save.isPending;
  const title = detail === null ? "New step" : (savedName ?? detail.name);

  const change = (next: Partial<StepDefaults>) => setState((now) => ({ ...now, ...next }));
  const changeRules = (patch: Partial<StepDefaults["rules"]>) => setState((now) => ({ ...now, rules: { ...now.rules, ...patch } }));

  function pickWho(doneBy: DoneBy) {
    // A partner step has no skill, and erp-api refuses one. The skill is kept aside, so going back to In-house restores it.
    let skill = state.rules.required_skill_id;
    if (doneBy === "partner") {
      if (skill !== null) skillBeforePartner.current = skill;
      skill = null;
    } else if (state.doneBy === "partner") {
      skill = skillBeforePartner.current;
      skillBeforePartner.current = null;
    }
    setState((now) => ({ ...now, doneBy, rules: { ...now.rules, required_skill_id: skill } }));
    if (doneBy === "partner" && open === "skill") setOpen(null);
  }

  function requestClose() {
    if (dirty) setPending({ kind: "close" });
    else onClose();
  }

  function requestOpen(id: string) {
    if (dirty) setPending({ kind: "open", id });
    else onOpen(id);
  }

  // The list behind the panel stays clickable: its rows and New go through the same prompt as "Open {name}".
  useEffect(() => {
    onRegisterOpen?.(requestOpen);
    return () => onRegisterOpen?.(null);
  });

  async function submit() {
    if (sending.current || !online || !canWrite) return;
    if (state.name.trim() === "") {
      setRefusal({ ...noRefusal(), name: "Enter a name." });
      return;
    }
    sending.current = true;
    setRefusal(noRefusal());
    setJustSaved(false);
    try {
      if (detail === null) {
        const result = await create.mutateAsync(createStepBody(state));
        if (result.existed) setRefusal({ ...noRefusal(), taken: { id: result.stepType.id, name: result.stepType.name } });
        else onOpen(result.stepType.id);
      } else {
        const saved = await save.mutateAsync({ id: detail.id, body: stepDefaultsBody(state) });
        const next = stepDefaultsOf(saved);
        setState(next);
        skillBeforePartner.current = null;
        setBase(JSON.stringify(stepDefaultsBody(next)));
        setSavedName(saved.name);
        setJustSaved(true);
      }
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      sending.current = false;
    }
  }

  const taken = refusal.taken;
  const nameError = taken !== null ? `There’s already a step called ${taken.name}.` : refusal.name;
  const nameId = `${uid}-name`;
  const descriptionId = `${uid}-description`;

  return (
    <>
      <SidePanel
        open
        width="wide"
        label={title}
        onClose={requestClose}
        // As in a workflow's step panel, Esc is an open section's Cancel and the panel stays.
        onEscapeKeyDown={(event) => {
          if (open === null) return;
          event.preventDefault();
          setOpen(null);
        }}
        footer={
          canWrite ? (
            <>
              {!online && (
                <span role="status" className="text-caption text-ink-2 sm:mr-auto">
                  {OFFLINE}
                </span>
              )}
              {online && open !== null && <span className="text-caption text-ink-2 sm:mr-auto">Finish or cancel the open section first.</span>}
              {online && open === null && justSaved && !changed && (
                <span role="status" className="text-caption text-ink-2 sm:mr-auto">
                  Saved.
                </span>
              )}
              <Button type="button" variant="ghost" className="ml-auto pointer-coarse:h-11" onClick={requestClose}>
                Cancel
              </Button>
              <Button
                type="button"
                className="pointer-coarse:h-11"
                disabled={!online || busy || open !== null || (detail !== null && !changed)}
                aria-busy={busy || undefined}
                onClick={() => void submit()}
              >
                {detail === null ? (busy ? "Creating…" : "Create step") : busy ? "Saving…" : "Save"}
              </Button>
            </>
          ) : undefined
        }
      >
        <SidePanelHead>
          <h2 className="min-w-0 flex-1 text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</h2>
        </SidePanelHead>
        <SidePanelBody className="flex flex-col gap-5 pt-4">
          {refusal.removed && <Alert>{REMOVED}</Alert>}
          {refusal.other.length > 0 && (
            <div role="alert" className="flex flex-col gap-1.5 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink">
              {refusal.other.map((text, at) => (
                <p key={`${at}-${text}`} className="flex items-start gap-2 [overflow-wrap:anywhere]">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {text}
                </p>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>Name</Label>
            <Input
              id={nameId}
              value={state.name}
              readOnly={!canWrite}
              maxLength={NAME_LIMIT}
              autoComplete="off"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${nameId}-error` : undefined}
              onChange={(event) => {
                change({ name: event.target.value });
                if (nameError) setRefusal((now) => ({ ...now, name: null, taken: null }));
              }}
            />
            {nameError && (
              <div id={`${nameId}-error`} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-late-ink">
                <span className="flex items-start gap-1.5 [overflow-wrap:anywhere]">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {nameError}
                </span>
                {taken !== null && (
                  <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => requestOpen(taken.id)}>
                    {`Open ${taken.name}`}
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={descriptionId}>Description</Label>
            <Textarea
              id={descriptionId}
              value={state.description}
              readOnly={!canWrite}
              maxLength={DESCRIPTION_LIMIT}
              rows={3}
              aria-invalid={refusal.description ? true : undefined}
              aria-describedby={refusal.description ? `${descriptionId}-error` : undefined}
              onChange={(event) => change({ description: event.target.value })}
            />
            {refusal.description && (
              <p id={`${descriptionId}-error`} className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {refusal.description}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
            <span className="text-ink-2">Who usually does it</span>
            {canWrite ? (
              <Segmented label="Who usually does it" value={state.doneBy} options={WHO} onPick={pickWho} />
            ) : (
              <span className="font-medium text-ink">{state.doneBy === "partner" ? "A partner" : "In-house"}</span>
            )}
          </div>

          <StepSections
            state={state}
            onRules={changeRules}
            onDefects={(defects) => change({ defects })}
            open={open}
            onOpen={setOpen}
            canWrite={canWrite}
            errors={refusal.sections}
            saved={detail}
            stepTypeId={detail?.id ?? null}
          />

          {detail !== null && seesPrices && (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Price</h3>
              {canPrice && <p className="text-caption text-ink-2">Prices save on their own.</p>}
              <PriceSection stepTypeId={detail.id} stepName={title} canWrite={canPrice} onDirtyChange={setPriceDirty} />
            </div>
          )}

          <p className="flex items-start gap-2 text-sm text-ink-2">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            Workflows that use this step keep their own settings.
          </p>
        </SidePanelBody>
      </SidePanel>

      <DiscardDialog
        open={pending !== null}
        name={detail === null ? null : title}
        kind="step"
        onKeep={() => setPending(null)}
        onDiscard={() => {
          const asked = pending;
          setPending(null);
          if (asked?.kind === "open") onOpen(asked.id);
          else onClose();
        }}
      />
    </>
  );
}
