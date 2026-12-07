"use client";

import { Plus, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { noAnswer, OFFLINE } from "@/components/auth/copy";
import { UnsavedDialog } from "@/components/settings/unsaved-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { isApiProblem } from "@/lib/api/problem";
import type { PriceBlock, StepPrice } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useSaveStepPrice } from "@/lib/pricing/queries";
import {
  ADDABLE,
  BLOCK_LABEL,
  MAX_BLOCKS,
  canAdd,
  checkState,
  editorStateOf,
  newBlock,
  placeRefusals,
  priceBody,
  type BlockKind,
  type EditorState,
  type FieldError,
} from "@/lib/pricing/editor";
import type { PriceContext } from "@/lib/pricing/words";

import { BlockCard, fieldId } from "./block-card";

/** How the editor ended: the price was saved, the person left, or the step stopped being priced meanwhile. */
export type EditorResult = "saved" | "cancelled" | "stopped";

const FOR_ID = "price-for";
const FAILURE_ID = "price-failure-percent";
const BLOCKS_ERROR_ID = "price-blocks-error";
const UNSAVED_WORDS = "You changed this price. The changes will be lost.";

/** The name a block's fields carry: the kind's, with its place among blocks of the same kind when there are several. */
function titleOf(blocks: PriceBlock[], index: number): string {
  const block = blocks[index]!;
  const same = blocks.filter((one) => one.kind === block.kind);
  const label = BLOCK_LABEL[block.kind];
  return same.length > 1 ? `${label} ${same.indexOf(block) + 1}` : label;
}

/** Where focus goes for a problem: the field it names, else the price's own failure allowance. */
function focusTarget(error: FieldError): string | null {
  if (error.block !== null) return fieldId(error.block, error.field);
  if (error.field === "failure_percent") return FAILURE_ID;
  if (error.field === "material") return FOR_ID;
  return null;
}

/**
 * Edits one price block by block, in place of the step's prices (mock A): a card per block, Add a block, the failure
 * allowance, Cancel and Save price. `price` is null for a new one: a default, or with `forMaterial` one for a material
 * picked here from the materials without a price on this step (`takenMaterialIds`). A saved price's material can't change.
 *
 * The form checks only what a schema can. Save sends the whole price; erp-api's refusals land on the block and field they
 * name, in AMI's words, and nothing typed is lost. `onDone` says how it ended.
 */
export function PriceEditor({
  stepTypeId,
  stepName,
  price,
  forMaterial = false,
  takenMaterialIds,
  context,
  onDone,
  onDirtyChange,
}: {
  stepTypeId: string;
  stepName: string;
  price: StepPrice | null;
  /** A new price is for a material to pick here, not for the default. Ignored for a saved price. */
  forMaterial?: boolean;
  takenMaterialIds: ReadonlySet<string>;
  context: PriceContext;
  onDone: (result: EditorResult) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const online = useOnline();
  const save = useSaveStepPrice(stepTypeId);
  const [initial] = useState(() => JSON.stringify(editorStateOf(price)));
  const [state, setState] = useState<EditorState>(() => editorStateOf(price));
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [top, setTop] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const messages = useRef<HTMLDivElement>(null);
  // Set by a refused save, used once by the effect below: only a refusal moves focus, not every edit that clears an error.
  const focusAfterRefusal = useRef(false);
  // Set by Move and Remove: the cards are keyed by place, so the pressed button can unmount. "add" means the first Add a block button.
  const focusAfterReorder = useRef<string | null>(null);
  const addGroup = useRef<HTMLDivElement>(null);

  const units = [...context.units.values()];
  const materials = [...context.materials.values()];
  const pickable = materials.filter((material) => !takenMaterialIds.has(material.id));
  const picking = price === null && forMaterial;
  const dirty = JSON.stringify(state) !== initial;
  const saving = save.isPending;
  const failed = errors.length > 0 || top.length > 0;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // After a refused save, focus goes to the first field with a problem, or to the message at the top when none shows one.
  useEffect(() => {
    if (!focusAfterRefusal.current) return;
    focusAfterRefusal.current = false;
    const first = errors.map(focusTarget).find((id) => id !== null && document.getElementById(id));
    const target = first ? document.getElementById(first) : messages.current;
    target?.focus();
  }, [errors]);

  // After Move or Remove, focus stays with the card the person was working on.
  useEffect(() => {
    const target = focusAfterReorder.current;
    if (target === null) return;
    focusAfterReorder.current = null;
    if (target === "add") addGroup.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    else document.getElementById(target)?.focus();
  }, [state.blocks]);

  function edit(next: EditorState, clear: "all" | "none" | number | "failure" = "none") {
    setState(next);
    setTop([]);
    if (clear === "all") setErrors([]);
    else if (clear === "failure") setErrors((current) => current.filter((error) => error.field !== "failure_percent"));
    else if (clear !== "none") setErrors((current) => current.filter((error) => error.block !== clear));
  }

  function change(index: number, block: PriceBlock) {
    edit({ ...state, blocks: state.blocks.map((one, at) => (at === index ? block : one)) }, index);
  }

  function add(kind: BlockKind) {
    if (!canAdd(state, kind)) return;
    setErrors((current) => current.filter((error) => error.field !== "blocks"));
    setState({ ...state, blocks: [...state.blocks, newBlock(kind)] });
  }

  function move(index: number, direction: -1 | 1) {
    const to = index + direction;
    if (to < 0 || to >= state.blocks.length) return;
    const blocks = [...state.blocks];
    [blocks[index], blocks[to]] = [blocks[to]!, blocks[index]!];
    // The same button on the moved card, or the other one once the card reaches the top or bottom.
    const atEdge = to === 0 || to === blocks.length - 1;
    const same = direction < 0 ? "move-up" : "move-down";
    const other = direction < 0 ? "move-down" : "move-up";
    focusAfterReorder.current = fieldId(to, atEdge ? other : same);
    edit({ ...state, blocks }, "all");
  }

  function remove(index: number) {
    const left = state.blocks.length - 1;
    focusAfterReorder.current = left > 0 ? fieldId(Math.max(0, index - 1), "remove") : "add";
    edit({ ...state, blocks: state.blocks.filter((_, at) => at !== index) }, "all");
  }

  function refused(next: FieldError[], messages: string[]) {
    focusAfterRefusal.current = true;
    setErrors(next);
    setTop(messages);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !online) return;
    const found = checkState(state);
    if (picking && state.materialId === null) found.unshift({ block: null, field: "material", text: "Pick a material" });
    if (found.length > 0) return refused(found, []);

    try {
      await save.mutateAsync(priceBody(state));
    } catch (problem) {
      if (!isApiProblem(problem)) return refused([], [noAnswer()]);
      if (problem.code === "step_not_priced") return onDone("stopped");
      const list = (problem.errors ?? []).map((error) => ({ path: error.path, code: error.code ?? "", message: error.message }));
      const { placed, top: unplaced } = placeRefusals(list, state, context);
      const lines = placed.length === 0 && unplaced.length === 0 ? [problem.detail ?? "The price couldn't be saved. Try again."] : unplaced;
      return refused(placed, lines);
    }
    onDone("saved");
  }

  function cancel() {
    if (dirty) setAsking(true);
    else onDone("cancelled");
  }

  const forError = errors.find((error) => error.field === "material");
  const failureError = errors.find((error) => error.block === null && error.field === "failure_percent");
  const blocksError = errors.find((error) => error.block === null && error.field === "blocks");
  const tooMany = state.blocks.length >= MAX_BLOCKS;
  const heading = price === null ? (forMaterial ? "New material price" : "New default price") : price.material_id === null ? "Default price" : `${context.materials.get(price.material_id)?.name ?? "A removed material"} price`;
  const savedFor = price?.material_id ? (context.materials.get(price.material_id)?.name ?? "A removed material") : null;

  return (
    <form onSubmit={(event) => void submit(event)} noValidate aria-label={`${stepName}: ${heading}`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-[15px] font-semibold text-ink">{heading}</h3>
        <p className="text-caption text-ink-2">Per piece unless a block says otherwise.</p>
      </div>

      <div ref={messages} tabIndex={-1} role="alert" className="flex flex-col gap-1.5 outline-none">
        {failed && (
          <div className="flex flex-col gap-1.5 rounded-lg bg-late/8 px-3.5 py-3 text-sm text-late-ink">
            <p className="flex items-start gap-2 font-medium">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>This price wasn&rsquo;t saved. Fix what&rsquo;s marked, then save again.</span>
            </p>
            {top.map((line) => (
              <p key={line} className="[overflow-wrap:anywhere]">
                {line}
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        {picking ? (
          <>
            <Label htmlFor={FOR_ID}>For which material</Label>
            <NativeSelect
              id={FOR_ID}
              aria-label="For which material"
              aria-invalid={forError ? true : undefined}
              aria-describedby={forError ? `${FOR_ID}-error` : undefined}
              value={state.materialId ?? ""}
              onChange={(event) => edit({ ...state, materialId: event.target.value || null })}
            >
              <option value="" disabled>
                Pick a material
              </option>
              {pickable.map((material) => (
                <option key={material.id} value={material.id}>
                  {material.name}
                </option>
              ))}
            </NativeSelect>
            {forError && (
              <p id={`${FOR_ID}-error`} className="flex items-start gap-1.5 text-caption text-late-ink">
                <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                <span>{forError.text}</span>
              </p>
            )}
          </>
        ) : (
          <>
            <span className="text-caption font-medium text-ink">For</span>
            <p className="text-sm text-ink">{savedFor ?? "Default (any other material)"}</p>
          </>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {state.blocks.map((block, index) => (
          <BlockCard
            // A block has no id of its own: its place and kind are what the editor keeps it by.
            key={`${index}:${block.kind}`}
            block={block}
            index={index}
            count={state.blocks.length}
            title={titleOf(state.blocks, index)}
            currency={context.currency}
            errors={errors.filter((error) => error.block === index)}
            units={units}
            materials={materials}
            onChange={(next) => change(index, next)}
            onMove={(direction) => move(index, direction)}
            onRemove={() => remove(index)}
          />
        ))}
      </div>

      <div ref={addGroup} role="group" aria-labelledby="price-add-label" className="flex flex-wrap items-center gap-2">
        <span id="price-add-label" className="w-full text-caption font-medium text-ink">
          Add a block
        </span>
        {ADDABLE.map((kind) => {
          const used = !canAdd(state, kind) && !tooMany;
          return (
            <Button
              key={kind}
              type="button"
              variant="secondary"
              disabled={!canAdd(state, kind)}
              className="h-9 rounded-full px-3.5 pointer-coarse:h-11"
              onClick={() => add(kind)}
            >
              {!used && <Plus aria-hidden />}
              {used ? `${BLOCK_LABEL[kind]} · already added` : BLOCK_LABEL[kind]}
            </Button>
          );
        })}
        {tooMany && <p className="w-full text-caption text-ink-2">A price has at most {MAX_BLOCKS} blocks.</p>}
        {blocksError && (
          <p id={BLOCKS_ERROR_ID} className="flex w-full items-start gap-1.5 text-caption text-late-ink">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{blocksError.text}</span>
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={FAILURE_ID}>Failure allowance</Label>
        <p className="text-caption text-ink-2">Added on the step&rsquo;s whole cost, for pieces that fail.</p>
        <div className="relative w-40">
          <Input
            id={FAILURE_ID}
            aria-label="Failure allowance"
            aria-invalid={failureError ? true : undefined}
            aria-describedby={failureError ? `${FAILURE_ID}-error` : undefined}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={state.failurePercent}
            onChange={(event) => edit({ ...state, failurePercent: event.target.value }, "failure")}
            className="pr-10"
          />
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-caption text-ink-2">
            %
          </span>
        </div>
        {failureError && (
          <p id={`${FAILURE_ID}-error`} className="flex items-start gap-1.5 text-caption text-late-ink">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>{failureError.text}</span>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2.5 max-sm:sticky max-sm:bottom-0 max-sm:-mx-5 max-sm:border-t max-sm:border-line max-sm:bg-card max-sm:px-5 max-sm:py-3 max-sm:pb-[max(12px,env(safe-area-inset-bottom))]">
        <span className="w-full text-caption text-ink-2 sm:mr-auto sm:w-auto">{online ? "Quotes already given keep their price." : OFFLINE}</span>
        <Button type="button" variant="ghost" className="ml-auto pointer-coarse:h-11" onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" className="pointer-coarse:h-11" disabled={!online || saving} aria-busy={saving || undefined}>
          {saving ? "Saving…" : "Save price"}
        </Button>
      </div>

      <UnsavedDialog
        body={asking ? UNSAVED_WORDS : null}
        onKeep={() => setAsking(false)}
        onDiscard={() => {
          setAsking(false);
          onDone("cancelled");
        }}
      />
    </form>
  );
}
