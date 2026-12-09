/**
 * The fake erp-api's catalog items: categories, products, option groups and their values, option rules,
 * materials, units and feed metals, kept as mutable records (`catalog/` in erp-api). Every response is
 * built from the records by one view per kind, which works out what erp-api works out (`used_by`,
 * `category`, `material`, `customer`, `own_workflow`), so a change to a record shows in every answer.
 * Retired items are left out of the lists unless `include_retired=true` (`retire.ts`, `wantsRetired`).
 *
 * The fake has no workflow, partner or pricing records of its own here, so a `used_by` leaves out what
 * only those stores know: the step types and partners that price a material, and the partners and
 * workflows that use an option value.
 */

import type {
  Category,
  Dimension,
  FeedMetal,
  FeedMetalHistory,
  Material,
  OptionGroup,
  OptionRule,
  OptionValue,
  Product,
  ProductPart,
  Unit,
} from "../../src/lib/api/schema-types";

import type { Answer, FieldError, Page } from "./orders";
import { CUSTOMERS, uuid } from "./orders-seed";
import { UNSAVED_WORKFLOW_ID, WORKFLOW } from "./production";
import { LUNA_ID, WORKSPACE_INFO } from "./seed";

/** The workspace's currency, which every material's price is in (`workspace-currency.ts`, erp-api PR #39). */
const CURRENCY = WORKSPACE_INFO.default_currency;

export const CAST_RING_ID = "a1a1a1a1-0000-4000-8000-000000000001";
export const NAMEPLATE_ID = "a1a1a1a1-0000-4000-8000-000000000002";
export const GIFT_SET_ID = "a1a1a1a1-0000-4000-8000-000000000003";
/** Luna's own product: listed for Luna, hidden from everyone else. */
export const LUNA_LOGO_ID = "a1a1a1a1-0000-4000-8000-000000000004";
/** Never listed for a customer: active, but not published. */
export const DRAFT_PRODUCT_ID = "a1a1a1a1-0000-4000-8000-000000000005";
/** Retired: left out of every list unless `include_retired=true`. */
export const OLD_BADGE_ID = "a1a1a1a1-0000-4000-8000-000000000006";

export const METAL_MATERIAL_GROUP_ID = "a2a2a2a2-0000-4000-8000-000000000001";
export const FINISH_GROUP_ID = "a2a2a2a2-0000-4000-8000-000000000002";
export const PRINT_MATERIAL_GROUP_ID = "a2a2a2a2-0000-4000-8000-000000000003";

export const SILVER_ID = "a3a3a3a3-0000-4000-8000-000000000001";
export const GOLD_ID = "a3a3a3a3-0000-4000-8000-000000000002";
export const BRASS_ID = "a3a3a3a3-0000-4000-8000-000000000003";
export const POLISHED_ID = "a3a3a3a3-0000-4000-8000-000000000004";
export const RAW_ID = "a3a3a3a3-0000-4000-8000-000000000005";
export const RESIN_ID = "a3a3a3a3-0000-4000-8000-000000000006";
export const NYLON_ID = "a3a3a3a3-0000-4000-8000-000000000007";
export const PLA_ID = "a3a3a3a3-0000-4000-8000-000000000008";
/** A retired Finish value. */
export const SATIN_ID = "a3a3a3a3-0000-4000-8000-000000000009";

/** The same ids the workflows store gives these categories. */
export const CAST_CATEGORY_ID = uuid("3c111111", 1);
export const PRINTED_CATEGORY_ID = uuid("3c111111", 2);
export const ASSEMBLY_CATEGORY_ID = uuid("3c111111", 3);

/** Gold 18k requires Polished. */
export const GOLD_NEEDS_POLISHED_RULE_ID = "a7a7a7a7-0000-4000-8000-000000000002";

/** A material each material option value selects. */
const material = (n: number) => `a5a5a5a5-0000-4000-8000-00000000000${n}`;
/** The materials' ids: the ones the option values above select, `1` Silver 925 to `6` PLA, and `7` the retired Brass (old supplier). */
export const materialId = material;

/** The staff member who set Silver 925's price by hand. */
const ANA = { id: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c40", name: "Ana Kola" };

export type MaterialItem = Material;
export type UnitItem = Unit;

type Ref = { id: string; name: string; active: boolean };

/** What the catalog asks the workflows store, which is made after it (`connectWorkflows`). */
export interface WorkflowLink {
  /** A workflow's name, or null when there is no such workflow. */
  workflowName(id: string): string | null;
  /** The keys of the priced steps that differ between the current versions of two workflows (`null`: none). */
  pricedStepChanges(fromId: string | null, toId: string): string[];
}

type MeasureType = Category["required_measures"][number];
/** A material as kept: its price is worked out at read time, from its source, any override and the feed. */
type MaterialRecord = Omit<Material, "used_by" | "current_price" | "price_missing">;
type UnitRecord = Omit<Unit, "used_by">;
type CategoryRecord = Omit<Category, "used_by">;
type ValueRecord = Omit<OptionValue, "used_by">;
/** A rule as stored: the ids only. Its `value` and `targets` are worked out on read, as erp-api's `ruleResponses` does. */
type RuleRecord = Omit<OptionRule, "value" | "targets">;
type GroupRecord = Omit<OptionGroup, "used_by" | "values"> & { values: ValueRecord[] };
/** A product as kept: what erp-api's response works out from other records (category, material, customer, parts' names) is left out. */
type ProductRecord = Omit<Product, "category" | "material" | "customer" | "parts"> & {
  parts: { productId: string; quantity: number; size: ProductPart["size"] }[];
};

const seededUnit = (key: string, name: string, dimension: Dimension, factor: string): UnitRecord => ({ key, name, dimension, factor, seeded: true, active: true });

/** erp-api's seeded units (`catalog/units.ts:21-34`), which are always listed and used by nothing it counts. */
const SEEDED_UNITS: readonly UnitRecord[] = [
  seededUnit("mm", "Millimetre", "length", "1"),
  seededUnit("cm", "Centimetre", "length", "10"),
  seededUnit("m", "Metre", "length", "1000"),
  seededUnit("mm2", "Square millimetre", "area", "1"),
  seededUnit("cm2", "Square centimetre", "area", "100"),
  seededUnit("mm3", "Cubic millimetre", "volume", "1"),
  seededUnit("cm3", "Cubic centimetre", "volume", "1000"),
  seededUnit("ml", "Millilitre", "volume", "1000"),
  seededUnit("g", "Gram", "mass", "1"),
  seededUnit("kg", "Kilogram", "mass", "1000"),
  seededUnit("toz", "Troy ounce", "mass", "31.1034768"),
  seededUnit("piece", "Piece", "count", "1"),
];

/** The seeded units as `GET /catalog/units` answers them: `used_by` is null for a built-in unit (`units.ts:168`). */
export const UNITS: readonly Unit[] = SEEDED_UNITS.map((unit) => ({ ...unit, used_by: null }));

const MATERIAL_STAMP = "2026-01-05T09:00:00.000Z";
const OVERRIDE_STAMP = "2026-12-01T10:30:00.000Z";

/** A material priced by the gram. `feed` names the metal whose live price it follows. */
function makeMaterial(
  n: number,
  key: string,
  name: string,
  density: string | null,
  price: string,
  feed: string | null = null,
  active = true,
): MaterialRecord {
  return {
    id: material(n),
    key,
    name,
    priced_unit: "g",
    density_g_cm3: density,
    price_source: feed ? "feed" : "manual",
    feed_metal: feed,
    addon_percent: feed ? "10" : "0",
    addon_amount: "0",
    manual_price: feed ? null : price,
    fallback_price: feed ? price : null,
    currency: CURRENCY,
    override: null,
    active,
    created_at: MATERIAL_STAMP,
    updated_at: MATERIAL_STAMP,
  };
}

/**
 * The workspace's materials in the order they were made: the three metals, then the printing materials, then a
 * retired brass. All are priced by the gram; PLA has no density, so its weight and volume can't be converted.
 * Silver 925's price was set by hand, which replaces the one it follows.
 */
function seedMaterials(): MaterialRecord[] {
  const silver = makeMaterial(1, "silver_925", "Silver 925", "10.36", "0.90", "silver");
  silver.override = { price: "0.95", reason: "Supplier quote", at: OVERRIDE_STAMP, by_user_id: ANA.id, by: { ...ANA } };
  return [
    silver,
    makeMaterial(2, "gold_18k", "Gold 18k", "15.58", "62.00", "gold"),
    makeMaterial(3, "brass", "Brass", "8.5", "0.012"),
    makeMaterial(4, "resin_standard", "Standard resin", "1.18", "0.05"),
    makeMaterial(5, "nylon_pa12", "Nylon PA12", "1.01", "0.08"),
    makeMaterial(6, "pla", "PLA", null, "0.03"),
    makeMaterial(7, "brass_old_supplier", "Brass (old supplier)", "8.5", "0.015", null, false),
  ];
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * What the price feed holds for a metal: the latest price per gram in the workspace currency, or `null` when no
 * snapshot is in that currency (`feed-metals.controller.ts:42-52`), and the price on each of the last 30 days in
 * hundredths of the currency (`FEED_METAL_WINDOW_DAYS`, `feed-metals.ts:5`), from the oldest day to today.
 */
interface FeedMetalRecord {
  metal: string;
  name: string;
  price: string | null;
  /** Hundredths on the oldest and the latest day of the history; the days between rise in whole steps. */
  history: { from: number; to: number } | null;
}

/** The days of history a metal has: the feed's window (`feed-metals.ts:5`). */
const HISTORY_DAYS = 30;
/** How long before now the feed's latest snapshot was taken. */
const FEED_AGE_MS = 2 * HOUR_MS;

/**
 * The live metal prices a material can follow; the fake's materials add 10% to them. Platinum has no snapshot in the
 * workspace currency. Prices are written as erp-api's `toFixed()` writes them, without trailing zeros (gold is 60.1).
 */
function seedFeedMetals(): FeedMetalRecord[] {
  return [
    { metal: "silver", name: "Silver", price: "0.84", history: { from: 84, to: 91 } },
    { metal: "gold", name: "Gold", price: "60.1", history: { from: 6010, to: 6010 } },
    { metal: "platinum", name: "Platinum", price: null, history: null },
  ];
}

/** A price in hundredths as erp-api writes a decimal: `91` is "0.91", `6010` is "60.1". */
function hundredths(count: number): string {
  const whole = Math.floor(count / 100);
  const fraction = String(count % 100).padStart(2, "0").replace(/0$/, "");
  return fraction === "" ? String(whole) : `${whole}.${fraction}`;
}

/** A decimal's digits as a whole number with `places` decimals, so sums and products are exact (a typed sign stays on the whole part). */
function scaled(text: string, places: number): bigint {
  const [whole = "0", fraction = ""] = text.split(".");
  return BigInt(whole + fraction.padEnd(places, "0"));
}

/** A non-negative whole number with `places` decimals as plain text, without trailing zeros. */
function plain(value: bigint, places: number): string {
  const digits = value.toString().padStart(places + 1, "0");
  const fraction = digits.slice(digits.length - places).replace(/0+$/, "");
  const whole = digits.slice(0, digits.length - places);
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

/**
 * A feed price per priced unit: the metal's price per gram, times grams per priced unit, with the add-on percent and
 * amount, rounded half up to 6 places (`material-price.ts:86-93`, `PRICE_DECIMALS`).
 */
function feedPrice(perGram: string, unitFactor: string, percent: string, amount: string): string {
  // BigInt() calls, not `10n` literals: the target is ES2017 (as in `src/lib/format/money.ts`).
  // 100% as a percent with 4 decimals, which is also a multiplier of 1 with 6 decimals.
  const hundredPercent = BigInt(1_000_000);
  // The product has 6 + 9 + 6 = 21 decimals; dropping 15 keeps the 6 a price has.
  const extraPlaces = BigInt(10) ** BigInt(15);
  const half = extraPlaces / BigInt(2);
  const perUnit = scaled(perGram, 6) * scaled(unitFactor, 9);
  const withPercent = perUnit * (hundredPercent + scaled(percent, 4));
  const total = withPercent + scaled(amount, 6) * extraPlaces;
  return plain((total + half) / extraPlaces, 6);
}

/** Whether two decimals have the same value, whatever zeros they are written with. */
const sameDecimal = (a: string, b: string): boolean => scaled(a, 9) === scaled(b, 9);

/** The seed's workflows, as the fake's workflows store has them. Assemblies goes through none (erp-api allows a category without one). */
const CAST_WORKFLOW = { id: UNSAVED_WORKFLOW_ID, name: "Cast metal parts" };
const PRINTED_WORKFLOW = { id: WORKFLOW.id, name: WORKFLOW.name };

function seedCategories(): CategoryRecord[] {
  return [
    { id: CAST_CATEGORY_ID, key: "cast_metal_parts", name: "Cast metal parts", required_measures: ["volume", "surface_area"], active: true, workflow: { ...CAST_WORKFLOW } },
    { id: PRINTED_CATEGORY_ID, key: "printed_parts", name: "Printed parts", required_measures: ["volume", "surface_area"], active: true, workflow: { ...PRINTED_WORKFLOW } },
    { id: ASSEMBLY_CATEGORY_ID, key: "assemblies", name: "Assemblies", required_measures: [], active: true, workflow: null },
  ];
}

/** The measures every seeded design file has: volume and surface area, and the three sides of its bounding box. A category can ask for no other without refusing those. */
const FILE_MEASURES: readonly string[] = ["volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z"];
/** The measure types a category can ask of its design files (`MEASURE_TYPES`). */
const MEASURE_TYPES: readonly string[] = ["width", "height", "resolution", "page_count", "volume", "surface_area", "bounding_box_x", "bounding_box_y", "bounding_box_z"];

function seedGroups(): GroupRecord[] {
  return [
    {
      id: METAL_MATERIAL_GROUP_ID,
      key: "metal",
      name: "Material",
      active: true,
      values: [
        { id: SILVER_ID, group_id: METAL_MATERIAL_GROUP_ID, key: "silver_925", name: "Silver 925", material_id: material(1), active: true },
        { id: GOLD_ID, group_id: METAL_MATERIAL_GROUP_ID, key: "gold_18k", name: "Gold 18k", material_id: material(2), active: true },
        { id: BRASS_ID, group_id: METAL_MATERIAL_GROUP_ID, key: "brass", name: "Brass", material_id: material(3), active: true },
      ],
    },
    {
      id: FINISH_GROUP_ID,
      key: "finish",
      name: "Finish",
      active: true,
      values: [
        { id: POLISHED_ID, group_id: FINISH_GROUP_ID, key: "polished", name: "Polished", material_id: null, active: true },
        { id: RAW_ID, group_id: FINISH_GROUP_ID, key: "raw", name: "Raw", material_id: null, active: true },
        { id: SATIN_ID, group_id: FINISH_GROUP_ID, key: "satin", name: "Satin", material_id: null, active: false },
      ],
    },
    {
      id: PRINT_MATERIAL_GROUP_ID,
      key: "print_material",
      name: "Material",
      active: true,
      values: [
        { id: RESIN_ID, group_id: PRINT_MATERIAL_GROUP_ID, key: "resin_standard", name: "Standard resin", material_id: material(4), active: true },
        { id: NYLON_ID, group_id: PRINT_MATERIAL_GROUP_ID, key: "nylon_pa12", name: "Nylon PA12", material_id: material(5), active: true },
        { id: PLA_ID, group_id: PRINT_MATERIAL_GROUP_ID, key: "pla", name: "PLA", material_id: material(6), active: true },
      ],
    },
  ];
}

function seedRules(): RuleRecord[] {
  return [{ id: GOLD_NEEDS_POLISHED_RULE_ID, kind: "requires", value_id: GOLD_ID, target_value_ids: [POLISHED_ID] }];
}

/** The pinned design file of a ready-made product. */
const designFile = (n: number) => ({
  file_id: `a6a6a6a6-0000-4000-8000-00000000000${n}`,
  version_id: `a6a6a6a6-0000-4000-8000-00000000001${n}`,
});

const printMaterialOption = (): ProductRecord["options"][number] => ({
  group_id: PRINT_MATERIAL_GROUP_ID,
  required: true,
  default_value_id: RESIN_ID,
  value_ids: [RESIN_ID, NYLON_ID, PLA_ID],
});

const namedSizes = (): ProductRecord["sizing"] => ({
  mode: "named",
  sizes: [
    { key: "S", scale: "0.8" },
    { key: "M", scale: "1" },
    { key: "L", scale: "1.25" },
  ],
});

function seedProducts(): ProductRecord[] {
  return [
    {
      id: CAST_RING_ID,
      category_id: CAST_CATEGORY_ID,
      key: "cast_ring",
      name: "Cast ring",
      kind: "custom",
      active: true,
      material_id: null,
      sizing: { mode: "range", min: "0.5", max: "3" },
      design_file: null,
      options: [
        { group_id: METAL_MATERIAL_GROUP_ID, required: true, default_value_id: SILVER_ID, value_ids: [SILVER_ID, GOLD_ID, BRASS_ID] },
        { group_id: FINISH_GROUP_ID, required: false, default_value_id: POLISHED_ID, value_ids: [POLISHED_ID, RAW_ID] },
      ],
      published: true,
      customer_id: null,
      own_workflow: false,
      parts: [],
    },
    {
      id: NAMEPLATE_ID,
      category_id: PRINTED_CATEGORY_ID,
      key: "nameplate",
      name: "Nameplate",
      kind: "ready_made",
      active: true,
      material_id: null,
      sizing: namedSizes(),
      design_file: designFile(1),
      options: [printMaterialOption()],
      published: true,
      customer_id: null,
      own_workflow: false,
      parts: [],
    },
    {
      id: GIFT_SET_ID,
      category_id: ASSEMBLY_CATEGORY_ID,
      key: "gift_set",
      name: "Gift set",
      kind: "assembly",
      active: true,
      material_id: null,
      sizing: { mode: "none" },
      design_file: null,
      options: [],
      published: true,
      customer_id: null,
      own_workflow: false,
      parts: [{ productId: NAMEPLATE_ID, quantity: 2, size: null }],
    },
    {
      id: LUNA_LOGO_ID,
      category_id: PRINTED_CATEGORY_ID,
      key: "luna_logo_stand",
      name: "Luna logo stand",
      kind: "ready_made",
      active: true,
      material_id: null,
      sizing: { mode: "none" },
      design_file: designFile(2),
      options: [printMaterialOption()],
      published: true,
      customer_id: LUNA_ID,
      own_workflow: true,
      parts: [],
    },
    {
      id: DRAFT_PRODUCT_ID,
      category_id: PRINTED_CATEGORY_ID,
      key: "desk_tidy",
      name: "Desk tidy",
      kind: "ready_made",
      active: true,
      material_id: null,
      sizing: { mode: "none" },
      design_file: designFile(3),
      options: [printMaterialOption()],
      published: false,
      customer_id: null,
      own_workflow: false,
      parts: [],
    },
    {
      id: OLD_BADGE_ID,
      category_id: CAST_CATEGORY_ID,
      key: "old_badge",
      name: "Old badge",
      kind: "ready_made",
      active: false,
      material_id: null,
      sizing: { mode: "none" },
      design_file: designFile(4),
      options: [],
      published: false,
      customer_id: null,
      own_workflow: false,
      parts: [],
    },
  ];
}

/** The workspace's own units, on top of the seeded ones. */
function seedOwnUnits(): UnitRecord[] {
  return [{ key: "pennyweight", name: "Pennyweight", dimension: "mass", factor: "1.55517384", seeded: false, active: true }];
}

function required<T>(found: T | undefined, what: string): T {
  if (found === undefined) throw new Error(`The fake catalog has no ${what}`);
  return found;
}

/** By name, then id, as erp-api sorts what uses an item (`usage.ts`, `sorted`). */
const byNameThenId = (a: Ref, b: Ref) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const refOf = ({ id, name, active }: Ref): Ref => ({ id, name, active });
const sortedRefs = (refs: Ref[]) => refs.map(refOf).sort(byNameThenId);

const customerName = (id: string): string => required(Object.values(CUSTOMERS).find((customer) => customer.id === id)?.name, `customer ${id}`);

/** A cursor page of `all`: `limit` 1 to 200 (50 when left out), the cursor an offset. */
function paged<T>(all: T[], params: URLSearchParams): Answer<Page<T>> {
  const limit = Number(params.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { ok: false, status: 400, errors: [{ path: "limit", message: "must be 1 to 200" }] };
  const offset = Number(params.get("cursor") ?? 0);
  if (!Number.isInteger(offset) || offset < 0) return { ok: false, status: 400, errors: [{ path: "cursor", message: "Invalid cursor" }] };
  return { ok: true, body: { data: structuredClone(all.slice(offset, offset + limit)), next_cursor: offset + limit < all.length ? String(offset + limit) : null } };
}

const wantsRetired = (params: URLSearchParams) => params.get("include_retired") === "true";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A failed Zod check: field errors and nothing else. */
const invalid = (errors: FieldError[]): Answer<never> => ({ ok: false, status: 400, errors });
/** A plain `BadRequestException`: a detail, a `code` when it has one and the fields it refuses by path. */
const badRequest = (detail: string, code?: string, errors: FieldError[] = []): Answer<never> => ({ ok: false, status: 400, errors, detail, ...(code ? { code } : {}) });
const notFound = (detail: string): Answer<never> => ({ ok: false, status: 404, detail });
/** A 409 with the members erp-api adds beside `code` (`conflict-response.ts`). */
const conflict = (detail: string, code: string, extensions?: Record<string, unknown>): Answer<never> => ({
  ok: false,
  status: 409,
  detail,
  code,
  ...(extensions ? { extensions } : {}),
});
const badId = (id: string, path = "id"): Answer<never> | null => (UUID.test(id) ? null : invalid([{ path, message: "Invalid UUID" }]));

/** The 409 `idempotency_key_reused` (`idempotency.interceptor.ts`): a key sent again with another body. */
const keyReused = (): Answer<never> => conflict("Idempotency key reused with a different request", "idempotency_key_reused");

/** The decimals' shapes and bounds, as `materials.service.ts:28-60` and `units.ts:76-84` check them. */
const PRICE = /^\d{1,12}(\.\d{1,6})?$/;
const PERCENT = /^-?\d{1,4}(\.\d{1,4})?$/;
const FACTOR = /^\d{1,9}(\.\d{1,9})?$/;
const NOT_TEXT = "Invalid input: expected string";
const isPositive = (text: string) => /[1-9]/.test(text);

/** A rule says why a value can't be used, or gives null. */
type Rule = (value: unknown) => string | null;
const orNull =
  (rule: Rule): Rule =>
  (value) =>
    value === null ? null : rule(value);
const textBetween =
  (min: number, max: number, message: string): Rule =>
  (value) =>
    typeof value === "string" && value.trim().length >= min && value.trim().length <= max ? null : message;
const matching =
  (pattern: RegExp, message: string): Rule =>
  (value) =>
    typeof value === "string" && pattern.test(value) ? null : message;
/** A decimal that matches `pattern` and, as the bound says, is above 0 (a bound only reads what the pattern accepted). */
const positiveDecimal =
  (pattern: RegExp, format: string): Rule =>
  (value) => {
    if (typeof value !== "string") return NOT_TEXT;
    if (!pattern.test(value)) return format;
    return isPositive(value) ? null : "must be greater than 0";
  };

const priceRule = positiveDecimal(PRICE, "must be a decimal with at most 6 places, such as 0.85");
const amountRule = matching(PRICE, "must be a decimal with at most 6 places");
const factorRule = positiveDecimal(FACTOR, "must be a decimal such as 1.5");
const percentRule: Rule = (value) => {
  if (typeof value !== "string") return NOT_TEXT;
  if (!PERCENT.test(value)) return "a percentage with at most 4 places, such as 8";
  // Above -100: a negative with 100 or more before the point is at or below it.
  return value.startsWith("-") && Number(value.slice(1).split(".")[0]) >= 100 ? "must be above -100" : null;
};

/** The materials' fields as `fieldsSchema` reads them (`materials.service.ts:49-63`); `key` is only taken on a create. */
const MATERIAL_RULES: Record<string, Rule> = {
  name: textBetween(1, 200, "must be 1 to 200 characters"),
  priced_unit: textBetween(1, 32, "must be 1 to 32 characters"),
  density_g_cm3: orNull(priceRule),
  price_source: (value) => (value === "feed" || value === "manual" ? null : 'Invalid option: expected one of "feed"|"manual"'),
  feed_metal: orNull(matching(/^[a-z][a-z0-9_]{0,31}$/, "a lowercase metal key, such as silver")),
  addon_percent: percentRule,
  addon_amount: amountRule,
  manual_price: orNull(priceRule),
  fallback_price: orNull(priceRule),
  currency: matching(/^[A-Z]{3}$/, "an ISO 4217 code, such as EUR"),
};
const MATERIAL_KEY_RULE = matching(/^[a-z][a-z0-9_]{0,63}$/, "lowercase letters, digits and _, starting with a letter");

/** A material's editable fields, all there. */
interface MaterialInput {
  name: string;
  priced_unit: string;
  density_g_cm3: string | null;
  price_source: "feed" | "manual";
  feed_metal: string | null;
  addon_percent: string;
  addon_amount: string;
  manual_price: string | null;
  fallback_price: string | null;
  currency: string;
}

/** The fields a body gives, each checked, and the first problem with each. `core` is what a create can't leave out. */
function readMaterialFields(body: Record<string, unknown>, core: boolean): { errors: FieldError[]; given: Partial<MaterialInput> } {
  const errors: FieldError[] = [];
  const given: Record<string, unknown> = {};
  for (const [path, rule] of Object.entries(MATERIAL_RULES)) {
    const value = body[path];
    if (value === undefined) {
      if (core && (path === "name" || path === "priced_unit" || path === "price_source")) errors.push({ path, message: "Invalid input: expected string, received undefined" });
      continue;
    }
    const message = rule(value);
    if (message === null) given[path] = typeof value === "string" && path === "name" ? value.trim() : value;
    else errors.push({ path, message });
  }
  if (typeof body.active !== "boolean" && body.active !== undefined) errors.push({ path: "active", message: "Invalid input: expected boolean" });
  return { errors, given: given as Partial<MaterialInput> };
}

/** A feed material needs its metal and a fallback; a manual one its price (`requireSourceFields`, `materials.service.ts:66-74`). */
function sourceErrors(fields: MaterialInput): FieldError[] {
  if (fields.price_source === "feed") {
    return [
      ...(fields.feed_metal ? [] : [{ path: "feed_metal", message: "Required when the price comes from the feed" }]),
      ...(fields.fallback_price ? [] : [{ path: "fallback_price", message: "Required when the price comes from the feed" }]),
    ];
  }
  return fields.manual_price ? [] : [{ path: "manual_price", message: "Required for a manual price" }];
}

/** A key made from a name: accents dropped, lowercase, other runs one `_`, starting with a letter (`key-from-name.ts:10-20`). */
function keyFromName(name: string, fallback: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const key = /^[a-z]/.test(words) ? words : words ? `${fallback}_${words}` : fallback;
  return key.slice(0, 58).replace(/_+$/, "");
}

/** `base` if it is free, else the first of `base_2`, `base_3`… that is (`key-from-name.ts:23-28`). */
function firstFreeKey(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** What `GET /catalog/feed-metals/{metal}/history` is asked for: `from` and `to`, ISO dates, `to` not before `from`, at most a year (`feed-metals.controller.ts:19-23`). */
const MAX_RANGE_DAYS = 366;
const isIsoDate = (text: string | null): text is string => text !== null && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** The hours after which a feed price is out of date (`METAL_PRICE_STALE_HOURS`, `env.ts:108`). */
const STALE_HOURS = 48;
const PRICED_DIMENSIONS: readonly Dimension[] = ["mass", "volume", "count"];
/** The fixed dimensions every unit belongs to (`units.ts:16`). */
const DIMENSIONS: readonly Dimension[] = ["mass", "volume", "area", "length", "count"];

/** The 400 `feed_metal_unknown` at `feed_metal` (`feed-metals.ts:34-40`). */
function feedMetalUnknown(metal: string): Answer<never> {
  const message = `The price feed does not know ${metal}`;
  return badRequest(message, "feed_metal_unknown", [{ path: "feed_metal", code: "feed_metal_unknown", message }]);
}

/** An explicit `key` another item already has: a 409 with only its code (`names.ts:144-149`). */
const keyTaken = (kind: string, key: string): Answer<never> => conflict(`A ${kind} with key ${key} already exists`, "key_taken");

/** The 409 `<kind>_retired` at `path`: a retired item can't be picked, nor another restored onto it (`retire.ts`, `assertNotRetired`). */
const retiredItem = (kind: "option_group" | "material", path: string): Answer<never> =>
  conflict(`The ${kind.replace("_", " ")} is retired, so it can't be used`, `${kind}_retired`, { path });

/** The 409 `option_value_retired` at `path` for a rule's value or target that isn't live (`option-rules.ts:40-60`). */
const retiredValue = (path: string): Answer<never> => conflict("The option value is retired, so it can't be used", "option_value_retired", { path });

/** The keys of a strict body that aren't `allowed`, each a Zod `Unrecognized key` (as `updateUnit` reads them). */
const unrecognized = (body: Record<string, unknown>, allowed: readonly string[]): FieldError[] =>
  Object.keys(body)
    .filter((one) => !allowed.includes(one))
    .map((one) => ({ path: "", message: `Unrecognized key: "${one}"` }));

const nameRule = textBetween(1, 200, "must be 1 to 200 characters");
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** The field errors of a body's `key` (when given) and `name`. */
function keyAndNameErrors(body: Record<string, unknown>): FieldError[] {
  const errors: FieldError[] = [];
  if (body.key !== undefined) {
    const message = MATERIAL_KEY_RULE(body.key);
    if (message !== null) errors.push({ path: "key", message });
  }
  const nameProblem = nameRule(body.name);
  if (nameProblem !== null) errors.push({ path: "name", message: nameProblem });
  return errors;
}

/**
 * The catalog's records, read through views. Later screens change the records; the readers here answer what
 * `GET /catalog/products`, `/option-groups`, `/materials`, `/units` and the lists beside them answer. Materials,
 * their hand-set prices and units can be changed; `now` dates what changes and the feed's snapshots.
 */
export function createCatalogItems(now: () => number = Date.now) {
  const categories = seedCategories();
  const products = seedProducts();
  const groups = seedGroups();
  const rules: RuleRecord[] = seedRules();
  const materials = seedMaterials();
  const units = [...SEEDED_UNITS.map((unit) => ({ ...unit })), ...seedOwnUnits()];
  const feedRecords = seedFeedMetals();
  const materialKeys = new Map<string, { input: string; body: Material }>();
  const unitKeys = new Map<string, { input: string; body: Unit }>();
  const createKeys = new Map<string, { input: string; body: unknown }>();
  /** The workflows store, once it exists (it is made after this one, and reads categories from it). */
  let workflowLink: WorkflowLink | null = null;
  /** Rules are deleted, so their ids come from a count that only goes up (the seed's is the second). */
  let ruleCount = 2;
  const iso = (at: number) => new Date(at).toISOString();
  /** When the feed's latest snapshot was taken. */
  const snapshotAt = () => iso(now() - FEED_AGE_MS);

  const productRef = (record: ProductRecord): Ref => ({ id: record.id, name: record.name, active: record.active });
  const productsWhere = (has: (record: ProductRecord) => boolean) => sortedRefs(products.filter(has).map(productRef));

  /** `GET /catalog/products/{id}`'s shape: the category, material and customer are worked out from the record's ids. */
  function productView(record: ProductRecord): Product {
    const { parts, ...rest } = structuredClone(record);
    const category = required(categories.find((one) => one.id === record.category_id), `category ${record.category_id}`);
    const picked = record.material_id === null ? null : required(materials.find((one) => one.id === record.material_id), `material ${record.material_id}`);
    return {
      ...rest,
      category: { id: category.id, name: category.name },
      material: picked ? { id: picked.id, name: picked.name } : null,
      customer: record.customer_id === null ? null : { id: record.customer_id, name: customerName(record.customer_id) },
      parts: parts.map((part) => ({ product: { id: part.productId, name: required(products.find((one) => one.id === part.productId), `product ${part.productId}`).name }, quantity: part.quantity, size: part.size })),
    };
  }

  /** What `GET /catalog/categories` answers for a category: its workflow and how many products and own-workflow products it has. */
  function categoryView(record: CategoryRecord): Category {
    const inside = products.filter((one) => one.category_id === record.id);
    return {
      ...structuredClone(record),
      // The workflow's name as the workflows store has it now, so a rename there shows here.
      workflow: record.workflow && { id: record.workflow.id, name: workflowLink?.workflowName(record.workflow.id) ?? record.workflow.name },
      used_by: { products: inside.length, own_workflow_products: sortedRefs(inside.filter((one) => one.own_workflow).map(productRef)) },
    };
  }

  /** A value named by a rule: `active` means live, the value and its group both active (`option-rules.ts:15-27`). */
  function liveRef(id: string): Ref {
    const found = required(groups.flatMap((group) => group.values.map((value) => ({ group, value }))).find((one) => one.value.id === id), `option value ${id}`);
    return { id, name: found.value.name, active: found.value.active && found.group.active };
  }

  /** `GET /catalog/option-rules`'s shape: the value and targets (in `target_value_ids` order) named from the groups now. */
  function ruleView(record: RuleRecord): OptionRule {
    return { id: record.id, kind: record.kind, value_id: record.value_id, target_value_ids: [...record.target_value_ids], value: liveRef(record.value_id), targets: record.target_value_ids.map(liveRef) };
  }

  /**
   * The `requires` rules that would have no live target once the `leaving` values stop being live: those naming one
   * as a target, whose own value stays live and that have no other live target (`rulesLosingLastTarget`).
   */
  function rulesLosingLastTarget(leaving: string[]): OptionRule[] {
    const gone = new Set(leaving);
    return rules
      .filter((rule) => rule.kind === "requires" && rule.target_value_ids.some((one) => gone.has(one)))
      .map(ruleView)
      .filter((rule) => rule.value.active && !gone.has(rule.value.id) && !rule.targets.some((target) => target.active && !gone.has(target.id)));
  }

  /** The 409 `rule_targets_retired` when bringing back `returning` leaves a `requires` rule with no live or returning target (`assertRulesKeepTargets`). */
  function ruleTargetsRetired(returning: string[]): Answer<never> | null {
    const back = new Set(returning);
    const stuck = rules
      .filter((rule) => rule.kind === "requires" && back.has(rule.value_id))
      .map(ruleView)
      .filter((rule) => !rule.targets.some((target) => target.active || back.has(target.id)));
    return stuck.length > 0 ? conflict("A rule this brings back needs a value that is retired", "rule_targets_retired", { rules: stuck }) : null;
  }

  function valueView(record: ValueRecord): OptionValue {
    return {
      ...record,
      used_by: {
        products: productsWhere((one) => one.options.some((option) => option.value_ids.includes(record.id))),
        rules: rules.filter((rule) => rule.value_id === record.id || rule.target_value_ids.includes(record.id)).length,
        partners: [],
        workflows: [],
      },
    };
  }

  function groupView(record: GroupRecord, includeRetired: boolean): OptionGroup {
    return {
      id: record.id,
      key: record.key,
      name: record.name,
      active: record.active,
      used_by: { products: productsWhere((one) => one.options.some((option) => option.group_id === record.id)) },
      values: record.values.filter((value) => includeRetired || value.active).map(valueView),
    };
  }

  /** A create that replays its first answer for the same `Idempotency-Key` and input, and is a 409 `idempotency_key_reused` for another input. */
  function once<T>(kind: string, key: string | null, input: unknown, run: () => Answer<T>): Answer<T> {
    const scoped = key ? `${kind}:${key}` : null;
    const text = JSON.stringify(input);
    const seen = scoped ? createKeys.get(scoped) : undefined;
    if (seen) return seen.input === text ? { ok: true, body: structuredClone(seen.body as T) } : keyReused();
    const answer = run();
    if (answer.ok && scoped) createKeys.set(scoped, { input: text, body: structuredClone(answer.body) });
    return answer;
  }

  /** Why `value` is not a list of measure types with none repeated (`requiredMeasuresSchema`), or null. */
  function measuresProblem(value: unknown): string | null {
    if (!Array.isArray(value)) return "Invalid input: expected array";
    if (!value.every((one) => typeof one === "string" && MEASURE_TYPES.includes(one))) return `Invalid option: expected one of ${MEASURE_TYPES.map((one) => `"${one}"`).join("|")}`;
    return new Set(value).size === value.length ? null : "measures must not repeat";
  }

  const unitOf = (key: string) => units.find((one) => one.key === key);

  /** The 400s for a priced unit that doesn't exist, isn't priced by mass, volume or count, or isn't a mass for a feed price (`materials.service.ts:250-264`). */
  function pricedUnitProblem(key: string, source: "feed" | "manual"): Answer<never> | null {
    const unit = unitOf(key);
    if (!unit) return badRequest(`Unknown priced unit ${key}`);
    if (!PRICED_DIMENSIONS.includes(unit.dimension)) return badRequest(`A material is priced by mass, volume or count, not ${unit.dimension}`);
    if (source === "feed" && unit.dimension !== "mass") return badRequest("A feed price is per gram, so the priced unit must be a mass");
    return null;
  }

  /** The 409 `unit_retired` at `path` for a retired unit (`retire.ts:121-157`); a built-in unit is never retired. */
  function retiredUnit(key: string, path: string): Answer<never> | null {
    return unitOf(key)?.active === false ? conflict("The unit is retired, so it can't be used", "unit_retired", { path }) : null;
  }

  /**
   * A material's price now (`material-price.ts:50-95`): the override, else the manual price, else the feed's price
   * per gram times the unit's grams with the add-on, else the fallback. A price in another currency than the
   * workspace's is never converted, and a feed price older than `STALE_HOURS` is flagged stale.
   */
  function priceOf(record: MaterialRecord): Pick<Material, "current_price" | "price_missing"> {
    const none = (why: string) => ({ current_price: null, price_missing: why });
    if (record.currency !== CURRENCY) return none(`Material price is in ${record.currency}, the workspace uses ${CURRENCY}`);
    const unit = required(unitOf(record.priced_unit), `unit ${record.priced_unit}`);
    const price = (unitPrice: string, source: NonNullable<Material["current_price"]>["source"], asOf: string | null, stale = false) => ({
      current_price: { unit_price: plain(scaled(unitPrice, 6), 6), currency: CURRENCY, per_unit: unit.key, source, as_of: asOf, stale },
      price_missing: null,
    });
    if (record.override) return price(record.override.price, "override", record.override.at);
    if (record.price_source === "manual") return record.manual_price ? price(record.manual_price, "manual", null) : none("Material has no manual price");
    const snapshot = feedRecords.find((one) => one.metal === record.feed_metal);
    if (snapshot?.price) return price(feedPrice(snapshot.price, unit.factor, record.addon_percent, record.addon_amount), "feed", snapshotAt(), FEED_AGE_MS > STALE_HOURS * HOUR_MS);
    return record.fallback_price ? price(record.fallback_price, "fallback", null) : none("Material has no feed price and no fallback price");
  }

  function materialView(record: MaterialRecord): Material {
    return {
      ...structuredClone(record),
      ...priceOf(record),
      used_by: {
        products: productsWhere((one) => one.material_id === record.id),
        option_values: sortedRefs(groups.flatMap((group) => group.values).filter((value) => value.material_id === record.id)),
        step_types: [],
        partners: [],
      },
    };
  }

  function unitView(record: UnitRecord): Unit {
    if (record.seeded) return { ...record, used_by: null };
    return {
      ...record,
      used_by: { materials: sortedRefs(materials.filter((one) => one.priced_unit === record.key)), step_types: [], min_size_surcharges: 0 },
    };
  }

  return {
    /**
     * `GET /catalog/products`: with a customer, only the active, published shared products and that customer's own
     * (never a retired one); without, every product, retired ones only with `include_retired=true`.
     */
    products(params: URLSearchParams, customerId?: string | null): Answer<Page<Product>> {
      const visible =
        customerId === undefined || customerId === null
          ? products.filter((one) => one.active || wantsRetired(params))
          : products.filter((one) => one.active && one.published && (one.customer_id === null || one.customer_id === customerId));
      return paged(visible.map(productView), params);
    },

    /** `GET /catalog/categories`: retired ones only with `include_retired=true`. */
    categories(params: URLSearchParams = new URLSearchParams()): Answer<{ data: Category[] }> {
      return { ok: true, body: { data: categories.filter((one) => one.active || wantsRetired(params)).map(categoryView) } };
    },

    /** `GET /catalog/option-groups`: retired groups, and retired values of the others, only with `include_retired=true`. */
    optionGroups(params: URLSearchParams = new URLSearchParams()): Answer<{ data: OptionGroup[] }> {
      const includeRetired = wantsRetired(params);
      return { ok: true, body: { data: groups.filter((one) => one.active || includeRetired).map((one) => groupView(one, includeRetired)) } };
    },

    /** `GET /catalog/option-rules`. */
    rules(): Answer<{ data: OptionRule[] }> {
      return { ok: true, body: { data: rules.map(ruleView) } };
    },

    /** Gives the store the workflows store, which is made after it: a category's workflow name and the pricing check of moving it. */
    connectWorkflows(link: WorkflowLink): void {
      workflowLink = link;
    },

    /** The active categories that go through a workflow, for the workflows store's `categories`. */
    categoriesOf(workflowId: string): { id: string; name: string }[] {
      return categories.filter((one) => one.active && one.workflow?.id === workflowId).map(({ id, name }) => ({ id, name }));
    },

    /**
     * `POST /catalog/option-groups` (`options.service.ts:62-90`): a name another group has, in any case and retired or
     * not, is a 409 `name_taken` with that `option_group`; a `key` already in use is a 409 `key_taken`. The key is made
     * from the name. The same `Idempotency-Key` and body replays the first answer.
     */
    createGroup(body: unknown, key: string | null): Answer<OptionGroup> {
      return once<OptionGroup>("group", key, body, () => {
        if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
        const errors = keyAndNameErrors(body);
        if (errors.length > 0) return invalid(errors);
        const name = (body.name as string).trim();
        const taken = groups.find((one) => one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("An option group with this name already exists", "name_taken", { option_group: groupView(taken, true) });
        const explicit = body.key as string | undefined;
        if (explicit !== undefined && groups.some((one) => one.key === explicit)) return keyTaken("option group", explicit);
        const created: GroupRecord = {
          id: `a2a2a2a2-0000-4000-8000-${String(groups.length + 1).padStart(12, "0")}`,
          key: explicit ?? firstFreeKey(keyFromName(name, "option"), new Set(groups.map((one) => one.key))),
          name,
          active: true,
          values: [],
        };
        groups.push(created);
        return { ok: true, body: groupView(created, true) };
      });
    },

    /**
     * `PATCH /catalog/option-groups/{id}` (`options.service.ts:99-124`): a strict `{ name?, active? }`. A name another
     * group has is a 409 `name_taken` with that `option_group`; `active: false` is a 409 `in_use` with `used_by.products`
     * while an active product offers the group, or its values hold the last live target of a `requires` rule (`rules`).
     * Restoring is a 409 `rule_targets_retired` while a rule it brings back has no live target.
     */
    updateGroup(id: string, body: unknown): Answer<OptionGroup> {
      const wrong = badId(id);
      if (wrong) return wrong;
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
      const errors = unrecognized(body, ["name", "active"]);
      if (body.name !== undefined) {
        const message = nameRule(body.name);
        if (message !== null) errors.push({ path: "name", message });
      }
      if (body.active !== undefined && typeof body.active !== "boolean") errors.push({ path: "active", message: "Invalid input: expected boolean" });
      if (errors.length > 0) return invalid(errors);
      const current = groups.find((one) => one.id === id);
      if (!current) return notFound("Option group not found");

      if (typeof body.name === "string") {
        const name = body.name.trim();
        const taken = groups.find((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("An option group with this name already exists", "name_taken", { option_group: groupView(taken, true) });
      }
      const activeValueIds = current.values.filter((one) => one.active).map((one) => one.id);
      if (body.active === false && current.active) {
        // The group's active values leave together, so a rule inside the group whose value also leaves doesn't block.
        const offering = groupView(current, true).used_by.products.filter((one) => one.active);
        const blocking = rulesLosingLastTarget(activeValueIds);
        if (offering.length > 0 || blocking.length > 0) {
          return conflict("This option group is still used by active items, so it can't be retired", "in_use", { used_by: { products: offering }, rules: blocking });
        }
      }
      if (body.active === true && !current.active) {
        const stuck = ruleTargetsRetired(activeValueIds);
        if (stuck) return stuck;
      }
      if (typeof body.name === "string") current.name = body.name.trim();
      if (typeof body.active === "boolean") current.active = body.active;
      return { ok: true, body: groupView(current, true) };
    },

    /**
     * `POST /catalog/option-groups/{id}/values` (`options.service.ts:131-155`): an unknown group or material is a 404, a
     * retired material a 409 `material_retired` at `material_id`, a name another value of the group has (retired too) a
     * 409 `name_taken` with that `option_value`. The key is made from the name, numbered within the group.
     */
    createValue(groupId: string, body: unknown, key: string | null): Answer<OptionValue> {
      const wrong = badId(groupId);
      if (wrong) return wrong;
      return once<OptionValue>("value", key, { groupId, body }, () => {
        if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
        const errors = keyAndNameErrors(body);
        if (body.material_id !== undefined && !isUuid(body.material_id)) errors.push({ path: "material_id", message: "Invalid UUID" });
        if (errors.length > 0) return invalid(errors);
        const group = groups.find((one) => one.id === groupId);
        if (!group) return notFound("Option group not found");
        const picked = typeof body.material_id === "string" ? materials.find((one) => one.id === body.material_id) : undefined;
        if (typeof body.material_id === "string") {
          if (!picked) return notFound("Material not found");
          if (!picked.active) return retiredItem("material", "material_id");
        }
        const name = (body.name as string).trim();
        const taken = group.values.find((one) => one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("An option value with this name already exists", "name_taken", { option_value: valueView(taken) });
        const explicit = body.key as string | undefined;
        if (explicit !== undefined && group.values.some((one) => one.key === explicit)) return keyTaken("option value", explicit);
        const count = groups.reduce((total, one) => total + one.values.length, 0);
        const created: ValueRecord = {
          id: `a3a3a3a3-0000-4000-8000-${String(count + 1).padStart(12, "0")}`,
          group_id: groupId,
          key: explicit ?? firstFreeKey(keyFromName(name, "value"), new Set(group.values.map((one) => one.key))),
          name,
          material_id: picked?.id ?? null,
          active: true,
        };
        group.values.push(created);
        return { ok: true, body: valueView(created) };
      });
    },

    /**
     * `PATCH /catalog/option-values/{id}` (`options.service.ts:157-208`): a strict `{ name?, material_id?, active? }`. A
     * name another value of the group has is a 409 `name_taken`; restoring onto a retired group is a 409
     * `option_group_retired` at `group_id`; newly picking a retired material, or restoring a value that has one, a 409
     * `material_retired` at `material_id`. `active: false` is a 409 `in_use` while an active product offers the value or
     * defaults to it; `used_by` then also counts its rules and lists the partners and workflows that use it.
     */
    updateValue(id: string, body: unknown): Answer<OptionValue> {
      const wrong = badId(id);
      if (wrong) return wrong;
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
      const errors = unrecognized(body, ["name", "material_id", "active"]);
      if (body.name !== undefined) {
        const message = nameRule(body.name);
        if (message !== null) errors.push({ path: "name", message });
      }
      if (body.material_id !== undefined && body.material_id !== null && !isUuid(body.material_id)) errors.push({ path: "material_id", message: "Invalid UUID" });
      if (body.active !== undefined && typeof body.active !== "boolean") errors.push({ path: "active", message: "Invalid input: expected boolean" });
      if (errors.length > 0) return invalid(errors);
      const found = groups.flatMap((group) => group.values.map((value) => ({ group, value }))).find((one) => one.value.id === id);
      if (!found) return notFound("Option value not found");
      const { group, value: current } = found;

      if (typeof body.name === "string") {
        const name = body.name.trim();
        const taken = group.values.find((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("An option value with this name already exists", "name_taken", { option_value: valueView(taken) });
      }
      if (typeof body.material_id === "string" && !materials.some((one) => one.id === body.material_id)) return notFound("Material not found");
      const restoring = body.active === true && !current.active;
      const materialId = body.material_id !== undefined ? body.material_id : current.material_id;
      if (restoring && !group.active) return retiredItem("option_group", "group_id");
      if (typeof materialId === "string" && (restoring || materialId !== current.material_id) && materials.find((one) => one.id === materialId)?.active === false) {
        return retiredItem("material", "material_id");
      }
      if (restoring) {
        const stuck = ruleTargetsRetired([id]);
        if (stuck) return stuck;
      }
      if (body.active === false && current.active) {
        // Products block, and a default blocks as much as an offer; so does being the last live target of a live value's `requires` rule. `used_by.rules` is a count.
        const offering = products.filter((one) => one.active && one.options.some((option) => option.value_ids.includes(id) || option.default_value_id === id));
        const blocking = rulesLosingLastTarget([id]);
        if (offering.length > 0 || blocking.length > 0) {
          const used = valueView(current).used_by;
          return conflict("This option value is still used by active items, so it can't be retired", "in_use", {
            used_by: { products: sortedRefs(offering.map(productRef)), rules: used.rules, partners: used.partners.filter((one) => one.active), workflows: used.workflows.filter((one) => one.active) },
            rules: blocking,
          });
        }
      }
      if (typeof body.name === "string") current.name = body.name.trim();
      if (body.material_id !== undefined) current.material_id = body.material_id as string | null;
      if (typeof body.active === "boolean") current.active = body.active;
      return { ok: true, body: valueView(current) };
    },

    /**
     * `POST /catalog/option-rules` (`options.service.ts:210-226`, `createRuleSchema`): one to 20 target values, none
     * repeated and none the rule's own value (a 400 at `target_value_ids`); an unknown value is a 404.
     */
    createRule(body: unknown, key: string | null): Answer<OptionRule> {
      return once<OptionRule>("rule", key, body, () => {
        if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
        const errors: FieldError[] = [];
        if (body.kind !== "excludes" && body.kind !== "requires") errors.push({ path: "kind", message: 'Invalid option: expected one of "excludes"|"requires"' });
        if (!isUuid(body.value_id)) errors.push({ path: "value_id", message: "Invalid UUID" });
        const targets = body.target_value_ids;
        if (!Array.isArray(targets) || targets.length < 1 || targets.length > 20) errors.push({ path: "target_value_ids", message: "must be 1 to 20 values" });
        else if (!targets.every(isUuid)) errors.push({ path: "target_value_ids", message: "Invalid UUID" });
        else if (new Set(targets).size !== targets.length) errors.push({ path: "target_value_ids", message: "target_value_ids must not repeat" });
        else if (targets.includes(body.value_id as string)) errors.push({ path: "target_value_ids", message: "A rule cannot target its own value" });
        if (errors.length > 0) return invalid(errors);

        const known = new Set(groups.flatMap((group) => group.values.map((value) => value.id)));
        const ids = [body.value_id as string, ...(targets as string[])];
        if (!ids.every((one) => known.has(one))) return notFound("Option value not found");
        // Every value must be live: the first that isn't (the value, then the targets in order) is named by its path.
        const notLive = ids.findIndex((one) => !liveRef(one).active);
        if (notLive >= 0) return retiredValue(notLive === 0 ? "value_id" : `target_value_ids.${notLive - 1}`);
        const kind = body.kind as OptionRule["kind"];
        const wanted = new Set(targets as string[]);
        const onValue = rules.filter((one) => one.value_id === body.value_id);
        const same = onValue.find((one) => one.kind === kind && one.target_value_ids.length === wanted.size && one.target_value_ids.every((target) => wanted.has(target)));
        if (same) return conflict("The same rule already exists", "rule_exists", { rule: ruleView(same) });
        const clash = onValue.find((one) => one.kind !== kind && one.target_value_ids.some((target) => wanted.has(target)));
        if (clash) return conflict("A value cannot both require and exclude the same value", "rule_conflict", { rule: ruleView(clash) });
        ruleCount += 1;
        const created: RuleRecord = {
          id: `a7a7a7a7-0000-4000-8000-${String(ruleCount).padStart(12, "0")}`,
          kind,
          value_id: body.value_id as string,
          target_value_ids: [...(targets as string[])],
        };
        rules.push(created);
        return { ok: true, body: ruleView(created) };
      });
    },

    /** `DELETE /catalog/option-rules/{id}` (`options.service.ts:233-240`): the rule goes; an unknown one is a 404. */
    deleteRule(id: string): Answer<null> {
      const wrong = badId(id);
      if (wrong) return wrong;
      const at = rules.findIndex((one) => one.id === id);
      if (at < 0) return notFound("Option rule not found");
      rules.splice(at, 1);
      return { ok: true, body: null };
    },

    /**
     * `POST /catalog/categories` (`products.service.ts:265-276`): a name another category has (retired too) is a 409
     * `name_taken` with that `category`; a `key` already in use a 409 `key_taken`. The category starts with no workflow.
     */
    createCategory(body: unknown, key: string | null): Answer<Category> {
      return once<Category>("category", key, body, () => {
        if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
        const errors = keyAndNameErrors(body);
        if (body.required_measures !== undefined) {
          const message = measuresProblem(body.required_measures);
          if (message !== null) errors.push({ path: "required_measures", message });
        }
        if (errors.length > 0) return invalid(errors);
        const name = (body.name as string).trim();
        const taken = categories.find((one) => one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("A category with this name already exists", "name_taken", { category: categoryView(taken) });
        const explicit = body.key as string | undefined;
        if (explicit !== undefined && categories.some((one) => one.key === explicit)) return keyTaken("category", explicit);
        const created: CategoryRecord = {
          id: uuid("3c111111", categories.length + 1),
          key: explicit ?? firstFreeKey(keyFromName(name, "category"), new Set(categories.map((one) => one.key))),
          name,
          required_measures: [...((body.required_measures ?? []) as MeasureType[])],
          active: true,
          workflow: null,
        };
        categories.push(created);
        return { ok: true, body: categoryView(created) };
      });
    },

    /**
     * `PATCH /catalog/categories/{id}` (`products.service.ts:284-322`): a strict `{ name?, required_measures?, active? }`.
     * A measure the category didn't ask for before is a 409 `measure_missing` listing the active ready-made products with
     * a pinned design file that lacks it (removing measures always works); `active: false` is a 409 `in_use` with
     * `used_by.products` counting the active products in it.
     */
    updateCategory(id: string, body: unknown): Answer<Category> {
      const wrong = badId(id);
      if (wrong) return wrong;
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
      const errors = unrecognized(body, ["name", "required_measures", "active"]);
      if (body.name !== undefined) {
        const message = nameRule(body.name);
        if (message !== null) errors.push({ path: "name", message });
      }
      if (body.required_measures !== undefined) {
        const message = measuresProblem(body.required_measures);
        if (message !== null) errors.push({ path: "required_measures", message });
      }
      if (body.active !== undefined && typeof body.active !== "boolean") errors.push({ path: "active", message: "Invalid input: expected boolean" });
      if (errors.length > 0) return invalid(errors);
      const current = categories.find((one) => one.id === id);
      if (!current) return notFound("Category not found");

      if (typeof body.name === "string") {
        const name = body.name.trim();
        const taken = categories.find((one) => one.id !== id && one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("A category with this name already exists", "name_taken", { category: categoryView(taken) });
      }
      if (body.required_measures !== undefined) {
        const added = (body.required_measures as MeasureType[]).filter((type) => !current.required_measures.includes(type));
        const lacking = added.length === 0 ? [] : products.filter((one) => one.category_id === id && one.kind === "ready_made" && one.active && one.design_file !== null && added.some((type) => !FILE_MEASURES.includes(type)));
        if (lacking.length > 0) {
          return conflict(`Some ready-made products' design files lack a measure: ${added.join(", ")}`, "measure_missing", { products: lacking.map(({ id: productId, name }) => ({ id: productId, name })) });
        }
      }
      if (body.active === false && current.active) {
        const active = products.filter((one) => one.category_id === id && one.active).length;
        if (active > 0) return conflict("This category is still used by active items, so it can't be retired", "in_use", { used_by: { products: active } });
      }
      if (typeof body.name === "string") current.name = body.name.trim();
      if (body.required_measures !== undefined) current.required_measures = [...(body.required_measures as MeasureType[])];
      if (typeof body.active === "boolean") current.active = body.active;
      return { ok: true, body: categoryView(current) };
    },

    /**
     * `PUT /workflow/categories/{id}/workflow` (`workflows.service.ts:316-333`): the workflow a category's products go
     * through. An unknown category or workflow is a 404. When the new workflow's priced steps differ from the current one's
     * and the caller lacks `pricing.write`, a 403 `pricing_permission_required` names those steps. The workflows store
     * reads its categories from here, so it shows the change.
     */
    setCategoryWorkflow(id: string, workflowId: unknown, permissions: readonly string[]): Answer<{ category_id: string; workflow_id: string }> {
      const errors: FieldError[] = [];
      if (!UUID.test(id)) errors.push({ path: "id", message: "Invalid UUID" });
      if (!isUuid(workflowId)) errors.push({ path: "workflow_id", message: "Invalid UUID" });
      if (errors.length > 0 || !isUuid(workflowId)) return invalid(errors);
      const current = categories.find((one) => one.id === id);
      if (!current) return notFound("Category not found");
      const link = required(workflowLink ?? undefined, "workflows store");
      const name = link.workflowName(workflowId);
      if (name === null) return notFound("Workflow not found");

      const changed = link.pricedStepChanges(current.workflow?.id ?? null, workflowId);
      if (changed.length > 0 && !permissions.includes("pricing.write")) {
        return {
          ok: false,
          status: 403,
          detail: "Changing what customers are charged needs pricing.write",
          code: "pricing_permission_required",
          extensions: { steps: changed },
        };
      }
      current.workflow = { id: workflowId, name };
      return { ok: true, body: { category_id: id, workflow_id: workflowId } };
    },

    /**
     * `GET /catalog/materials` (`materials.controller.ts:43-56`, `list-query.ts`): newest first (`sort=-created`, the
     * default) or by name, `q` a part of the name in any case, retired ones only with `include_retired=true`, in cursor
     * pages (`limit` 1 to 200, 50 when left out). A cursor is only good for the sort it came from, as erp-api's is;
     * another sort is a 400 `Invalid cursor` (`list-query.ts:37-42`). It doesn't know the search, as erp-api's doesn't.
     */
    materials(params: URLSearchParams = new URLSearchParams()): Answer<Page<Material>> {
      const sort = params.get("sort") ?? "-created";
      const q = params.get("q");
      const retired = params.get("include_retired");
      const errors: FieldError[] = [];
      if (sort !== "name" && sort !== "-created") errors.push({ path: "sort", message: 'Invalid option: expected one of "name"|"-created"' });
      if (q !== null && (q.trim().length < 1 || q.trim().length > 100)) errors.push({ path: "q", message: "must be 1 to 100 characters" });
      if (retired !== null && retired !== "true" && retired !== "false") errors.push({ path: "include_retired", message: 'Invalid option: expected one of "true"|"false"' });
      if (errors.length > 0) return invalid(errors);

      // By name the cursor reads `name:<offset>`; newest first it is the bare offset.
      const cursor = params.get("cursor");
      const pattern = sort === "name" ? /^name:(\d+)$/ : /^(\d+)$/;
      const offset = cursor === null ? "0" : pattern.exec(cursor)?.[1];
      if (offset === undefined) return badRequest("Invalid cursor");

      const wanted = q?.trim().toLowerCase();
      const visible = materials.filter((one) => (one.active || wantsRetired(params)) && (wanted === undefined || one.name.toLowerCase().includes(wanted)));
      const ordered = sort === "name" ? visible.toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) : visible.toReversed();
      const fromOffset = new URLSearchParams(params);
      fromOffset.set("cursor", offset);
      const page = paged(ordered.map(materialView), fromOffset);
      if (!page.ok) return page;
      return { ok: true, body: { data: page.body.data, next_cursor: page.body.next_cursor === null ? null : sort === "name" ? `name:${page.body.next_cursor}` : page.body.next_cursor } };
    },

    /** `GET /catalog/materials/{id}`, retired or not (`materials.controller.ts:58-68`). */
    material(id: string): Answer<Material> {
      const wrong = badId(id);
      if (wrong) return wrong;
      const found = materials.find((one) => one.id === id);
      return found ? { ok: true, body: materialView(found) } : notFound("Material not found");
    },

    /**
     * `POST /catalog/materials` (`materials.service.ts:92-112`): checks run in erp-api's order (the fields, the metal, the
     * priced unit, whether that unit is retired, the name, the key), so the first refusal is the same. A name another
     * material has, in any case and retired or not, is a 409 `name_taken` with that `material` (`names.ts:40-100`). The key
     * is made from the name as erp-api makes it, `silver_925` then `silver_925_2`. The same `Idempotency-Key` and body replays
     * the first answer.
     */
    createMaterial(body: unknown, key: string | null): Answer<Material> {
      const input = JSON.stringify(body);
      const seen = key ? materialKeys.get(key) : undefined;
      if (seen) return seen.input === input ? { ok: true, body: structuredClone(seen.body) } : keyReused();
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);

      const read = readMaterialFields(body, true);
      const explicitKey = body.key;
      if (explicitKey !== undefined) {
        const message = MATERIAL_KEY_RULE(explicitKey);
        if (message !== null) read.errors.push({ path: "key", message });
      }
      if (read.errors.length > 0) return invalid(read.errors);
      const { given } = read;
      const fields: MaterialInput = {
        name: required(given.name, "name"),
        priced_unit: required(given.priced_unit, "priced_unit"),
        price_source: required(given.price_source, "price_source"),
        density_g_cm3: given.density_g_cm3 ?? null,
        feed_metal: given.feed_metal ?? null,
        addon_percent: given.addon_percent ?? "0",
        addon_amount: given.addon_amount ?? "0",
        manual_price: given.manual_price ?? null,
        fallback_price: given.fallback_price ?? null,
        currency: given.currency ?? CURRENCY,
      };
      const incomplete = sourceErrors(fields);
      if (incomplete.length > 0) return invalid(incomplete);

      if (fields.feed_metal && !feedRecords.some((one) => one.metal === fields.feed_metal)) return feedMetalUnknown(fields.feed_metal);
      const unit = pricedUnitProblem(fields.priced_unit, fields.price_source) ?? retiredUnit(fields.priced_unit, "priced_unit");
      if (unit) return unit;
      const taken = materials.find((one) => one.name.toLowerCase() === fields.name.toLowerCase());
      if (taken) return conflict("A material with this name already exists", "name_taken", { material: materialView(taken) });
      if (typeof explicitKey === "string" && materials.some((one) => one.key === explicitKey)) return keyTaken("material", explicitKey);

      const stamp = iso(now());
      const created: MaterialRecord = {
        id: `a5a5a5a5-0000-4000-8000-${String(materials.length + 1).padStart(12, "0")}`,
        key: typeof explicitKey === "string" ? explicitKey : firstFreeKey(keyFromName(fields.name, "material"), new Set(materials.map((one) => one.key))),
        ...fields,
        override: null,
        active: true,
        created_at: stamp,
        updated_at: stamp,
      };
      materials.push(created);
      const view = materialView(created);
      if (key) materialKeys.set(key, { input, body: structuredClone(view) });
      return { ok: true, body: view };
    },

    /**
     * `PATCH /catalog/materials/{id}` (`materials.service.ts:114-156`): any field but the key. The result must still be
     * complete. A metal is refused only when newly picked. A retired unit can't be newly picked, nor can a material come
     * back while it is priced in one (`unit_retired`, at `priced_unit`). `active: false` is a 409 `in_use` while an active
     * product fixes the material or an active option value selects it, with `used_by` listing those.
     */
    updateMaterial(id: string, body: unknown): Answer<Material> {
      const wrong = badId(id);
      if (wrong) return wrong;
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
      const read = readMaterialFields(body, false);
      if (read.errors.length > 0) return invalid(read.errors);
      const current = materials.find((one) => one.id === id);
      if (!current) return notFound("Material not found");

      const patch = read.given;
      if (patch.name !== undefined) {
        const taken = materials.find((one) => one.id !== id && one.name.toLowerCase() === (patch.name as string).toLowerCase());
        if (taken) return conflict("A material with this name already exists", "name_taken", { material: materialView(taken) });
      }
      if (patch.feed_metal && patch.feed_metal !== current.feed_metal && !feedRecords.some((one) => one.metal === patch.feed_metal)) return feedMetalUnknown(patch.feed_metal);
      const merged: MaterialInput = {
        name: current.name,
        priced_unit: current.priced_unit,
        density_g_cm3: current.density_g_cm3,
        price_source: current.price_source,
        feed_metal: current.feed_metal,
        addon_percent: current.addon_percent,
        addon_amount: current.addon_amount,
        manual_price: current.manual_price,
        fallback_price: current.fallback_price,
        currency: current.currency,
        ...patch,
      };
      const incomplete = sourceErrors(merged);
      if (incomplete.length > 0) return invalid(incomplete);
      const unit = pricedUnitProblem(merged.priced_unit, merged.price_source);
      if (unit) return unit;
      const reactivating = body.active === true && !current.active;
      if (merged.priced_unit !== current.priced_unit || reactivating) {
        const retired = retiredUnit(merged.priced_unit, "priced_unit");
        if (retired) return retired;
      }
      if (body.active === false && current.active) {
        const used = materialView(current).used_by;
        const products = used.products.filter((one) => one.active);
        const optionValues = used.option_values.filter((one) => one.active);
        if (products.length > 0 || optionValues.length > 0) {
          return conflict("This material is still used by active items, so it can't be retired", "in_use", {
            used_by: { products, option_values: optionValues, step_types: used.step_types.filter((one) => one.active), partners: used.partners.filter((one) => one.active) },
          });
        }
      }
      Object.assign(current, merged, { updated_at: iso(now()) });
      if (typeof body.active === "boolean") current.active = body.active;
      return { ok: true, body: materialView(current) };
    },

    /**
     * `PUT /catalog/materials/{id}/price-override` (`materials.service.ts:187-205`): a price and, if given, a reason,
     * stamped with when it was set and by whom. The override wins over every other source until it is removed.
     */
    setOverride(id: string, body: unknown, by: { id: string; name: string }): Answer<Material> {
      const wrong = badId(id);
      if (wrong) return wrong;
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
      const errors: FieldError[] = [];
      const priceProblem = priceRule(body.price);
      if (priceProblem !== null) errors.push({ path: "price", message: priceProblem });
      if (body.reason !== undefined && textBetween(1, 500, "must be 1 to 500 characters")(body.reason) !== null) errors.push({ path: "reason", message: "must be 1 to 500 characters" });
      if (errors.length > 0) return invalid(errors);
      const found = materials.find((one) => one.id === id);
      if (!found) return notFound("Material not found");

      const at = iso(now());
      found.override = {
        price: body.price as string,
        reason: typeof body.reason === "string" ? body.reason.trim() : null,
        at,
        by_user_id: by.id,
        by: { id: by.id, name: by.name },
      };
      found.updated_at = at;
      return { ok: true, body: materialView(found) };
    },

    /** `DELETE /catalog/materials/{id}/price-override` (`materials.service.ts:208-225`): removing one that isn't there changes nothing. */
    removeOverride(id: string): Answer<null> {
      const wrong = badId(id);
      if (wrong) return wrong;
      const found = materials.find((one) => one.id === id);
      if (!found) return notFound("Material not found");
      if (found.override) {
        found.override = null;
        found.updated_at = iso(now());
      }
      return { ok: true, body: null };
    },

    /**
     * `GET /catalog/feed-metals` (`feed-metals.controller.ts:42-56`): every metal the feed knows, with its latest price per
     * gram in the workspace currency; the price, currency and `as_of` are null when no snapshot is in that currency.
     */
    feedMetals(): Answer<{ data: FeedMetal[] }> {
      const data = feedRecords.map((one): FeedMetal => ({
        metal: one.metal,
        name: one.name,
        price_per_gram: one.price,
        currency: one.price === null ? null : CURRENCY,
        as_of: one.price === null ? null : snapshotAt(),
      }));
      return { ok: true, body: { data } };
    },

    /**
     * `GET /catalog/feed-metals/{metal}/history` (`feed-metals.controller.ts:58-82`): a price for each day of `from` to
     * `to` (both included, up to a year) that has one, oldest first. The fake has the last 30 days up to today; a metal
     * with no snapshot in the workspace currency has none. A metal the feed doesn't know is a 404.
     */
    metalHistory(metal: string, from: string | null, to: string | null): Answer<FeedMetalHistory> {
      const errors: FieldError[] = [];
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(metal)) errors.push({ path: "metal", message: "Invalid string: must match pattern /^[a-z][a-z0-9_]{0,31}$/" });
      if (!isIsoDate(from)) errors.push({ path: "from", message: "Invalid ISO date" });
      if (!isIsoDate(to)) errors.push({ path: "to", message: "Invalid ISO date" });
      if (isIsoDate(from) && isIsoDate(to)) {
        if (to < from) errors.push({ path: "to", message: "`to` is before `from`" });
        else if (dayNumber(to) - dayNumber(from) + 1 > MAX_RANGE_DAYS) errors.push({ path: "to", message: `At most ${MAX_RANGE_DAYS} days` });
      }
      if (errors.length > 0) return invalid(errors);
      const known = feedRecords.find((one) => one.metal === metal);
      if (!known) return notFound("The price feed does not know this metal");

      const today = Math.floor(now() / DAY_MS);
      const points: FeedMetalHistory["points"] = [];
      if (known.history) {
        const { from: first, to: last } = known.history;
        for (let index = 0; index < HISTORY_DAYS; index++) {
          const day = new Date((today - (HISTORY_DAYS - 1 - index)) * DAY_MS).toISOString().slice(0, 10);
          // Rounded to the nearest hundredth with whole numbers, so no float decides a price.
          const price = first + Math.floor((2 * index * (last - first) + (HISTORY_DAYS - 1)) / (2 * (HISTORY_DAYS - 1)));
          if (day >= (from as string) && day <= (to as string)) points.push({ day, price_per_gram: hundredths(price) });
        }
      }
      return { ok: true, body: { metal, currency: CURRENCY, points } };
    },

    /**
     * `POST /catalog/units` (`units.ts:152-176`): a unit within one of the fixed dimensions, its factor how many base
     * units one of it is. A name another unit has, a built-in one's included and in any case, is a 409 `name_taken` with
     * that `unit`; a `key` already in use is a 409 `key_taken`. The key is made from the name, cut to 32 characters. The
     * same `Idempotency-Key` and body replays the first answer.
     */
    createUnit(body: unknown, key: string | null): Answer<Unit> {
      const input = JSON.stringify(body);
      const seen = key ? unitKeys.get(key) : undefined;
      if (seen) return seen.input === input ? { ok: true, body: structuredClone(seen.body) } : keyReused();
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);

      const errors: FieldError[] = [];
      if (body.key !== undefined) {
        const message = matching(/^[a-z][a-z0-9_]{0,31}$/, "lowercase letters, digits and _, starting with a letter")(body.key);
        if (message !== null) errors.push({ path: "key", message });
      }
      const nameProblem = textBetween(1, 100, "must be 1 to 100 characters")(body.name);
      if (nameProblem !== null) errors.push({ path: "name", message: nameProblem });
      if (!DIMENSIONS.includes(body.dimension as Dimension)) errors.push({ path: "dimension", message: `Invalid option: expected one of ${DIMENSIONS.map((one) => `"${one}"`).join("|")}` });
      const factorProblem = factorRule(body.factor);
      if (factorProblem !== null) errors.push({ path: "factor", message: factorProblem });
      if (errors.length > 0) return invalid(errors);

      const name = (body.name as string).trim();
      const taken = units.find((one) => one.name.toLowerCase() === name.toLowerCase());
      if (taken) return conflict("A unit with this name already exists", "name_taken", { unit: unitView(taken) });
      const explicit = body.key as string | undefined;
      if (explicit !== undefined && units.some((one) => one.key === explicit)) return keyTaken("unit", explicit);
      // Cut to 32 characters with room for `_2` to `_99` (`names.ts:109-113`).
      const base = keyFromName(name, "unit").slice(0, 29).replace(/_+$/, "");
      const created: UnitRecord = {
        key: explicit ?? firstFreeKey(base, new Set(units.map((one) => one.key))),
        name,
        dimension: body.dimension as Dimension,
        factor: body.factor as string,
        seeded: false,
        active: true,
      };
      units.push(created);
      const view = unitView(created);
      if (key) unitKeys.set(key, { input, body: structuredClone(view) });
      return { ok: true, body: view };
    },

    /**
     * `PATCH /catalog/units/{key}` (`units.ts:187-228`): rename a unit of the workspace, change its factor, retire it or bring
     * it back. A built-in unit is a 409 `unit_seeded`. Changing the factor while a material is priced in the unit (retired
     * ones included) is a 409 `unit_in_use`; retiring while an active material is priced in it is a 409 `in_use`.
     */
    updateUnit(key: string, body: unknown): Answer<Unit> {
      if (key.length < 1 || key.length > 32) return invalid([{ path: "key", message: "must be 1 to 32 characters" }]);
      if (!isObject(body)) return invalid([{ path: "", message: "Invalid input: expected object" }]);
      const errors: FieldError[] = Object.keys(body)
        .filter((one) => !["name", "factor", "active"].includes(one))
        .map((one) => ({ path: "", message: `Unrecognized key: "${one}"` }));
      if (body.name !== undefined) {
        const message = textBetween(1, 100, "must be 1 to 100 characters")(body.name);
        if (message !== null) errors.push({ path: "name", message });
      }
      if (body.factor !== undefined) {
        const message = factorRule(body.factor);
        if (message !== null) errors.push({ path: "factor", message });
      }
      if (body.active !== undefined && typeof body.active !== "boolean") errors.push({ path: "active", message: "Invalid input: expected boolean" });
      if (errors.length > 0) return invalid(errors);

      const current = units.find((one) => one.key === key);
      if (current?.seeded) return conflict(`${key} is a built-in unit and can't be changed`, "unit_seeded");
      if (!current) return notFound(`Unknown unit ${key}`);

      if (typeof body.name === "string") {
        const name = body.name.trim();
        // A unit may change its own name to another case.
        const taken = units.find((one) => one.key !== key && one.name.toLowerCase() === name.toLowerCase());
        if (taken) return conflict("A unit with this name already exists", "name_taken", { unit: unitView(taken) });
      }
      if (typeof body.factor === "string" && !sameDecimal(body.factor, current.factor)) {
        const used = unitView(current).used_by;
        if (used && (used.materials.length > 0 || used.step_types.length > 0 || used.min_size_surcharges > 0)) {
          return conflict(`The unit ${key} is in use, so its factor can't change`, "unit_in_use", { used_by: used });
        }
      }
      if (body.active === false && current.active) {
        const used = unitView(current).used_by;
        const active = used?.materials.filter((one) => one.active) ?? [];
        if (active.length > 0 || (used?.step_types.length ?? 0) > 0 || (used?.min_size_surcharges ?? 0) > 0) {
          return conflict("This unit is still used by active items, so it can't be retired", "in_use", {
            used_by: { materials: active, step_types: used?.step_types ?? [], min_size_surcharges: used?.min_size_surcharges ?? 0 },
          });
        }
      }
      if (typeof body.name === "string") current.name = body.name.trim();
      if (typeof body.factor === "string") current.factor = body.factor;
      if (typeof body.active === "boolean") current.active = body.active;
      return { ok: true, body: unitView(current) };
    },

    /** `GET /catalog/units`: the seeded units, then the workspace's own; retired own units only with `include_retired=true`. */
    units(params: URLSearchParams = new URLSearchParams()): Answer<{ data: Unit[] }> {
      return { ok: true, body: { data: units.filter((one) => one.seeded || one.active || wantsRetired(params)).map(unitView) } };
    },

    /** A material by id, retired or not, for the pricing store's checks. */
    materialById(id: string): Material | null {
      const found = materials.find((one) => one.id === id);
      return found ? materialView(found) : null;
    },
  };
}

export type CatalogItemsStore = ReturnType<typeof createCatalogItems>;
