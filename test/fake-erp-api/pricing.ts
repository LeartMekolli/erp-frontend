/**
 * The fake erp-api's pricing: the step types as the pricing side sees them, each step's prices, and the workspace's pricing
 * profile. It keeps the rules the Pricing screens depend on (erp-api `src/modules/pricing/`: `step-types.service.ts`,
 * `step-prices.service.ts`, `blocks.ts`, `decimals.ts`, `pricing-response.ts`):
 *
 * - a step type is priced when it has a quote group, and unpricing one that has a price is a 409 with no `code`;
 * - a price is created or replaced for a material or, with no `material_id`, as the step's default; a not-priced step is a
 *   400 `step_not_priced`; blocks that can't be used are a 400 `step_price_invalid` with one error per field and its `code`;
 * - amounts and percents are strings with the digits erp-api allows, and come back as written;
 * - before the profile is first set it is 0, 0 and 4 hours.
 *
 * Step types are the workflows store's own records (`workflows.stepTypeRecords()`), so pricing one here shows on
 * `/workflow/step-types` too. `PATCH` takes only `summary_group`: the fake has no use for renaming or moving one here.
 */

import type { paths } from "../../src/lib/api/schema-types";

import type { CatalogItemsStore, MaterialItem, UnitItem } from "./catalog-items";
import { materialId } from "./catalog-items";
import type { Answer, FieldError } from "./orders";
import { uuid } from "./orders-seed";
import type { QuoteGroup, StepTypeRecord } from "./workflows";

type StepTypesPage = paths["/pricing/step-types"]["get"]["responses"][200]["content"]["application/json"];
export type PricingStepType = StepTypesPage["data"][number];
type StepPricesPage = paths["/pricing/step-types/{id}/prices"]["get"]["responses"][200]["content"]["application/json"];
export type StepPrice = StepPricesPage["data"][number];
export type PriceBlock = StepPrice["blocks"][number];
export type PricingProfile = paths["/pricing/profile"]["get"]["responses"][200]["content"]["application/json"];
/** What `PATCH /pricing/step-types/{id}` answers: a step type without its price counts. */
export type StepTypeView = Omit<PricingStepType, "has_default_price" | "material_price_count">;

/** A `step_price_invalid` entry: the field, erp-api's code for what is wrong there, and the words (`pricing-response.ts:62-84`). */
export interface PriceProblem extends FieldError {
  code: "unit_unknown" | "unit_wrong_dimension" | "measure_not_priced" | "unit_mismatch" | "density_missing" | "material_not_found";
}

interface PriceRecord {
  id: string;
  stepTypeId: string;
  materialId: string | null;
  failurePercent: string;
  blocks: PriceBlock[];
}

const GROUPS: readonly QuoteGroup[] = ["material", "making", "finishing"];
/** `MEASURE_TYPES` (`files/measurers.ts:5-15`). */
const MEASURES = ["width", "height", "resolution", "page_count", "volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z"] as const;
type Measure = (typeof MEASURES)[number];
/** The dimension each measure is in; `resolution` has none a price can use (`blocks.ts:14-24`). */
const MEASURE_DIMENSION: Record<Measure, UnitItem["dimension"] | null> = {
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
const BASES = ["weight", "volume", "piece"] as const;
type Basis = (typeof BASES)[number];
const BASIS_DIMENSION: Record<Basis, UnitItem["dimension"]> = { weight: "mass", volume: "volume", piece: "count" };

const NOT_A_UNIT_OF: Record<UnitItem["dimension"], string> = {
  length: "Not a unit of length.",
  area: "Not a unit of area.",
  volume: "Not a unit of volume.",
  mass: "Not a unit of weight.",
  count: "Not a unit for counting.",
};

/** `amountSchema` and `percentSchema` (`pricing/decimals.ts:5-6`). */
const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;
const PERCENT = /^-?\d{1,4}(\.\d{1,4})?$/;
const AMOUNT_MESSAGE = "must be a decimal with at most 6 places, such as 0.85";
const PERCENT_MESSAGE = "must be a percentage with at most 4 places, such as 8";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPECTED_STRING = "Invalid input: expected string";

/** The order step types come in (`position`, then `key`). A step type made later, in a workflow, goes last. */
const POSITIONS: Readonly<Record<string, number>> = { print: 10, finish: 20, polishing: 30, final_qc: 40, packing: 50 };
const LATER = 1000;

const priceId = (n: number) => uuid("f2f2f2f2", n);

/**
 * The seeded prices: Print has a default (its material by weight plus machine time and a setup), Polishing has a default
 * (labour), and Finish has only Silver 925's own price, so it has no default: a quote through it for any other material is refused.
 */
function seedPrices(types: readonly StepTypeRecord[]): PriceRecord[] {
  const id = (key: string) => types.find((type) => type.key === key)?.id;
  const seeded: (PriceRecord | null)[] = [
    id("print")
      ? {
          id: priceId(1),
          stepTypeId: id("print")!,
          materialId: null,
          failurePercent: "2",
          blocks: [
            { kind: "material", source: { configuration: true }, basis: "weight", loss_percent: "5" },
            { kind: "machine_time", base_minutes: "10", per: { measure: "volume", unit: "cm3", minutes: "0.5" }, hourly_rate: "12" },
            { kind: "setup", amount: "15.00" },
          ],
        }
      : null,
    id("polishing")
      ? {
          id: priceId(2),
          stepTypeId: id("polishing")!,
          materialId: null,
          failurePercent: "0",
          blocks: [{ kind: "labour", base_minutes: "12", hourly_rate: "30" }],
        }
      : null,
    id("finish")
      ? {
          id: priceId(3),
          stepTypeId: id("finish")!,
          materialId: materialId(1),
          failurePercent: "1.5",
          blocks: [{ kind: "material", source: { configuration: true }, basis: "weight", loss_percent: "3" }, { kind: "fixed", amount: "2.50" }],
        }
      : null,
  ];
  return seeded.filter((price): price is PriceRecord => price !== null);
}

/** A decimal as erp-api writes it back (`Decimal.toFixed()`): no leading zeros, no trailing zeros after the point. */
function plainDecimal(value: string): string {
  const trimmed = value.replace(/^(-?)0+(?=\d)/, "$1");
  return trimmed.includes(".") ? trimmed.replace(/\.?0+$/, "") : trimmed;
}

const invalid = (errors: FieldError[]): Answer<never> => ({ ok: false, status: 400, errors });
const notFound = (detail: string): Answer<never> => ({ ok: false, status: 404, detail });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Keys a strict object doesn't have, as one issue on the object itself. */
function strictKeys(body: Record<string, unknown>, allowed: readonly string[], at: string, add: (path: string, message: string) => void): void {
  const extra = Object.keys(body).filter((key) => !allowed.includes(key));
  if (extra.length > 0) add(at, `Unrecognized key${extra.length > 1 ? "s" : ""}: ${extra.map((key) => `"${key}"`).join(", ")}`);
}

/** A string that is an amount, or the issue `amountSchema` gives. */
function checkAmount(value: unknown, path: string, add: (path: string, message: string) => void): void {
  if (typeof value !== "string") add(path, EXPECTED_STRING);
  else if (!AMOUNT.test(value)) add(path, AMOUNT_MESSAGE);
}

/** A percent from `min` to `max` (`percentSchema`): the format first, then the range, never both. */
function checkPercent(value: unknown, min: number, max: number, path: string, add: (path: string, message: string) => void): void {
  if (typeof value !== "string") add(path, EXPECTED_STRING);
  else if (!PERCENT.test(value)) add(path, PERCENT_MESSAGE);
  else if (Number(value) < min || Number(value) > max) add(path, `must be from ${min} to ${max}`);
}

/** A catalog unit key: a string of 1 to 32 characters (`blocks.ts:30`). */
function checkUnitKey(value: unknown, path: string, add: (path: string, message: string) => void): void {
  if (typeof value !== "string") add(path, EXPECTED_STRING);
  else if (value.length < 1) add(path, "Too small: expected string to have >=1 characters");
  else if (value.length > 32) add(path, "Too big: expected string to have <=32 characters");
}

function checkMeasure(value: unknown, path: string, add: (path: string, message: string) => void): void {
  if (typeof value !== "string" || !(MEASURES as readonly string[]).includes(value)) {
    add(path, `Invalid option: expected one of ${MEASURES.map((measure) => `"${measure}"`).join("|")}`);
  }
}

/** A material source: the configuration's, or one named by id (`blocks.ts:28-31`). */
function checkSource(value: unknown, path: string, add: (path: string, message: string) => void): void {
  const keys = isObject(value) ? Object.keys(value) : [];
  const configuration = keys.length === 1 && isObject(value) && value.configuration === true;
  const named = keys.length === 1 && isObject(value) && typeof value.material_id === "string" && UUID.test(value.material_id);
  if (!configuration && !named) add(path, "Invalid input");
}

function checkPer(value: unknown, path: string, add: (path: string, message: string) => void): void {
  if (!isObject(value)) return add(path, "Invalid input: expected object");
  strictKeys(value, ["measure", "unit", "minutes"], path, add);
  checkMeasure(value.measure, `${path}.measure`, add);
  checkUnitKey(value.unit, `${path}.unit`, add);
  checkAmount(value.minutes, `${path}.minutes`, add);
}

/** One block's own fields, as `blockSchema` has them (`blocks.ts:42-69`). */
function checkBlock(block: unknown, at: string, add: (path: string, message: string) => void): void {
  if (!isObject(block)) return add(at, "Invalid input: expected object");
  switch (block.kind) {
    case "material":
      strictKeys(block, ["kind", "source", "basis", "loss_percent"], at, add);
      checkSource(block.source, `${at}.source`, add);
      if (typeof block.basis !== "string" || !(BASES as readonly string[]).includes(block.basis)) {
        add(`${at}.basis`, `Invalid option: expected one of ${BASES.map((basis) => `"${basis}"`).join("|")}`);
      }
      checkPercent(block.loss_percent, 0, 100, `${at}.loss_percent`, add);
      return;
    case "machine_time":
    case "labour":
      strictKeys(block, ["kind", "base_minutes", "per", "hourly_rate"], at, add);
      checkAmount(block.base_minutes, `${at}.base_minutes`, add);
      if (block.per !== undefined) checkPer(block.per, `${at}.per`, add);
      checkAmount(block.hourly_rate, `${at}.hourly_rate`, add);
      return;
    case "per_measure":
      strictKeys(block, ["kind", "measure", "unit", "rate"], at, add);
      checkMeasure(block.measure, `${at}.measure`, add);
      checkUnitKey(block.unit, `${at}.unit`, add);
      checkAmount(block.rate, `${at}.rate`, add);
      return;
    case "fixed":
    case "setup":
      strictKeys(block, ["kind", "amount"], at, add);
      checkAmount(block.amount, `${at}.amount`, add);
      return;
    case "batch": {
      strictKeys(block, ["kind", "size", "cost_per_batch", "material"], at, add);
      const { size } = block;
      if (typeof size !== "number") add(`${at}.size`, "Invalid input: expected number");
      else if (!Number.isInteger(size)) add(`${at}.size`, "Invalid input: expected int");
      else if (size < 1) add(`${at}.size`, "Too small: expected number to be >=1");
      else if (size > 10_000) add(`${at}.size`, "Too big: expected number to be <=10000");
      checkAmount(block.cost_per_batch, `${at}.cost_per_batch`, add);
      if (block.material !== undefined) {
        const lost = block.material;
        if (!isObject(lost)) return add(`${at}.material`, "Invalid input: expected object");
        strictKeys(lost, ["source", "amount", "unit"], `${at}.material`, add);
        checkSource(lost.source, `${at}.material.source`, add);
        checkAmount(lost.amount, `${at}.material.amount`, add);
        checkUnitKey(lost.unit, `${at}.material.unit`, add);
      }
      return;
    }
    default:
      add(`${at}.kind`, "Invalid input");
  }
}

/** What `stepPriceSchema` refuses on its own (`step-prices.service.ts:34-38`, `blocks.ts:73-79`). */
function readPrice(raw: unknown, errors: FieldError[]): { materialId: string | null; failurePercent: string; blocks: PriceBlock[] } | null {
  const add = (path: string, message: string) => errors.push({ path, message });
  if (!isObject(raw)) {
    add("", "Invalid input: expected object");
    return null;
  }
  if (raw.material_id !== undefined) {
    if (typeof raw.material_id !== "string") add("material_id", EXPECTED_STRING);
    else if (!UUID.test(raw.material_id)) add("material_id", "Invalid UUID");
  }
  checkPercent(raw.failure_percent, 0, 100, "failure_percent", add);
  const before = errors.length;
  if (!Array.isArray(raw.blocks)) add("blocks", "Invalid input: expected array");
  else {
    if (raw.blocks.length < 1) add("blocks", "Too small: expected array to have >=1 items");
    if (raw.blocks.length > 10) add("blocks", "Too big: expected array to have <=10 items");
    raw.blocks.forEach((block, index) => checkBlock(block, `blocks.${index}`, add));
    // As Zod does, the two refinements run only when nothing in the array was refused.
    if (errors.length === before) {
      const kinds = (raw.blocks as { kind: string }[]).map((block) => block.kind);
      if (kinds.filter((kind) => kind === "setup").length > 1) add("blocks", "at most one setup block");
      if (kinds.filter((kind) => kind === "batch").length > 1) add("blocks", "at most one batch block");
    }
  }
  if (errors.length > 0) return null;
  return {
    materialId: typeof raw.material_id === "string" ? raw.material_id : null,
    failurePercent: raw.failure_percent as string,
    blocks: structuredClone(raw.blocks as PriceBlock[]),
  };
}

/** `pricingProfileSchema` (`step-types.service.ts:42-46`). */
function readProfile(raw: unknown, errors: FieldError[]): PricingProfile | null {
  const add = (path: string, message: string) => errors.push({ path, message });
  if (!isObject(raw)) {
    add("", "Invalid input: expected object");
    return null;
  }
  checkPercent(raw.margin_percent, 0, 1000, "margin_percent", add);
  checkAmount(raw.overhead_per_piece, "overhead_per_piece", add);
  const hours = raw.quote_valid_hours;
  if (typeof hours !== "number") add("quote_valid_hours", "Invalid input: expected number");
  else if (!Number.isInteger(hours)) add("quote_valid_hours", "Invalid input: expected int");
  else if (hours < 1) add("quote_valid_hours", "Too small: expected number to be >=1");
  else if (hours > 720) add("quote_valid_hours", "Too big: expected number to be <=720");
  if (errors.length > 0) return null;
  return {
    margin_percent: plainDecimal(raw.margin_percent as string),
    overhead_per_piece: plainDecimal(raw.overhead_per_piece as string),
    quote_valid_hours: hours as number,
  };
}

/** What a material needs to be charged a way, as `materialFit` has it (`step-cost.ts:59-77`): the code it is refused with, or null. */
function materialFit(material: { pricedDimension: UnitItem["dimension"]; hasDensity: boolean }, need: Basis | UnitItem): "unit_mismatch" | "density_missing" | null {
  if (typeof need === "string") {
    if (material.pricedDimension !== BASIS_DIMENSION[need]) return "unit_mismatch";
    return need === "weight" && !material.hasDensity ? "density_missing" : null;
  }
  if (need.dimension === material.pricedDimension) return null;
  if ([need.dimension, material.pricedDimension].every((dimension) => dimension === "mass" || dimension === "volume")) {
    return material.hasDensity ? null : "density_missing";
  }
  return "unit_mismatch";
}

/**
 * The fake workspace's pricing. `stepTypes` gives the records the workflows store keeps, which this store prices in place;
 * `catalog` gives the materials and units a price is checked against.
 */
export function createPricingStore(stepTypes: () => StepTypeRecord[], catalog: CatalogItemsStore) {
  const prices: PriceRecord[] = seedPrices(stepTypes());
  let profile: PricingProfile = { margin_percent: "0", overhead_per_piece: "0", quote_valid_hours: 4 };

  const units = (): UnitItem[] => {
    const answer = catalog.units();
    return answer.ok ? answer.body.data : [];
  };

  /** A path id as `z.uuid()` reads it: anything else is a 400 on `id`. */
  const badId = (id: string): Answer<never> | null => (UUID.test(id) ? null : invalid([{ path: "id", message: "Invalid UUID" }]));

  const positionOf = (type: StepTypeRecord, index: number) => POSITIONS[type.key] ?? LATER + index;
  const ordered = () =>
    stepTypes()
      .map((type, index) => ({ type, position: positionOf(type, index) }))
      .sort((a, b) => a.position - b.position || a.type.key.localeCompare(b.type.key));

  const viewOf = (type: StepTypeRecord, position: number): StepTypeView => ({
    id: type.id,
    key: type.key,
    name: type.name,
    position,
    summary_group: type.summaryGroup,
    priced: type.summaryGroup !== null,
    active: type.active,
  });

  const toPrice = (record: PriceRecord): StepPrice => ({
    id: record.id,
    step_type_id: record.stepTypeId,
    material_id: record.materialId,
    failure_percent: plainDecimal(record.failurePercent),
    blocks: structuredClone(record.blocks),
  });

  /**
   * What `checkBlocks` finds that a schema can't (`step-prices.service.ts:119-186`): every unit exists and fits its measure, every
   * material a block names exists and can be charged as the block says. Every problem comes back, each at its block's field.
   */
  function checkBlocks(blocks: PriceBlock[]): PriceProblem[] {
    const known = units();
    const problems: PriceProblem[] = [];
    const problem = (path: string, code: PriceProblem["code"], message: string) => problems.push({ path, code, message });

    const unit = (path: string, key: string): UnitItem | null => {
      const found = known.find((candidate) => candidate.key === key);
      if (!found) problem(path, "unit_unknown", "There is no such unit.");
      return found ?? null;
    };
    const fitsMeasure = (at: string, measure: Measure, unitKey: string) => {
      const dimension = MEASURE_DIMENSION[measure];
      if (!dimension) {
        problem(`${at}.measure`, "measure_not_priced", "This measure can't be priced.");
        return;
      }
      const found = unit(`${at}.unit`, unitKey);
      if (found && found.dimension !== dimension) problem(`${at}.unit`, "unit_wrong_dimension", NOT_A_UNIT_OF[dimension]);
    };
    /** The material a block names, or null for the configuration's (or one already reported). */
    const fixed = (path: string, source: { configuration: true } | { material_id: string }): { pricedDimension: UnitItem["dimension"]; hasDensity: boolean } | null => {
      if ("configuration" in source) return null;
      const material: MaterialItem | null = catalog.materialById(source.material_id);
      if (!material) {
        problem(path, "material_not_found", "There is no such material.");
        return null;
      }
      const priced = known.find((candidate) => candidate.key === material.priced_unit);
      return priced ? { pricedDimension: priced.dimension, hasDensity: material.density_g_cm3 !== null } : null;
    };
    const fits = (code: ReturnType<typeof materialFit>, materialPath: string, needPath: string) => {
      if (code === "density_missing") problem(materialPath, "density_missing", "The material has no density, so its weight and volume can't be converted.");
      else if (code) problem(needPath, "unit_mismatch", "The material's price is per a unit that can't be charged this way.");
    };

    blocks.forEach((block, index) => {
      const at = `blocks.${index}`;
      switch (block.kind) {
        case "material": {
          const material = fixed(`${at}.source.material_id`, block.source);
          if (material) fits(materialFit(material, block.basis), `${at}.source.material_id`, `${at}.basis`);
          break;
        }
        case "machine_time":
        case "labour":
          if (block.per) fitsMeasure(`${at}.per`, block.per.measure, block.per.unit);
          break;
        case "per_measure":
          fitsMeasure(at, block.measure, block.unit);
          break;
        case "batch":
          if (block.material) {
            const unitPath = `${at}.material.unit`;
            const lostIn = unit(unitPath, block.material.unit);
            if (lostIn && lostIn.dimension !== "mass" && lostIn.dimension !== "volume") problem(unitPath, "unit_wrong_dimension", "Not a unit of weight or volume.");
            const materialPath = `${at}.material.source.material_id`;
            const material = fixed(materialPath, block.material.source);
            if (material && lostIn) fits(materialFit(material, lostIn), materialPath, unitPath);
          }
          break;
        case "fixed":
        case "setup":
          break;
      }
    });
    return problems;
  }

  return {
    /** `GET /pricing/step-types`: active step types in position order (turned-off ones too with `includeInactive`), with their price counts. */
    list(includeInactive = false): Answer<StepTypesPage> {
      const data = ordered()
        .filter(({ type }) => includeInactive || type.active)
        .map(({ type, position }): PricingStepType => {
          const own = prices.filter((price) => price.stepTypeId === type.id);
          return {
            ...viewOf(type, position),
            has_default_price: own.some((price) => price.materialId === null),
            material_price_count: own.filter((price) => price.materialId !== null).length,
          };
        });
      return { ok: true, body: { data } };
    },

    /**
     * `PATCH /pricing/step-types/{id}` (`step-types.service.ts:127-159`): the quote group, or null to stop pricing. A step that has
     * a price stays priced: a 409 with a message and no `code`.
     */
    setGroup(id: string, body: unknown): Answer<StepTypeView> {
      const bad = badId(id);
      if (bad) return bad;
      const errors: FieldError[] = [];
      const patch = isObject(body) ? body : null;
      if (!patch) errors.push({ path: "", message: "Invalid input: expected object" });
      else {
        strictKeys(patch, ["summary_group"], "", (path, message) => errors.push({ path, message }));
        const group = patch.summary_group;
        if (group !== undefined && group !== null && !GROUPS.includes(group as QuoteGroup)) {
          errors.push({ path: "summary_group", message: `Invalid option: expected one of ${GROUPS.map((one) => `"${one}"`).join("|")}` });
        }
      }
      if (errors.length > 0 || !patch) return invalid(errors);

      const found = ordered().find(({ type }) => type.id === id);
      if (!found) return notFound("Step type not found");
      const { type, position } = found;
      const group = patch.summary_group as QuoteGroup | null | undefined;
      if (group === null && type.summaryGroup !== null && prices.some((price) => price.stepTypeId === id)) {
        return { ok: false, status: 409, detail: `${type.name} has a step price, so it stays priced` };
      }
      if (group !== undefined) type.summaryGroup = group;
      return { ok: true, body: viewOf(type, position) };
    },

    /** `GET /pricing/step-types/{id}/prices`: the default first, then each material's own by material key. */
    prices(id: string): Answer<StepPricesPage> {
      const bad = badId(id);
      if (bad) return bad;
      if (!stepTypes().some((type) => type.id === id)) return notFound("Step type not found");
      const keyOf = (price: PriceRecord) => (price.materialId === null ? "0" : `1${catalog.materialById(price.materialId)?.key ?? ""}`);
      const data = prices
        .filter((price) => price.stepTypeId === id)
        .sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
        .map(toPrice);
      return { ok: true, body: { data } };
    },

    /**
     * `PUT /pricing/step-types/{id}/prices` (`step-prices.service.ts:58-76`, `:102-118`): creates or replaces the price for
     * the material, or the default. The body is checked first, then the step type (404), that it is priced (400
     * `step_not_priced`), the material (404) and the blocks (400 `step_price_invalid`).
     */
    putPrice(id: string, body: unknown): Answer<StepPrice> {
      const bad = badId(id);
      if (bad) return bad;
      const errors: FieldError[] = [];
      const input = readPrice(body, errors);
      if (!input) return invalid(errors);

      const type = stepTypes().find((one) => one.id === id);
      if (!type) return notFound("Step type not found");
      if (type.summaryGroup === null) return { ok: false, status: 400, errors: [], detail: "Nobody prices this step, so it can't have a price.", code: "step_not_priced" };
      if (input.materialId !== null && !catalog.materialById(input.materialId)) return notFound("Material not found");
      const problems = checkBlocks(input.blocks);
      if (problems.length > 0) return { ok: false, status: 400, errors: problems, detail: "Some of the price's blocks can't be used.", code: "step_price_invalid" };

      const current = prices.find((price) => price.stepTypeId === id && price.materialId === input.materialId);
      if (current) {
        current.failurePercent = input.failurePercent;
        current.blocks = input.blocks;
        return { ok: true, body: toPrice(current) };
      }
      const created: PriceRecord = { id: crypto.randomUUID(), stepTypeId: id, materialId: input.materialId, failurePercent: input.failurePercent, blocks: input.blocks };
      prices.push(created);
      return { ok: true, body: toPrice(created) };
    },

    /** `DELETE /pricing/step-prices/{id}`: a default may go too. */
    removePrice(priceIdToRemove: string): Answer<null> {
      const bad = badId(priceIdToRemove);
      if (bad) return bad;
      const index = prices.findIndex((price) => price.id === priceIdToRemove);
      if (index < 0) return notFound("Step price not found");
      prices.splice(index, 1);
      return { ok: true, body: null };
    },

    /** `GET /pricing/profile`: 0, 0 and 4 hours until it is first set. */
    profile(): Answer<PricingProfile> {
      return { ok: true, body: { ...profile } };
    },

    /** `PUT /pricing/profile`. */
    setProfile(body: unknown): Answer<PricingProfile> {
      const errors: FieldError[] = [];
      const input = readProfile(body, errors);
      if (!input) return invalid(errors);
      profile = input;
      return { ok: true, body: { ...profile } };
    },
  };
}

export type PricingStore = ReturnType<typeof createPricingStore>;
