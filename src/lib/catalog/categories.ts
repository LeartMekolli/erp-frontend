import type { MeasureType } from "@/lib/api/schema-types";
import { measureName } from "@/lib/pricing/words";
import { orList, pricingRefusalText } from "@/lib/workflows/words";

import { measureWords } from "./words";

/** The measures of a 3D model, in the order a checklist offers them. */
const MODEL_MEASURES: readonly MeasureType[] = ["volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z"];

/** The measures a category's checklist offers: the 3D ones, then any other the category already needs (erp-api may hold one set elsewhere). */
export function measureChoices(current: readonly MeasureType[]): MeasureType[] {
  return [...new Set([...MODEL_MEASURES, ...current])];
}

/** Puts measures in the order the checklist shows them, so two lists with the same measures compare equal. */
export function orderedMeasures(measures: readonly MeasureType[]): MeasureType[] {
  const order = measureChoices(measures);
  return [...new Set(measures)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/** What a category's design files must have, as words: "Volume, Surface area", or "None". */
export function measuresText(measures: readonly MeasureType[]): string {
  return measures.length === 0 ? "None" : orderedMeasures(measures).map(measureWords).join(", ");
}

/**
 * Why a category can't ask for more: the ready-made products whose model lacks the measure just added (a 409 `measure_missing`).
 * One product reads as a sentence; several as a sentence that ends in a colon, with `names` to list under it.
 */
export function measureMissingText(products: { name: string }[], added: readonly MeasureType[]): { text: string; names: string[] } {
  const what = added.length === 0 ? "that measure" : orList(added.map(measureName));
  const it = added.length > 1 ? "they" : "it";
  if (products.length === 1) return { text: `${products[0]!.name}'s model has no ${what}, so ${it} can't be required.`, names: [] };
  if (products.length === 0) return { text: `Some models have no ${what}, so ${it} can't be required.`, names: [] };
  return { text: `These products' models have no ${what}, so ${it} can't be required:`, names: products.map((product) => product.name) };
}

/**
 * The 403 of a workflow change that alters what customers are charged, with the steps' names. erp-api names them by key, and
 * a changed priced step can sit in the workflow the category leaves or the one it goes to, so both workflows' steps are looked in.
 * A key found in neither reads "a priced step": a key is never shown.
 */
export function workflowRefusalText(stepKeys: string[], steps: { key: string; name: string }[]): string {
  const names = [...new Set(stepKeys.map((key) => steps.find((step) => step.key === key)?.name ?? "a priced step"))];
  // The names are already resolved, so none is left for the workflow page's own fallback to a key.
  return pricingRefusalText(names, []);
}
