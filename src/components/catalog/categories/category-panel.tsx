"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { LoadFailure } from "@/components/data/load-failure";
import { useLeaveGuard } from "@/components/new-order/use-leave-guard";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Category, MeasureType, UpdateCategoryBody } from "@/lib/api/schema-types";
import { measureChoices, measureMissingText, orderedMeasures } from "@/lib/catalog/categories";
import { inUseOf, measureMissingOf, nameTakenOf } from "@/lib/catalog/conflicts";
import { useCategories, useCreateCategory, useSetCategoryWorkflow, useUpdateCategory } from "@/lib/catalog/queries";
import { measureWords, openTakenLabel, takenText } from "@/lib/catalog/words";
import { leaveArrivalNote, opensHere } from "@/lib/navigation/arrival-note";
import { useOnline } from "@/lib/query/use-online";

import { DiscardDialog } from "../../steps/discard-dialog";
import { GuardDialog } from "../guard-dialog";
import { RetireDialog } from "../retire-dialog";

import { WorkflowChange } from "./workflow-change";

const REMOVED = "This category was removed; reload the list";
/** erp-api's category names: 1 to 200 characters. */
const NAME_LIMIT = 200;

export interface CategoryPanelProps {
  /** The category to show, `"new"` for the empty one, or `null` for no panel. */
  categoryId: string | "new" | null;
  /** Without it there is no Create, Save, Retire or Bring back, and the name and measures are only shown. */
  canWrite: boolean;
  /** The workflow is shown with `workflow.read` and changed with `workflow.write`. */
  canWorkflow: { read: boolean; write: boolean };
  onClose: () => void;
  /** Switch to another category: after a Create (to the one just made) or "Open {name}", the latter after the discard prompt. */
  onOpen: (id: string) => void;
  /**
   * Lets the list behind the panel switch it through the discard prompt: the panel hands over a function that opens another
   * category (or `"new"`), asking first when it holds changes, and hands over `null` when it goes away.
   */
  onRegisterOpen?: (request: ((id: string) => void) | null) => void;
}

/**
 * The panel from the right for New category and for any category: its name, the measures its models' files must have, how many
 * products are in it and its workflow. Nothing is sent before Create or Save. The state lives only here; the address never changes.
 */
export function CategoryPanel({ categoryId, ...rest }: CategoryPanelProps) {
  if (categoryId === null) return null;
  // Another category starts the panel afresh: its own state, nothing left over from the last one.
  return categoryId === "new" ? <Editor key="new" category={null} {...rest} /> : <Existing key={categoryId} categoryId={categoryId} {...rest} />;
}

/** There is no route for one category, so it is found in the list that holds retired ones too. */
function Existing({ categoryId, ...rest }: Omit<CategoryPanelProps, "categoryId"> & { categoryId: string }) {
  const list = useCategories(true);
  const category = list.data?.find((one) => one.id === categoryId);
  if (category) return <Editor category={category} {...rest} />;
  return (
    <SidePanel open width="narrow" label="Category" onClose={rest.onClose}>
      <SidePanelHead>
        <h2 className="min-w-0 flex-1 text-[17px] font-semibold">Category</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-4">
        {list.isError ? (
          <LoadFailure error={list.error} fallback="The category couldn’t be loaded." onRetry={() => void list.refetch()} />
        ) : list.data && !list.isFetching ? (
          // Not found in an answer that is up to date: a category just made is waited for, not called removed.
          <Alert>{REMOVED}</Alert>
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Loading the category…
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

interface Draft {
  name: string;
  measures: MeasureType[];
}

const draftOf = (category: Category | null): Draft => ({ name: category?.name ?? "", measures: orderedMeasures(category?.required_measures ?? []) });

const sameMeasures = (a: readonly MeasureType[], b: readonly MeasureType[]) => orderedMeasures(a).join() === orderedMeasures(b).join();

/** What differs from the saved category: only that is sent. */
function updateBody(draft: Draft, category: Category): UpdateCategoryBody {
  const body: UpdateCategoryBody = {};
  const name = draft.name.trim();
  if (name !== category.name) body.name = name;
  if (!sameMeasures(draft.measures, category.required_measures)) body.required_measures = orderedMeasures(draft.measures);
  return body;
}

/** What erp-api refused on the last Create, Save or Bring back, placed where it belongs. */
interface Refusal {
  name: string | null;
  measures: string | null;
  /** Another category already has the name: it can be opened instead. */
  taken: { id: string; name: string; active: boolean } | null;
  /** Products whose model lacks a measure that was added. */
  missing: { text: string; names: string[] } | null;
  /** Failures with no field of their own, in erp-api's words. */
  other: string[];
  /** A 404: the category was removed elsewhere. */
  removed: boolean;
}

const noRefusal = (): Refusal => ({ name: null, measures: null, taken: null, missing: null, other: [], removed: false });

/** erp-api's refusal of a Create, a Save or a Bring back. `added` is the measures this send asked for that weren't needed before. */
function refusalOf(error: unknown, added: readonly MeasureType[]): Refusal {
  const refusal = noRefusal();
  if (!isApiProblem(error)) {
    refusal.other.push(errorMessage(error));
    return refusal;
  }
  const missing = measureMissingOf(error);
  if (error.status === 404) {
    refusal.removed = true;
  } else if (error.status === 409 && error.code === "name_taken") {
    refusal.taken = nameTakenOf(error, "category");
    if (refusal.taken === null) refusal.name = "A category with this name already exists.";
  } else if (missing !== null) {
    refusal.missing = measureMissingText(missing, added);
  } else if (error.status === 400 && error.errors?.length) {
    for (const item of error.errors) {
      if (item.path === "name") refusal.name = item.message;
      else if (item.path === "required_measures" || item.path.startsWith("required_measures.")) refusal.measures = item.message;
      else refusal.other.push(item.message);
    }
  } else {
    refusal.other.push(errorMessage(error));
  }
  return refusal;
}

type Pending = { kind: "close" } | { kind: "open"; id: string };

function Editor({ category, canWrite, canWorkflow, onClose, onOpen, onRegisterOpen }: { category: Category | null } & Omit<CategoryPanelProps, "categoryId">) {
  const uid = useId();
  const online = useOnline();
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const setWorkflow = useSetCategoryWorkflow();
  const sending = useRef(false);
  const [draft, setDraft] = useState(() => draftOf(category));
  const [refusal, setRefusal] = useState<Refusal>(noRefusal);
  const [pending, setPending] = useState<Pending | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [retireRefusal, setRetireRefusal] = useState<Record<string, unknown> | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const changed = category === null ? draft.name.trim() !== "" || draft.measures.length > 0 : Object.keys(updateBody(draft, category)).length > 0;
  // While the panel holds changes, "N products" and the links behind it ask first. The guard stops the link's own click, so its
  // note for `/catalog` is left when Leave is chosen (below), and never when the person stays.
  const guard = useLeaveGuard(changed);
  const busy = create.isPending || update.isPending;
  const title = category === null ? "New category" : category.name;
  // What the checklist offers: the 3D measures and any other measure the category needs now or is being asked for.
  const choices = measureChoices([...(category?.required_measures ?? []), ...draft.measures]);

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

  function rename(name: string) {
    setDraft((now) => ({ ...now, name }));
    setJustSaved(false);
    setRefusal((now) => ({ ...now, name: null, taken: null }));
  }

  function toggle(measure: MeasureType, on: boolean) {
    setDraft((now) => ({ ...now, measures: orderedMeasures(on ? [...now.measures, measure] : now.measures.filter((one) => one !== measure)) }));
    setJustSaved(false);
    setRefusal((now) => ({ ...now, measures: null, missing: null }));
  }

  async function submit() {
    if (sending.current || !online || !canWrite) return;
    const name = draft.name.trim();
    if (name === "") {
      setRefusal({ ...noRefusal(), name: "Enter a name." });
      return;
    }
    const added = draft.measures.filter((measure) => !(category?.required_measures ?? []).includes(measure));
    sending.current = true;
    setRefusal(noRefusal());
    setJustSaved(false);
    try {
      if (category === null) {
        const created = await create.mutateAsync({ name, required_measures: draft.measures });
        onOpen(created.id);
      } else {
        const body = updateBody(draft, category);
        if (Object.keys(body).length === 0) return;
        const saved = await update.mutateAsync({ id: category.id, body });
        setDraft(draftOf(saved));
        setJustSaved(true);
      }
    } catch (error) {
      setRefusal(refusalOf(error, added));
    } finally {
      sending.current = false;
    }
  }

  async function bringBack() {
    if (category === null || sending.current || !online) return;
    sending.current = true;
    setRefusal(noRefusal());
    setJustSaved(false);
    try {
      await update.mutateAsync({ id: category.id, body: { active: true } });
    } catch (error) {
      setRefusal(refusalOf(error, []));
    } finally {
      sending.current = false;
    }
  }

  /** Retires the category. While an active product is in it erp-api refuses, and the dialog says how many; nothing changes. */
  async function retire() {
    if (category === null || sending.current || !online) return;
    sending.current = true;
    setRefusal(noRefusal());
    try {
      await update.mutateAsync({ id: category.id, body: { active: false } });
      setRetiring(false);
    } catch (error) {
      const stillUsed = inUseOf(error);
      if (stillUsed !== null) {
        setRetireRefusal(stillUsed);
      } else {
        setRetiring(false);
        setRefusal(refusalOf(error, []));
      }
    } finally {
      sending.current = false;
    }
  }

  const taken = refusal.taken;
  const nameProblem = taken ? takenText(taken) : (refusal.name ?? undefined);
  const products = category?.used_by.products ?? 0;

  return (
    <>
      <SidePanel
        open
        width="narrow"
        label={title}
        onClose={requestClose}
        footer={
          canWrite ? (
            <>
              {category !== null &&
                (category.active ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="pointer-coarse:h-11"
                    disabled={!online}
                    onClick={() => {
                      // The last refusal is cleared on opening, not on closing, so the dialog doesn't change while it fades out.
                      setRetireRefusal(null);
                      setRetiring(true);
                    }}
                  >
                    Retire
                  </Button>
                ) : (
                  <Button type="button" variant="secondary" className="pointer-coarse:h-11" disabled={!online || busy} onClick={() => void bringBack()}>
                    Bring back
                  </Button>
                ))}
              {!online && (
                <span role="status" className="text-caption text-ink-2">
                  {OFFLINE}
                </span>
              )}
              {online && justSaved && !changed && (
                <span role="status" className="text-caption text-ink-2">
                  Saved.
                </span>
              )}
              <Button type="button" variant="ghost" className="ml-auto pointer-coarse:h-11" onClick={requestClose}>
                Cancel
              </Button>
              <Button type="button" className="pointer-coarse:h-11" disabled={!online || busy || (category !== null && !changed)} aria-busy={busy || undefined} onClick={() => void submit()}>
                {category === null ? (busy ? "Creating…" : "Create category") : busy ? "Saving…" : "Save"}
              </Button>
            </>
          ) : undefined
        }
      >
        <SidePanelHead>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</h2>
            {category !== null && !category.active && <p className="text-caption text-ink-2">Retired</p>}
          </div>
        </SidePanelHead>
        <SidePanelBody className="flex flex-col gap-6 pt-4">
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

          {/* Locked while a Create or Save is on its way, so nothing typed meanwhile is lost when the saved category comes back. */}
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-5">
            <Field
              id={`${uid}-name`}
              label="Name"
              error={nameProblem}
              after={
                taken !== null && (
                  <div>
                    <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => requestOpen(taken.id)}>
                      {openTakenLabel(taken)}
                    </Button>
                  </div>
                )
              }
            >
              {(aria) => <Input {...aria} value={draft.name} readOnly={!canWrite} maxLength={NAME_LIMIT} autoComplete="off" onChange={(event) => rename(event.target.value)} />}
            </Field>

            <fieldset className="flex min-w-0 flex-col gap-1">
              <legend className="mb-1 text-sm font-semibold">Files must have</legend>
              <p id={`${uid}-measures-hint`} className="mb-1 text-caption text-ink-2">
                A model&apos;s file without these can&apos;t be used for a product in this category.
              </p>
              {choices.map((measure) => (
                <div key={measure} className="flex min-h-9 items-center gap-3 pointer-coarse:min-h-11">
                  <Checkbox
                    id={`${uid}-${measure}`}
                    checked={draft.measures.includes(measure)}
                    disabled={!canWrite}
                    aria-describedby={`${uid}-measures-hint`}
                    onCheckedChange={(on) => toggle(measure, on === true)}
                  />
                  <label htmlFor={`${uid}-${measure}`} className="text-sm text-ink">
                    {measureWords(measure)}
                  </label>
                </div>
              ))}
              {refusal.measures && (
                <p role="alert" className="text-caption text-late">
                  {refusal.measures}
                </p>
              )}
              {refusal.missing && (
                <div role="alert" className="mt-1 flex flex-col gap-1.5 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
                  <p className="flex items-start gap-2">
                    <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                    {refusal.missing.text}
                  </p>
                  {refusal.missing.names.length > 0 && (
                    <ul className="ml-6 list-disc">
                      {refusal.missing.names.map((name) => (
                        <li key={name}>{name}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </fieldset>
          </fieldset>

          {category !== null && (
            <section className="flex flex-col gap-1.5 border-t border-line pt-4">
              <h3 className="text-sm font-semibold">Products in it</h3>
              {products === 0 ? (
                <p className="text-sm text-ink">No products</p>
              ) : (
                // A plain click hands `/catalog` the category, so the list opens filtered to it; a reload shows every product.
                <Link
                  href="/catalog"
                  onClick={(event) => {
                    if (opensHere(event)) leaveArrivalNote("/catalog", { catalogCategory: category.id });
                  }}
                  className="self-start text-sm text-ink underline-offset-2 hover:underline pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                >
                  {products} {products === 1 ? "product" : "products"}
                </Link>
              )}
            </section>
          )}

          {category !== null && canWorkflow.read && (
            <section className="flex flex-col gap-2.5 border-t border-line pt-4">
              <h3 className="text-sm font-semibold">Workflow</h3>
              <WorkflowChange
                current={category.workflow}
                canChange={canWorkflow.write}
                notAffected={category.used_by.own_workflow_products}
                onSave={async (workflowId) => {
                  await setWorkflow.mutateAsync({ id: category.id, workflowId });
                }}
              />
            </section>
          )}
        </SidePanelBody>
      </SidePanel>

      <DiscardDialog
        open={pending !== null}
        name={category === null ? null : title}
        kind="category"
        onKeep={() => setPending(null)}
        onDiscard={() => {
          const asked = pending;
          setPending(null);
          if (asked?.kind === "open") onOpen(asked.id);
          else onClose();
        }}
      />
      <GuardDialog
        guard={guard.dialog}
        onLeave={(href) => {
          if (category !== null && href === "/catalog") leaveArrivalNote("/catalog", { catalogCategory: category.id });
        }}
      />
      <RetireDialog open={retiring} name={title} kind="category" refusal={retireRefusal} busy={update.isPending} onConfirm={() => void retire()} onClose={() => setRetiring(false)} />
    </>
  );
}
