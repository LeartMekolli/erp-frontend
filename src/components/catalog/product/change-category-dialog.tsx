"use client";

import { cn } from "cn";
import { useId, useRef, useState } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Category, Product } from "@/lib/api/schema-types";
import { fileMeasuresMissingOf, fileRefusalOf, retiredOf } from "@/lib/catalog/conflicts";
import { useCategories, useUpdateProduct } from "@/lib/catalog/queries";
import { lacksMeasuresText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { PricingRefusal, pricingStepsOf } from "./pricing-refusal";

/**
 * What was refused: under the field it belongs to, as a sentence for the dialog, or (`pricing`) the priced steps erp-api names
 * when the move changes what customers are charged and the person can't change prices.
 */
interface Refusal {
  field: string | null;
  general: string | null;
  pricing?: string[];
}

/**
 * erp-api's refusal of a move, by `code`: a 409 `file_measure_missing` is a model that lacks a measure the category needs (named
 * from the refusal's own `measures` and category, never its message); a 403 `pricing_permission_required` is the pricing sentence.
 */
function refusalOf(error: unknown, product: Product, category: Category | undefined): Refusal {
  const target = category?.name ?? "that category";
  const lacking = fileMeasuresMissingOf(error);
  if (lacking) {
    return { field: null, general: `${product.name}'s model can't move to ${lacking.category.name}. ${lacksMeasuresText(lacking.measures, lacking.category.name)}` };
  }
  if (fileRefusalOf(error) === "file_measure_missing") {
    return { field: null, general: `${product.name}'s model doesn't have every measure ${target} needs, so it can't move there.` };
  }
  const steps = isApiProblem(error) ? pricingStepsOf(error) : null;
  if (steps !== null) return { field: null, general: null, pricing: steps };
  if (retiredOf(error)?.path === "category_id") return { field: `${target} is retired. Pick another category.`, general: null };
  if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
    const field = error.errors.find((item) => item.path === "category_id")?.message ?? null;
    const rest = error.errors.filter((item) => item.path !== "category_id").map((item) => item.message);
    return { field, general: rest.length > 0 ? rest.join(" ") : null };
  }
  return { field: null, general: errorMessage(error) };
}

/** The pricing sentence for a refused move: the workflow of the category the product leaves against the one it goes to. */
function MovePricingRefusal({ keys, product, target }: { keys: string[]; product: Product; target: Category }) {
  const categories = useCategories(true);
  if (categories.isPending) return null;
  const leaving = categories.data?.find((category) => category.id === product.category_id)?.workflow?.id ?? "";
  return <PricingRefusal keys={keys} fromWorkflowId={leaving} toWorkflowId={target.workflow?.id ?? ""} />;
}

/**
 * Moves a product to another active category. It says what follows before anything is sent: the product goes through its new
 * category's workflow, unless it has one of its own. Nothing is sent before Save.
 */
export function ChangeCategoryDialog({ product, onClose, onCloseAutoFocus }: { product: Product; onClose: () => void; onCloseAutoFocus?: (event: Event) => void }) {
  const id = useId();
  const online = useOnline();
  const sending = useRef(false);
  const categories = useCategories(false);
  const update = useUpdateProduct();
  const [chosen, setChosen] = useState("");
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const busy = update.isPending;

  const others = (categories.data ?? []).filter((category) => category.id !== product.category_id);
  const target = others.find((category) => category.id === chosen);

  async function save() {
    if (sending.current || !online || target === undefined) return;
    sending.current = true;
    setRefusal(null);
    try {
      await update.mutateAsync({ id: product.id, body: { category_id: target.id } });
      onClose();
    } catch (error) {
      setRefusal(refusalOf(error, product, target));
    } finally {
      sending.current = false;
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        className={cn(DIALOG_SHEET, "sm:max-w-md")}
        onCloseAutoFocus={(event) => onCloseAutoFocus?.(event)}
      >
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">Change category</DialogTitle>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
            <Field id={`${id}-category`} label="Category" error={refusal?.field ?? undefined}>
              {(aria) => (
                <NativeSelect
                  {...aria}
                  className="pointer-coarse:h-11"
                  value={chosen}
                  disabled={categories.isPending}
                  onChange={(event) => {
                    setChosen(event.target.value);
                    setRefusal(null);
                  }}
                >
                  <option value="">{categories.isPending ? "Loading…" : categories.isError ? "The categories couldn’t be loaded" : "Choose a category"}</option>
                  {others.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {target !== undefined && (
              <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">
                {product.own_workflow
                  ? `${product.name} keeps its own workflow.`
                  : target.workflow === null
                    ? `${target.name} has no workflow, so ${product.name} will have none unless it has its own.`
                    : `${product.name} moves to the workflow of ${target.name}.`}
              </p>
            )}
          </fieldset>
          {refusal?.general && (
            <p role="alert" className="rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
              {refusal.general}
            </p>
          )}
          {refusal?.pricing && target !== undefined && <MovePricingRefusal keys={refusal.pricing} product={product} target={target} />}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className="pointer-coarse:h-11" disabled={!online || busy || target === undefined} aria-busy={busy || undefined}>
              {busy ? "Saving…" : "Change category"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
