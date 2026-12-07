"use client";

import { Info, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { LoadFailure } from "@/components/data/load-failure";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { DefectDetail } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { defectBody, defectDefaultsOf, type DefectDefaults } from "@/lib/workflows/defaults";
import { useCreateDefect, useDefect, useSaveDefect, useStepTypeList } from "@/lib/workflows/queries";

import { DiscardDialog } from "../steps/discard-dialog";
import { Segmented } from "../workflows/sections/form-parts";

/** erp-api's defect name: 1 to 200 characters; a description is 1 to 2000 or none. */
const NAME_LIMIT = 200;
const DESCRIPTION_LIMIT = 2000;

type Outcome = DefectDefaults["outcome"];

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "rework", label: "Rework" },
  { value: "scrap", label: "Scrap" },
  { value: "continue", label: "Continue" },
];

const REMOVED = "Something here was removed; reload the list";

export interface DefectPanelProps {
  /** The defect to show, `"new"` for the empty one, or `null` for no panel. */
  defectId: string | "new" | null;
  /** Without it there is no Create or Save. */
  canWrite: boolean;
  onClose: () => void;
  /** Switch to another defect: after a Create (to the one just made) or "Open {name}", the latter after the discard prompt. */
  onOpen: (id: string) => void;
  /**
   * Lets the list behind the panel switch it through the discard prompt: the panel hands over a function that opens another
   * defect (or `"new"`), asking first when it holds changes, and hands over `null` when it goes away.
   */
  onRegisterOpen?: (request: ((id: string) => void) | null) => void;
}

/**
 * The panel from the right for New defect and for any defect: its name, description and what usually happens, with
 * "Goes back to" for a rework, and one Create or Save. Nothing is sent before that. The state lives only here; the address
 * never changes.
 */
export function DefectPanel({ defectId, ...rest }: DefectPanelProps) {
  if (defectId === null) return null;
  // Another defect starts the panel afresh: its own state, nothing left over from the last one.
  return <OpenPanel key={defectId} defectId={defectId} {...rest} />;
}

function OpenPanel({ defectId, canWrite, onClose, onOpen, onRegisterOpen }: DefectPanelProps & { defectId: string }) {
  const isNew = defectId === "new";
  const detail = useDefect(isNew ? null : defectId);
  if (isNew) return <Editor detail={null} canWrite={canWrite} onClose={onClose} onOpen={onOpen} onRegisterOpen={onRegisterOpen} />;
  if (detail.data) return <Editor detail={detail.data} canWrite={canWrite} onClose={onClose} onOpen={onOpen} onRegisterOpen={onRegisterOpen} />;
  const gone = isApiProblem(detail.error) && detail.error.status === 404;
  return (
    <SidePanel open width="wide" label="Defect" onClose={onClose}>
      <SidePanelHead>
        <h2 className="min-w-0 flex-1 text-[17px] font-semibold">Defect</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-4">
        {detail.isError ? (
          gone ? (
            <Alert>{REMOVED}</Alert>
          ) : (
            <LoadFailure error={detail.error} fallback="The defect couldn’t be loaded." onRetry={() => void detail.refetch()} />
          )
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Loading the defect…
          </p>
        )}
      </SidePanelBody>
    </SidePanel>
  );
}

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
  /** Another defect already has the name: it can be opened instead. */
  taken: { id: string; name: string } | null;
  description: string | null;
  reworkTo: string | null;
  /** Refused fields with no place of their own, and failures with no field, in erp-api's words. */
  other: string[];
  /** A 404: an unknown defect or step since removed elsewhere. */
  removed: boolean;
}

const noRefusal = (): Refusal => ({ name: null, taken: null, description: null, reworkTo: null, other: [], removed: false });

function takenOf(value: unknown): { id: string; name: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, name } = value as Record<string, unknown>;
  return typeof id === "string" && typeof name === "string" ? { id, name } : null;
}

/** erp-api's refusal of a Create or Save: a path names a field. */
function refusalOf(error: unknown): Refusal {
  const refusal = noRefusal();
  if (!isApiProblem(error)) {
    refusal.other.push(errorMessage(error));
  } else if (error.status === 404) {
    refusal.removed = true;
  } else if (error.status === 409 && error.code === "name_taken") {
    refusal.taken = takenOf(error.defect);
    if (refusal.taken === null) refusal.name = "A defect with this name already exists.";
  } else if (error.status === 400 && error.errors?.length) {
    for (const item of error.errors) {
      if (item.path === "name") refusal.name = item.message;
      else if (item.path === "description") refusal.description = item.message;
      else if (item.path === "rework_to_step_type_id") refusal.reworkTo = item.message;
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
  onClose,
  onOpen,
  onRegisterOpen,
}: { detail: DefectDetail | null; canWrite: boolean } & Pick<DefectPanelProps, "onClose" | "onOpen" | "onRegisterOpen">) {
  const uid = useId();
  const online = useOnline();
  const create = useCreateDefect();
  const save = useSaveDefect();
  const stepTypes = useStepTypeList();
  const sending = useRef(false);
  const [state, setState] = useState<DefectDefaults>(() => defectDefaultsOf(detail));
  // The body of what is saved: "changed" compares the body built from the state with this one.
  const [base, setBase] = useState(() => JSON.stringify(defectBody(defectDefaultsOf(detail))));
  const [savedName, setSavedName] = useState<string | null>(detail?.name ?? null);
  // The step the saved defect goes back to, so a turned-off one can be named before the list has loaded.
  const [savedTarget, setSavedTarget] = useState(detail?.rework_to_step_type ?? null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(noRefusal);
  const [justSaved, setJustSaved] = useState(false);

  const changed = JSON.stringify(defectBody(state)) !== base;
  const busy = create.isPending || save.isPending;
  const title = detail === null ? "New defect" : (savedName ?? detail.name);

  const change = (next: Partial<DefectDefaults>) => setState((now) => ({ ...now, ...next }));

  function requestClose() {
    if (changed) setPending({ kind: "close" });
    else onClose();
  }

  function requestOpen(id: string) {
    if (changed) setPending({ kind: "open", id });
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
        const result = await create.mutateAsync(defectBody(state));
        if (result.existed) setRefusal({ ...noRefusal(), taken: { id: result.defect.id, name: result.defect.name } });
        else onOpen(result.defect.id);
      } else {
        const saved = await save.mutateAsync({ id: detail.id, body: defectBody(state) });
        const next = defectDefaultsOf(saved);
        setState(next);
        setBase(JSON.stringify(defectBody(next)));
        setSavedName(saved.name);
        setSavedTarget(saved.rework_to_step_type);
        setJustSaved(true);
      }
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      sending.current = false;
    }
  }

  const taken = refusal.taken;
  const nameError = taken !== null ? `There’s already a defect called ${taken.name}.` : refusal.name;
  const nameId = `${uid}-name`;
  const descriptionId = `${uid}-description`;
  const reworkId = `${uid}-rework`;

  const target = state.reworkToStepTypeId;
  const known = target === null ? undefined : stepTypes.data?.find((one) => one.id === target);
  const targetName = known?.name ?? (savedTarget?.id === target ? savedTarget?.name : undefined);
  // A step the defect already names stays listed when it is turned off, so what is kept can be seen.
  const keptOff = target !== null && !(known?.active ?? false);
  const keptLabel = targetName === undefined ? "A step that’s no longer listed" : known === undefined && !stepTypes.isSuccess ? targetName : `${targetName} (off)`;
  const outcomeLabel = OUTCOMES.find((one) => one.value === state.outcome)?.label ?? "";

  return (
    <>
      <SidePanel
        open
        width="wide"
        label={title}
        onClose={requestClose}
        footer={
          canWrite ? (
            <>
              {!online && (
                <span role="status" className="text-caption text-ink-2 sm:mr-auto">
                  {OFFLINE}
                </span>
              )}
              {online && justSaved && !changed && (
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
                disabled={!online || busy || (detail !== null && !changed)}
                aria-busy={busy || undefined}
                onClick={() => void submit()}
              >
                {detail === null ? (busy ? "Creating…" : "Create defect") : busy ? "Saving…" : "Save"}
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
            <span className="text-ink-2">What usually happens</span>
            {canWrite ? (
              <Segmented
                label="What usually happens"
                value={state.outcome}
                options={OUTCOMES}
                onPick={(outcome) => change({ outcome, reworkToStepTypeId: outcome === "rework" ? state.reworkToStepTypeId : null })}
              />
            ) : (
              <span className="font-medium text-ink">{outcomeLabel}</span>
            )}
          </div>

          {state.outcome === "rework" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={reworkId}>Goes back to</Label>
              {canWrite ? (
                <NativeSelect
                  id={reworkId}
                  className="pointer-coarse:h-11"
                  value={target ?? ""}
                  aria-invalid={refusal.reworkTo ? true : undefined}
                  aria-describedby={refusal.reworkTo ? `${reworkId}-error` : undefined}
                  onChange={(event) => change({ reworkToStepTypeId: event.target.value === "" ? null : event.target.value })}
                >
                  <option value="">This step</option>
                  {stepTypes.data
                    ?.filter((one) => one.active)
                    .map((one) => (
                      <option key={one.id} value={one.id}>
                        {one.name}
                      </option>
                    ))}
                  {keptOff && <option value={target}>{keptLabel}</option>}
                </NativeSelect>
              ) : (
                <p id={reworkId} className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
                  {target === null ? "This step" : keptOff ? keptLabel : (targetName ?? "")}
                </p>
              )}
              {refusal.reworkTo && (
                <p id={`${reworkId}-error`} className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {refusal.reworkTo}
                </p>
              )}
            </div>
          )}

          <p className="flex items-start gap-2 text-sm text-ink-2">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            Workflows that use this defect keep their own settings.
          </p>
        </SidePanelBody>
      </SidePanel>

      <DiscardDialog
        open={pending !== null}
        name={detail === null ? null : title}
        kind="defect"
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
