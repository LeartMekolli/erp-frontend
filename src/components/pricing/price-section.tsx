"use client";

import { CircleCheck, Plus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { cn } from "cn";

import { noAnswer, OFFLINE } from "@/components/auth/copy";
import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isApiProblem } from "@/lib/api/problem";
import type { QuoteGroup, StepPrice } from "@/lib/api/schema-types";
import { useMaterials, usePricingSteps, useRemoveStepPrice, useSetQuoteGroup, useStepPrices, useUnits } from "@/lib/pricing/queries";
import { GROUP_LABEL, missingDefault, priceLines, versionNote, type PriceContext } from "@/lib/pricing/words";
import { useOnline } from "@/lib/query/use-online";
import { useStepType } from "@/lib/workflows/queries";

import { PriceEditor, type EditorResult } from "./price-editor";
import { QuoteGroupDialog } from "./quote-group-dialog";

/** What the live region above the prices says after an action. */
type Note =
  | { kind: "group"; group: QuoteGroup }
  | { kind: "version"; started: boolean }
  | { kind: "price" }
  | { kind: "stays" }
  | { kind: "stopped" };

interface Workflow {
  id: string;
  name: string;
}

/** Each workflow once, in the order the step type lists them (one entry per step in `used_by.workflows`). */
function uniqueWorkflows(entries: { workflow: Workflow }[]): Workflow[] {
  const seen = new Set<string>();
  const workflows: Workflow[] = [];
  for (const { workflow } of entries) {
    if (seen.has(workflow.id)) continue;
    seen.add(workflow.id);
    workflows.push({ id: workflow.id, name: workflow.name });
  }
  return workflows;
}

/** The version note with each workflow's name as a link to it. The names come after "once", in the order given. */
function LinkedNote({ text, workflows }: { text: string; workflows: Workflow[] }) {
  const once = text.indexOf(" once ");
  if (workflows.length === 0 || once < 0) return text;
  const parts: ReactNode[] = [];
  let cursor = once + " once ".length;
  parts.push(text.slice(0, cursor));
  for (const workflow of workflows) {
    const start = text.indexOf(workflow.name, cursor);
    if (start < 0) continue;
    parts.push(text.slice(cursor, start));
    parts.push(
      <Link key={workflow.id} href={`/workflows/${workflow.id}`} className="font-medium underline underline-offset-2">
        {workflow.name}
      </Link>,
    );
    cursor = start + workflow.name.length;
  }
  parts.push(text.slice(cursor));
  return parts;
}

function NoteLine({ tone, children }: { tone: "info" | "warn"; children: ReactNode }) {
  const Icon = tone === "warn" ? TriangleAlert : CircleCheck;
  return (
    <p className={cn("flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]", tone === "warn" ? "bg-collect/15 text-warn" : "bg-lilac text-violet-ink")}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** What a price is called in a button's name and in a dialog. */
function priceName(price: StepPrice, context: PriceContext): string {
  return price.material_id === null ? "default price" : `${context.materials.get(price.material_id)?.name ?? "A removed material"} price`;
}

function problemWords(error: unknown): string {
  return (isApiProblem(error) && error.detail) || noAnswer();
}

const SMALL = "h-9 px-3 pointer-coarse:h-11";

/**
 * A step's price, in the Pricing page's panel and the Steps panel: whether quotes charge it, its quote group, and its
 * prices in plain words, with start and stop pricing, change, add, edit and remove for someone with `pricing.write`
 * (`canWrite`). The editor takes the place of the prices while one is open; `onDirtyChange` says whether it holds
 * changes that aren't saved. Notes after an action sit in a polite live region above everything else.
 */
export function PriceSection({
  stepTypeId,
  stepName,
  canWrite,
  onDirtyChange,
}: {
  stepTypeId: string;
  stepName: string;
  canWrite: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const online = useOnline();
  const me = useMe();
  const steps = usePricingSteps();
  const prices = useStepPrices(stepTypeId);
  const materials = useMaterials();
  const units = useUnits();
  // Which workflows use the step is only said after someone with `pricing.write` starts or stops pricing it.
  const stepType = useStepType(canWrite ? stepTypeId : null);
  const setGroup = useSetQuoteGroup();
  const removePrice = useRemoveStepPrice(stepTypeId);

  const [note, setNote] = useState<Note | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [editing, setEditing] = useState<{ price: StepPrice | null; forMaterial: boolean } | null>(null);
  const [removing, setRemoving] = useState<StepPrice | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const step = steps.data?.find((one) => one.id === stepTypeId);
  const failure = steps.error ?? prices.error ?? materials.error ?? units.error ?? me.error;
  const workflows = stepType.data ? uniqueWorkflows(stepType.data.used_by.workflows) : undefined;

  function begin(action: () => void) {
    setNote(null);
    setActionError(null);
    action();
  }

  async function pickGroup(group: QuoteGroup) {
    const starting = !step?.summary_group;
    setActionError(null);
    try {
      await setGroup.mutateAsync({ id: stepTypeId, group });
      setGroupOpen(false);
      setNote(starting ? { kind: "version", started: true } : { kind: "group", group });
    } catch (error) {
      setGroupOpen(false);
      setActionError(problemWords(error));
    }
  }

  async function stopPricing() {
    setNote(null);
    setActionError(null);
    try {
      await setGroup.mutateAsync({ id: stepTypeId, group: null });
      setNote({ kind: "version", started: false });
    } catch (error) {
      // erp-api's 409 for a step that has a price carries no code yet, so any 409 here means that.
      if (isApiProblem(error) && error.status === 409) setNote({ kind: "stays" });
      else setActionError(problemWords(error));
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveError(null);
    try {
      await removePrice.mutateAsync(removing.id);
      setRemoveOpen(false);
      setNote({ kind: "price" });
    } catch (error) {
      setRemoveError(problemWords(error));
    }
  }

  function finished(result: EditorResult) {
    setEditing(null);
    if (result === "saved") setNote({ kind: "price" });
    if (result === "stopped") setNote({ kind: "stopped" });
  }

  function retry() {
    for (const query of [steps, prices, materials, units, me]) if (query.error) void query.refetch();
  }

  function noteLine(): ReactNode {
    if (!note) return null;
    switch (note.kind) {
      case "group":
        return <NoteLine tone="info">{`Saved. New quotes show ${stepName} under ${GROUP_LABEL[note.group]}.`}</NoteLine>;
      case "version": {
        // Said once the step's workflows have been read, so the note names them. If they can't be read, it says the same without names.
        if (!workflows) {
          if (!stepType.isError) return null;
          const verb = note.started ? "start" : "stop";
          return <NoteLine tone="info">{`Quotes ${verb} charging ${stepName} once each workflow that uses it is saved as a new version.`}</NoteLine>;
        }
        return (
          <NoteLine tone="info">
            <LinkedNote text={versionNote(stepName, note.started, workflows)} workflows={workflows} />
          </NoteLine>
        );
      }
      case "price":
        return <NoteLine tone="info">Saved. New quotes use this price; quotes already given keep theirs.</NoteLine>;
      case "stays":
        return <NoteLine tone="warn">{`${stepName} has a price, so it stays priced`}</NoteLine>;
      case "stopped":
        return <NoteLine tone="warn">{`Someone stopped pricing ${stepName}, so it can't have a price.`}</NoteLine>;
    }
  }

  function body(): ReactNode {
    if (failure) return <LoadFailure error={failure} fallback="The prices couldn't be loaded." onRetry={retry} />;
    if (!steps.data || !prices.data || !materials.data || !units.data || !me.data) {
      return <p className="text-sm text-ink-2">Loading prices…</p>;
    }
    if (!step) return <p className="text-sm text-ink-2">{`${stepName} isn't in the pricing list.`}</p>;

    const context: PriceContext = {
      currency: me.data.workspace.default_currency,
      materials: new Map(materials.data.map((material) => [material.id, material])),
      units: new Map(units.data.map((unit) => [unit.key, unit])),
    };
    const taken = new Set(prices.data.flatMap((price) => (price.material_id ? [price.material_id] : [])));

    if (editing) {
      return (
        <PriceEditor
          stepTypeId={stepTypeId}
          stepName={stepName}
          price={editing.price}
          forMaterial={editing.forMaterial}
          takenMaterialIds={taken}
          context={context}
          onDone={finished}
          onDirtyChange={onDirtyChange}
        />
      );
    }

    if (!step.priced) {
      return (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-ink">Not priced: it runs, but quotes never charge it.</p>
          {canWrite && (
            <Button type="button" className={SMALL} disabled={!online} onClick={() => begin(() => setGroupOpen(true))}>
              Start pricing
            </Button>
          )}
        </div>
      );
    }

    const hasDefault = prices.data.some((price) => price.material_id === null);
    const canAddMaterial = materials.data.some((material) => !taken.has(material.id));
    return (
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-sm text-ink">
            <span className="text-ink-2">Quote group: </span>
            <b className="font-semibold">{step.summary_group ? GROUP_LABEL[step.summary_group] : ""}</b>
          </p>
          {canWrite && (
            <Button type="button" variant="secondary" className={SMALL} disabled={!online} onClick={() => begin(() => setGroupOpen(true))}>
              Change
            </Button>
          )}
        </div>

        {missingDefault(step) && (
          <p className="flex items-start gap-2 text-sm text-warn">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>No default price: quotes through this step are refused unless the order&apos;s material has its own price.</span>
          </p>
        )}

        {prices.data.length === 0 ? (
          <p className="text-sm text-ink-2">No prices yet</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {prices.data.map((price) => {
              const name = priceName(price, context);
              return (
                <li key={price.id} className="rounded-xl border border-line bg-card p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <b className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{name.charAt(0).toUpperCase() + name.slice(1)}</b>
                    {canWrite && (
                      <div className="flex shrink-0 gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          className={SMALL}
                          disabled={!online}
                          aria-label={`Edit ${name}`}
                          onClick={() => begin(() => setEditing({ price, forMaterial: false }))}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          className={SMALL}
                          disabled={!online}
                          aria-label={`Remove ${name}`}
                          onClick={() =>
                            begin(() => {
                              setRemoving(price);
                              setRemoveError(null);
                              setRemoveOpen(true);
                            })
                          }
                        >
                          Remove
                        </Button>
                      </div>
                    )}
                  </div>
                  <ul className="mt-2 flex flex-col gap-1 text-sm text-ink [overflow-wrap:anywhere]">
                    {priceLines(price, context).map((line, at) => (
                      <li key={at}>{line}</li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}

        {canWrite && (
          <div className="flex flex-wrap gap-2">
            {!hasDefault && (
              <Button type="button" className={SMALL} disabled={!online} onClick={() => begin(() => setEditing({ price: null, forMaterial: false }))}>
                <Plus aria-hidden />
                Add a default price
              </Button>
            )}
            {canAddMaterial && (
              <Button type="button" variant="secondary" className={SMALL} disabled={!online} onClick={() => begin(() => setEditing({ price: null, forMaterial: true }))}>
                <Plus aria-hidden />
                Add a material price
              </Button>
            )}
            {prices.data.length === 0 && (
              <Button type="button" variant="ghost" className={SMALL} disabled={!online || setGroup.isPending} onClick={() => void stopPricing()}>
                Stop pricing
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }

  const removingDefault = removing?.material_id === null;
  const materialName = removing?.material_id ? (materials.data?.find((material) => material.id === removing.material_id)?.name ?? "A removed material") : "";
  const hasDefault = prices.data?.some((price) => price.material_id === null) ?? false;

  return (
    <section aria-label="Price" className="flex flex-col">
      {/* In the page before it has words (and never hidden), so a screen reader announces what is put in it. */}
      <div role="status" aria-live="polite" className="not-empty:mb-3.5">
        {noteLine()}
      </div>
      {actionError && (
        <p role="alert" className="mb-3.5 flex items-start gap-2 rounded-xl bg-late/8 px-3.5 py-2.5 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{actionError}</span>
        </p>
      )}
      {canWrite && !online && <p className="mb-3.5 text-caption text-ink-2">{OFFLINE}</p>}

      {body()}

      <QuoteGroupDialog
        open={groupOpen}
        stepName={stepName}
        current={step?.summary_group ?? null}
        busy={setGroup.isPending}
        disabled={!online}
        onPick={(group) => void pickGroup(group)}
        onClose={() => setGroupOpen(false)}
      />

      <Dialog open={removeOpen} onOpenChange={(next) => !next && !removePrice.isPending && setRemoveOpen(false)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">
              {removingDefault ? `Remove ${stepName}'s default price?` : `Remove ${materialName}'s price?`}
            </DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {removingDefault
                ? `Quotes through ${stepName} will be refused unless the order's material has its own price.`
                : hasDefault
                  ? `${materialName} pieces will use ${stepName}'s default price from now on. Quotes already given keep their price.`
                  : `${stepName} has no default price, so quotes through it will be refused for ${materialName}. Quotes already given keep their price.`}
            </DialogDescription>
          </DialogHeader>
          {removeError && (
            <p role="alert" className="text-sm text-late-ink [overflow-wrap:anywhere]">
              {removeError}
            </p>
          )}
          <DialogFooter className="-mx-4 -mb-4 flex-col sm:flex-row">
            <Button type="button" variant="ghost" className="min-h-11" disabled={removePrice.isPending} onClick={() => setRemoveOpen(false)}>
              Keep it
            </Button>
            <Button type="button" className="min-h-11" disabled={!online || removePrice.isPending} aria-busy={removePrice.isPending || undefined} onClick={() => void confirmRemove()}>
              {removePrice.isPending ? "Removing…" : removingDefault ? "Remove default" : "Remove price"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
