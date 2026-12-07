import { z } from "zod";

import type { PriceBlock, StepPrice, StepPriceBody, Unit } from "@/lib/api/schema-types";

import { measureName, sourceWords, type Measure, type PriceContext } from "./words";

export type BlockKind = PriceBlock["kind"];

/** The blocks a price can be built from, in the order the Add menu offers them. */
export const ADDABLE: BlockKind[] = ["material", "machine_time", "labour", "per_measure", "fixed", "setup", "batch"];

export const BLOCK_LABEL: Record<BlockKind, string> = {
  material: "Material",
  machine_time: "Machine time",
  labour: "Labour",
  per_measure: "Rate per measure",
  fixed: "Fixed per piece",
  setup: "Setup per run",
  batch: "Batch",
};

export const MAX_BLOCKS = 10;
const MAX_BATCH_SIZE = 10_000;

/** What the editor holds while someone types: the API's own block shape, every amount and percent a string as typed. */
export interface EditorState {
  /** The material the price is for; null for the step's default. */
  materialId: string | null;
  failurePercent: string;
  blocks: PriceBlock[];
}

/** A saved price to edit, or a new one: no blocks and no failure allowance. */
export function editorStateOf(price: StepPrice | null): EditorState {
  if (!price) return { materialId: null, failurePercent: "0", blocks: [] };
  return { materialId: price.material_id, failurePercent: price.failure_percent, blocks: structuredClone(price.blocks) };
}

/** A new block with every field empty, the order's material as its source and charged by weight. */
export function newBlock(kind: BlockKind): PriceBlock {
  switch (kind) {
    case "material":
      return { kind, source: { configuration: true }, basis: "weight", loss_percent: "" };
    case "machine_time":
    case "labour":
      return { kind, base_minutes: "", hourly_rate: "" };
    case "per_measure":
      return { kind, measure: "surface_area", unit: "", rate: "" };
    case "fixed":
    case "setup":
      return { kind, amount: "" };
    case "batch":
      return { kind, size: 1, cost_per_batch: "" };
  }
}

/** Whether the Add menu offers a kind: setup and batch once, and 10 blocks at most. */
export function canAdd(state: EditorState, kind: BlockKind): boolean {
  if (state.blocks.length >= MAX_BLOCKS) return false;
  return !((kind === "setup" || kind === "batch") && state.blocks.some((block) => block.kind === kind));
}

type Dimension = Unit["dimension"];

/** The dimension a measure's value has; `resolution` has none a price can use. */
const MEASURE_DIMENSION: Record<Measure, Dimension | null> = {
  width: "length",
  height: "length",
  bounding_box_x: "length",
  bounding_box_y: "length",
  bounding_box_z: "length",
  surface_area: "area",
  volume: "volume",
  page_count: "count",
  resolution: null,
};

/** The measures a price can use, as the picker lists them. */
export const PRICEABLE_MEASURES: Measure[] = [
  "width",
  "height",
  "bounding_box_x",
  "bounding_box_y",
  "bounding_box_z",
  "surface_area",
  "volume",
  "page_count",
];

export const DIMENSION_WORDS: Record<Dimension, string> = {
  length: "length",
  area: "area",
  volume: "volume",
  mass: "weight",
  count: "count",
};

/** The units a measure's value can be written in. */
export function unitsFor(measure: Measure, units: Unit[]): Unit[] {
  const dimension = MEASURE_DIMENSION[measure];
  return dimension ? units.filter((unit) => unit.dimension === dimension) : [];
}

function unitKept(key: string, measure: Measure, units: Unit[]): string {
  return unitsFor(measure, units).some((unit) => unit.key === key) ? key : "";
}

/** The block with another measure; its unit is cleared when it is not a unit of the new measure's dimension. */
export function withMeasure(block: PriceBlock, measure: Measure, units: Unit[]): PriceBlock {
  if (block.kind === "per_measure") return { ...block, measure, unit: unitKept(block.unit, measure, units) };
  if ((block.kind === "machine_time" || block.kind === "labour") && block.per) {
    return { ...block, per: { ...block.per, measure, unit: unitKept(block.per.unit, measure, units) } };
  }
  return block;
}

/** The body `PUT` takes: the material is left out for the step's default. */
export function priceBody(state: EditorState): StepPriceBody {
  return {
    ...(state.materialId ? { material_id: state.materialId } : {}),
    failure_percent: state.failurePercent,
    blocks: structuredClone(state.blocks),
  };
}

/** One problem with one field: the block it is on (null for the price itself), the field and the words. */
export interface FieldError {
  block: number | null;
  field: string;
  text: string;
}

// erp-api's patterns (`src/modules/pricing/decimals.ts`).
const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;
const PERCENT = /^-?\d{1,4}(\.\d{1,4})?$/;

const AMOUNT_WORDS = "Use digits and a dot, with at most 6 decimals, like 0.85";

/** An amount as erp-api takes it: digits and a dot, at most 6 decimals. Also checks the Workspace defaults' overhead. */
export const amountSchema = z.string().min(1, "Enter a number").regex(AMOUNT, AMOUNT_WORDS);

/** A percent from 0 to `max`, compared as digits so no percent passes through a float. */
function percentWithin(value: string, max: number): boolean {
  if (value.startsWith("-") && /[1-9]/.test(value)) return false;
  const [whole = "", fraction = ""] = value.replace(/^-/, "").split(".");
  const units = BigInt(whole);
  const limit = BigInt(max);
  return units < limit || (units === limit && !/[1-9]/.test(fraction));
}

/** A percent from 0 to `max`. Also checks the Workspace defaults' margin. */
export const percentSchema = (max: number) =>
  z
    .string()
    .min(1, "Enter a number")
    .regex(PERCENT, "Use digits and a dot, with at most 4 decimals, like 5")
    .refine((value) => !PERCENT.test(value) || percentWithin(value, max), `Use a number from 0 to ${max}`);

const SIZE_WORDS = `Use a whole number from 1 to ${MAX_BATCH_SIZE}`;
const sizeSchema = z.number({ error: SIZE_WORDS }).int(SIZE_WORDS).min(1, SIZE_WORDS).max(MAX_BATCH_SIZE, SIZE_WORDS);

function issueOf(schema: z.ZodType, value: unknown): string | null {
  const result = schema.safeParse(value);
  return result.success ? null : (result.error.issues[0]?.message ?? "Check this value");
}

const FAILURE_PERCENT = percentSchema(100);
const LOSS_PERCENT = percentSchema(100);

function checkBlock(block: PriceBlock, index: number): FieldError[] {
  const errors: FieldError[] = [];
  const check = (field: string, schema: z.ZodType, value: unknown) => {
    const text = issueOf(schema, value);
    if (text) errors.push({ block: index, field, text });
  };
  const needs = (field: string, value: string, text: string) => {
    if (value === "") errors.push({ block: index, field, text });
  };
  const sourceNeeds = (field: string, source: { configuration: true } | { material_id: string }) => {
    if ("material_id" in source) needs(field, source.material_id, "Pick a material");
  };
  switch (block.kind) {
    case "material":
      sourceNeeds("source", block.source);
      check("loss_percent", LOSS_PERCENT, block.loss_percent);
      break;
    case "machine_time":
    case "labour":
      check("base_minutes", amountSchema, block.base_minutes);
      if (block.per) {
        check("per.minutes", amountSchema, block.per.minutes);
        needs("per.unit", block.per.unit, "Pick a unit");
      }
      check("hourly_rate", amountSchema, block.hourly_rate);
      break;
    case "per_measure":
      needs("unit", block.unit, "Pick a unit");
      check("rate", amountSchema, block.rate);
      break;
    case "fixed":
    case "setup":
      check("amount", amountSchema, block.amount);
      break;
    case "batch":
      check("size", sizeSchema, block.size);
      check("cost_per_batch", amountSchema, block.cost_per_batch);
      if (block.material) {
        sourceNeeds("material.source", block.material.source);
        check("material.amount", amountSchema, block.material.amount);
        needs("material.unit", block.material.unit, "Pick a unit");
      }
      break;
  }
  return errors;
}

/**
 * What a schema can check before saving: amounts and percents in erp-api's patterns and ranges, the number of blocks,
 * one setup and one batch at most, a batch's size, and the fields that must be picked. Everything else is erp-api's to refuse.
 */
export function checkState(state: EditorState): FieldError[] {
  const errors: FieldError[] = [];
  const price = (field: string, text: string) => errors.push({ block: null, field, text });
  if (state.blocks.length === 0) price("blocks", "Add at least one block");
  if (state.blocks.length > MAX_BLOCKS) price("blocks", `A price has at most ${MAX_BLOCKS} blocks`);
  if (state.blocks.filter((block) => block.kind === "setup").length > 1) price("blocks", "A price has at most one setup block");
  if (state.blocks.filter((block) => block.kind === "batch").length > 1) price("blocks", "A price has at most one batch block");
  const failure = issueOf(FAILURE_PERCENT, state.failurePercent);
  if (failure) price("failure_percent", failure);
  state.blocks.forEach((block, index) => errors.push(...checkBlock(block, index)));
  return errors;
}

/** The material a block names that erp-api checks on save, if any. */
function namedSource(block: PriceBlock | null) {
  if (block?.kind === "material") return block.source;
  if (block?.kind === "batch") return block.material?.source ?? null;
  return null;
}

/** The measure a block charges by, for the "wrong dimension" words. */
function measureOf(block: PriceBlock | null): Measure | null {
  if (block?.kind === "per_measure") return block.measure;
  if ((block?.kind === "machine_time" || block?.kind === "labour") && block.per) return block.per.measure;
  return null;
}

/**
 * One of erp-api's refusal codes for a field of `block`, in AMI's words. A code AMI doesn't know, or a block it can't
 * say more about, keeps erp-api's `message`.
 */
export function refusalText(code: string, block: PriceBlock | null, context: PriceContext, message = ""): string {
  const source = namedSource(block);
  const words = source ? sourceWords(source, context) : null;
  const material = words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
  switch (code) {
    case "density_missing": {
      if (!block || !material) return message;
      const byVolume =
        block.kind === "material" ? block.basis === "volume" : block.kind === "batch" && context.units.get(block.material?.unit ?? "")?.dimension === "volume";
      return `${material} has no density, so it can't be charged by ${byVolume ? "volume" : "weight"}`;
    }
    case "unit_wrong_dimension": {
      if (block?.kind === "batch") return "Pick a unit of weight or volume";
      const measure = measureOf(block);
      const dimension = measure ? MEASURE_DIMENSION[measure] : null;
      if (!measure || !dimension) return message;
      return `That unit can't measure ${measureName(measure)}. Pick a unit of ${DIMENSION_WORDS[dimension]}`;
    }
    case "unit_unknown":
      return "This unit no longer exists. Pick another";
    case "measure_not_priced":
      return "This measure can't be priced. Pick another";
    case "unit_mismatch":
      return material ? `${material} is priced in a unit that can't be charged this way` : message;
    case "material_not_found":
      return "This material no longer exists. Pick another";
    default:
      return message;
  }
}

const BLOCK_PATH = /^blocks\.(\d+)(?:\.(.+))?$/;

/** A path inside a block as the editor names its field: the material's id sits on `source`. */
function fieldOf(rest: string): string {
  return rest.replace(/source\.material_id$/, "source");
}

/**
 * Puts each refusal of `PUT` on the block and field its path names, in AMI's words. A path that names no block the
 * price has any more (someone else's edit, a block removed here), or no block at all, goes to `top` with erp-api's message.
 */
export function placeRefusals(
  errors: { path: string; code: string; message: string }[],
  state: EditorState,
  context: PriceContext,
): { placed: FieldError[]; top: string[] } {
  const placed: FieldError[] = [];
  const top: string[] = [];
  for (const error of errors) {
    const match = BLOCK_PATH.exec(error.path);
    const index = match ? Number(match[1]) : -1;
    const block = state.blocks[index];
    if (!match || match[2] === undefined || !block) {
      top.push(error.message);
      continue;
    }
    placed.push({ block: index, field: fieldOf(match[2]), text: refusalText(error.code, block, context, error.message) });
  }
  return { placed, top };
}
