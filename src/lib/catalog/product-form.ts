import type { Product, ProductOptionsBody, ProductPartsBody, ProductSizing } from "@/lib/api/schema-types";

import { compareDecimal, decimalProblem } from "./decimal";

/** The fields' problems, each in words, by a path like erp-api's (`min`, `sizes.0.key`, `groups.1.value_ids`, `parts.0.size`). */
export type FormProblems = Record<string, string>;

/**
 * How a product is sized as the form holds it, all as the text typed: a scale stays a string from erp-api to the field
 * and back. A named size's `key` is its label today; the label stays read from one place (`sizingText`).
 */
export type SizingDraft =
  | { mode: "none" }
  | { mode: "range"; min: string; max: string }
  | { mode: "named"; sizes: { key: string; scale: string }[] };

const SIZE_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const KEY_FORMAT = "Letters, digits, _ and -, such as S or XL.";
const KEY_REPEATED = "Each size needs its own name.";
const MAX_SIZES = 20;
const MAX_GROUPS = 50;
const MAX_VALUES = 200;
const MAX_PARTS = 20;

/** A product's sizing as form fields; named sizes are copied, so the form never changes the product it came from. */
export function sizingDraftOf(sizing: ProductSizing): SizingDraft {
  switch (sizing.mode) {
    case "none":
      return { mode: "none" };
    case "range":
      return { mode: "range", min: sizing.min, max: sizing.max };
    case "named":
      return { mode: "named", sizes: sizing.sizes.map((size) => ({ key: size.key, scale: size.scale })) };
  }
}

/**
 * Why the sizing can't be sent, checked as erp-api checks it, by field. A range's smallest scale must be below its largest
 * (the problem is on `max`, as erp-api puts it). Named sizes are 1 to 20, each with a name of letters, digits, `_` and `-`,
 * no name twice (`sizes` holds the count and repeat problems).
 */
export function sizingProblems(draft: SizingDraft): FormProblems {
  const problems: FormProblems = {};
  if (draft.mode === "none") return problems;

  if (draft.mode === "range") {
    const min = draft.min.trim();
    const max = draft.max.trim();
    const minProblem = decimalProblem("scale", min);
    const maxProblem = decimalProblem("scale", max);
    if (minProblem) problems.min = minProblem;
    if (maxProblem) problems.max = maxProblem;
    if (!minProblem && !maxProblem && compareDecimal(min, max) >= 0) problems.max = "Must be more than the smallest size.";
    return problems;
  }

  draft.sizes.forEach((size, index) => {
    if (!SIZE_KEY.test(size.key.trim())) problems[`sizes.${index}.key`] = KEY_FORMAT;
    const scaleProblem = decimalProblem("scale", size.scale.trim());
    if (scaleProblem) problems[`sizes.${index}.scale`] = scaleProblem;
  });
  if (draft.sizes.length < 1) problems.sizes = "Add at least one size.";
  else if (draft.sizes.length > MAX_SIZES) problems.sizes = `A product has at most ${MAX_SIZES} sizes.`;
  else if (new Set(draft.sizes.map((size) => size.key.trim())).size !== draft.sizes.length) problems.sizes = KEY_REPEATED;
  return problems;
}

/** What `sizing` takes in `POST` and `PATCH /catalog/products`. Send it only when `sizingProblems` is empty. */
export function sizingBody(draft: SizingDraft): ProductSizing {
  switch (draft.mode) {
    case "none":
      return { mode: "none" };
    case "range":
      return { mode: "range", min: draft.min.trim(), max: draft.max.trim() };
    case "named":
      return { mode: "named", sizes: draft.sizes.map((size) => ({ key: size.key.trim(), scale: size.scale.trim() })) };
  }
}

/** One option group a product offers, as the form holds it: the values ticked, and which of them is chosen to begin with. */
export interface OptionRow {
  groupId: string;
  required: boolean;
  valueIds: string[];
  defaultValueId: string | null;
}

/** The product's option groups as rows, in the order erp-api gives. */
export function optionRowsOf(product: Pick<Product, "options">): OptionRow[] {
  return product.options.map((option) => ({
    groupId: option.group_id,
    required: option.required,
    valueIds: [...option.value_ids],
    defaultValueId: option.default_value_id,
  }));
}

/**
 * Why the option rows can't be sent, by `groups.N.value_ids` and `groups.N.default_value_id`; `groups` holds the count and
 * repeat problems. Each group needs a value ticked, and its default, when it has one, must be ticked.
 */
export function optionProblems(rows: readonly OptionRow[]): FormProblems {
  const problems: FormProblems = {};
  rows.forEach((row, index) => {
    if (row.valueIds.length < 1) problems[`groups.${index}.value_ids`] = "Tick at least one value.";
    else if (row.valueIds.length > MAX_VALUES) problems[`groups.${index}.value_ids`] = `A group offers at most ${MAX_VALUES} values.`;
    if (row.defaultValueId !== null && !row.valueIds.includes(row.defaultValueId)) {
      problems[`groups.${index}.default_value_id`] = "The default must be one of the ticked values.";
    }
  });
  if (rows.length > MAX_GROUPS) problems.groups = `A product offers at most ${MAX_GROUPS} option groups.`;
  else if (new Set(rows.map((row) => row.groupId)).size !== rows.length) problems.groups = "Each option group can be added once.";
  return problems;
}

/** What `PUT /catalog/products/{id}/options` takes: the rows in order, with no `default_value_id` where there is none. */
export function optionsBody(rows: readonly OptionRow[]): ProductOptionsBody {
  return {
    groups: rows.map((row) => ({
      group_id: row.groupId,
      required: row.required,
      value_ids: [...row.valueIds],
      ...(row.defaultValueId !== null ? { default_value_id: row.defaultValueId } : {}),
    })),
  };
}

/**
 * One part of an assembly as the form holds it. `size` is a named size's name, or a scale as typed, by what the part's own
 * sizing offers; null leaves the size out (the part's natural size).
 */
export interface PartRow {
  productId: string;
  quantity: string;
  size: string | null;
}

/** The assembly's parts as rows, in the order erp-api gives. */
export function partRowsOf(product: Pick<Product, "parts">): PartRow[] {
  return product.parts.map((part) => ({
    productId: part.product.id,
    quantity: String(part.quantity),
    size: part.size === null ? null : "scale" in part.size ? part.size.scale : part.size.named,
  }));
}

const QUANTITY = /^[1-9]\d{0,2}$/;
const QUANTITY_PROBLEM = "A whole number from 1 to 100.";

const isQuantity = (text: string) => QUANTITY.test(text) && Number(text) <= 100;

/**
 * Why the part rows can't be sent, by `parts.N.quantity` and `parts.N.size`; `parts` holds the count and repeat problems.
 * A size, when set, must be one the part offers: a named size it has, or a scale inside its range. A part with no sizing
 * takes none. `products` are the products the rows point at, which tell what each offers.
 */
export function partProblems(rows: readonly PartRow[], products: readonly Product[]): FormProblems {
  const problems: FormProblems = {};
  rows.forEach((row, index) => {
    if (!isQuantity(row.quantity.trim())) problems[`parts.${index}.quantity`] = QUANTITY_PROBLEM;
    const sizing = products.find((one) => one.id === row.productId)?.sizing;
    const size = row.size?.trim() ?? null;
    if (sizing === undefined) return;
    const at = `parts.${index}.size`;
    if (sizing.mode === "none") {
      if (size !== null) problems[at] = "This product comes in one size.";
    } else if (sizing.mode === "named") {
      if (size !== null && !sizing.sizes.some((one) => one.key === size)) problems[at] = `Pick one of ${sizing.sizes.map((one) => one.key).join(", ")}.`;
    } else {
      const range = `a scale from ${sizing.min} to ${sizing.max}`;
      if (size === null) {
        if (compareDecimal("1", sizing.min) < 0 || compareDecimal("1", sizing.max) > 0) problems[at] = `Pick ${range}.`;
      } else if (decimalProblem("scale", size) !== null || compareDecimal(size, sizing.min) < 0 || compareDecimal(size, sizing.max) > 0) {
        problems[at] = `Use ${range}.`;
      }
    }
  });
  if (rows.length < 1) problems.parts = "Add at least one part.";
  else if (rows.length > MAX_PARTS) problems.parts = `An assembly has at most ${MAX_PARTS} parts.`;
  else if (new Set(rows.map((row) => row.productId)).size !== rows.length) problems.parts = "Each product can be a part once.";
  return problems;
}

/**
 * What `PUT /catalog/products/{id}/parts` takes. A part's size goes as `{ named }` or `{ scale }` by that part's own sizing,
 * and is left out when it has none or no size is set.
 */
export function partsBody(rows: readonly PartRow[], products: readonly Product[]): ProductPartsBody {
  return {
    parts: rows.map((row) => {
      const sizing = products.find((one) => one.id === row.productId)?.sizing;
      const size = row.size?.trim() ?? null;
      const part = { product_id: row.productId, quantity: Number(row.quantity.trim()) };
      if (size === null || sizing === undefined || sizing.mode === "none") return part;
      return { ...part, size: sizing.mode === "named" ? { named: size } : { scale: size } };
    }),
  };
}
