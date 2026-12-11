import type {
  Dimension,
  FeedMetal,
  Material,
  MaterialUsage,
  MeasureType,
  OptionGroupUsage,
  OptionRule,
  OptionValueUsage,
  Product,
  ProductKind,
  Unit,
  UnitUsage,
} from "@/lib/api/schema-types";
import { timeAgo } from "@/lib/format/relative";
import { measureName, unitSymbol } from "@/lib/pricing/words";
import { modelMeasures } from "@/lib/upload/measures";
import type { FileMeasure } from "@/lib/upload/upload";
import { orList } from "@/lib/workflows/words";

/** A product's model type in the Catalog's words, with the line that says what it means. Never `custom` or `ready_made`. */
export const MODEL_TYPE: Record<ProductKind, { label: string; line: string }> = {
  custom: { label: "Customer's model", line: "The customer uploads their file with each order." },
  ready_made: { label: "Our model", line: "You upload one model; customers pick size and options." },
  assembly: { label: "Made of parts", line: "Built from products you already have." },
};

/** What a unit measures, as a label. */
export const DIMENSION_LABEL: Record<Dimension, string> = {
  mass: "Weight",
  volume: "Volume",
  area: "Area",
  length: "Length",
  count: "Count",
};

const isZero = (decimal: string) => !/[1-9]/.test(decimal);

/** A price as sent, with its unit as words: `0.91 EUR / g`, `0.91 EUR / cm³`. A unit that isn't listed reads "a removed unit". */
export function priceText(price: { unit_price: string; currency: string; per_unit: string }, units: Map<string, Unit>): string {
  const unit = units.get(price.per_unit);
  return `${price.unit_price} ${price.currency} / ${unit ? unitSymbol(unit) : "a removed unit"}`;
}

/** Where a material's price comes from: an icon for the row and the words beside it. */
export interface PriceSource {
  icon: "metal" | "fixed" | "hand" | "warning";
  text: string;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * Where a material's current price comes from, in words (`material-response.ts`, `current_price.source`):
 * a metal's feed plus its add-ons and how fresh it is, a fixed price, a price set by hand, the fallback used
 * while the feed has no price, or why there is no price at all. A stale feed price and a fallback are warnings.
 * The metal's name comes from the feed list, never from its key. With `metals` null (the list hasn't come, or couldn't be
 * loaded) a feed price says "Follows a metal" without a name, rather than calling the metal gone.
 */
export function priceFrom(material: Material, metals: Map<string, FeedMetal> | null, now: Date): PriceSource {
  const price = material.current_price;
  if (!price) return { icon: "warning", text: `No price: ${lowerFirst(material.price_missing ?? "nothing sets one yet")}` };
  switch (price.source) {
    case "override":
      return { icon: "hand", text: "Set by hand" };
    case "manual":
      return { icon: "fixed", text: "Fixed price" };
    case "fallback":
      return { icon: "warning", text: "Fallback price: no feed price yet" };
    case "feed": {
      const metal = material.feed_metal === null ? undefined : metals?.get(material.feed_metal);
      if (metals !== null && !metal) return { icon: "warning", text: "Follows a metal no longer in the feed" };
      const percent = isZero(material.addon_percent) ? "" : ` + ${material.addon_percent}%`;
      const amount = isZero(material.addon_amount) ? "" : ` + ${material.addon_amount} ${material.currency}`;
      const base = `${metal ? `${metal.name} feed` : "Follows a metal"}${percent}${amount}`;
      if (price.stale) return { icon: "warning", text: `${base} · Out of date` };
      return { icon: "metal", text: price.as_of ? `${base} · ${timeAgo(price.as_of, now)}` : base };
    }
  }
}

/** What each `used_by` list is called, for one and for many, and its title when a dialog groups them. */
const USERS: Record<string, { one: string; many: string; title: string }> = {
  products: { one: "product", many: "products", title: "Products" },
  assemblies: { one: "assembly", many: "assemblies", title: "Made of parts" },
  option_values: { one: "option value", many: "option values", title: "Option values" },
  step_types: { one: "step price", many: "step prices", title: "Step prices" },
  partners: { one: "partner", many: "partners", title: "Partners" },
  workflows: { one: "workflow", many: "workflows", title: "Workflows" },
  rules: { one: "rule", many: "rules", title: "Rules" },
  materials: { one: "material", many: "materials", title: "Materials" },
  min_size_surcharges: { one: "minimum-size surcharge", many: "minimum-size surcharges", title: "Minimum-size surcharges" },
  own_workflow_products: { one: "product with its own workflow", many: "products with their own workflow", title: "Products with their own workflow" },
};

/** What a `used_by` entry holds: a list of items, or how many there are. */
function countOf(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  return typeof value === "number" ? value : 0;
}

function wordsFor(key: string): { one: string; many: string; title: string } {
  const known = USERS[key];
  if (known) return known;
  const spaced = key.replaceAll("_", " ");
  return { one: spaced, many: spaced, title: spaced.charAt(0).toUpperCase() + spaced.slice(1) };
}

/** What uses an item, as a line: "3 products, 1 option value, 2 step prices", or "Not used". */
export function usageText(used: MaterialUsage | OptionValueUsage | OptionGroupUsage | UnitUsage | Record<string, unknown>): string {
  const parts = Object.entries(used)
    .map(([key, value]) => ({ count: countOf(value), words: wordsFor(key) }))
    .filter((part) => part.count > 0)
    .map((part) => `${part.count} ${part.count === 1 ? part.words.one : part.words.many}`);
  return parts.length === 0 ? "Not used" : parts.join(", ");
}

/**
 * What stops a retirement, grouped for the dialog: a list of items names them; a number says how many.
 * A kind nothing uses is left out.
 */
export function inUseGroups(usedBy: Record<string, unknown>): { title: string; names: string[] }[] {
  const groups: { title: string; names: string[] }[] = [];
  for (const [key, value] of Object.entries(usedBy)) {
    const count = countOf(value);
    if (count === 0) continue;
    const words = wordsFor(key);
    if (Array.isArray(value)) {
      const names = value.flatMap((item: unknown) =>
        typeof item === "object" && item !== null && "name" in item && typeof item.name === "string" ? [item.name] : [],
      );
      groups.push({ title: words.title, names });
    } else {
      groups.push({ title: words.title, names: [`${count} ${count === 1 ? words.one : words.many}`] });
    }
  }
  return groups;
}

/** A named size's label: its name. The `key` is the code orders and checks refer to, and is never shown. */
export function sizeLabel(size: { name: string }): string {
  return size.name;
}

/** How a product is sized: "Not sized", "From 0.5× to 2×", "Small 0.8× · Medium 1× · Large 1.25×". Scales are shown as erp-api sent them. */
export function sizingText(sizing: Product["sizing"]): string {
  switch (sizing.mode) {
    case "none":
      return "Not sized";
    case "range":
      return `From ${sizing.min}× to ${sizing.max}×`;
    case "named":
      return sizing.sizes.map((size) => `${sizeLabel(size)} ${size.scale}×`).join(" · ");
  }
}

/**
 * What a product offers, for the Products list: the names of its option groups in order, then its named sizes' labels:
 * "Material · Small Medium Large". `groupNames` maps a group's id to its name; a group not in it (the groups haven't come) is left out
 * rather than shown by id. Empty when it offers nothing.
 */
export function productOptionsText(product: Pick<Product, "options" | "sizing">, groupNames: ReadonlyMap<string, string>): string {
  const parts = product.options.flatMap((option) => {
    const name = groupNames.get(option.group_id);
    return name === undefined ? [] : [name];
  });
  if (product.sizing.mode === "named") parts.push(product.sizing.sizes.map(sizeLabel).join(" "));
  return parts.join(" · ");
}

/** An option rule in words: "Only with Polished or Raw" (any one of the targets) or "Not with Polished or Raw". A target that is no longer live says "(retired)". */
export function ruleText(rule: OptionRule): string {
  const targets = orList(rule.targets.map((target) => (target.active ? target.name : `${target.name} (retired)`)));
  return rule.kind === "requires" ? `Only with ${targets}` : `Not with ${targets}`;
}

/** A rule with the value it belongs to, for a list of rules in a dialog: "Gold 18k: Only with Polished". */
export function ruleLine(rule: OptionRule): string {
  return `${rule.value.name}: ${ruleText(rule)}`;
}

/** The item a refused name belongs to, as `nameTakenOf` reads it. */
interface TakenItem {
  name: string;
  active: boolean;
}

/** The sentence for a name that is taken: "Finish already exists." for an active item, "Finish already exists, retired." for a retired one. */
export function takenText(taken: TakenItem): string {
  return `${taken.name} already exists${taken.active ? "" : ", retired"}.`;
}

/** The button that goes with `takenText`: "Open Finish" for an active item, "Open it" for a retired one. */
export function openTakenLabel(taken: TakenItem): string {
  return taken.active ? `Open ${taken.name}` : "Open it";
}

/** "A", "A and B", "A, B and C". */
export function andList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * What a rule about to be made does, said before it is: "Choosing Gold 18k will need Polished.", "Choosing Gold 18k will need
 * Polished or Raw." (one of them is enough), "Choosing Polished rules out Raw and Satin.". Empty until a target is picked.
 */
export function ruleSentence(kind: OptionRule["kind"], valueName: string, targetNames: string[]): string {
  if (targetNames.length === 0) return "";
  return kind === "requires" ? `Choosing ${valueName} will need ${orList(targetNames)}.` : `Choosing ${valueName} rules out ${andList(targetNames)}.`;
}

/** Why an option group or value can't come back: the rules it would bring back need values that are retired themselves. */
export function bringBackBlockedText(name: string, rules: OptionRule[]): string {
  return `${name} can't come back yet: ${rules.map(ruleLine).join("; ")}. Bring back what these rules need first.`;
}

/** A measure of a design file in words: "Surface area", "Size across (x)". */
export function measureWords(type: MeasureType): string {
  const axis = /^bounding_box_([xyz])$/.exec(type)?.[1];
  if (axis) return `Size across (${axis})`;
  const name = measureName(type);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The measures of a flat file (an image or a document), which the 3D reader has no wording for. */
const FLAT_MEASURES: ReadonlySet<string> = new Set<MeasureType>(["width", "height", "resolution", "page_count"]);

/**
 * What the server measured on a file, as lines: "Volume 1,240 mm³", "Size 22 × 18 × 4 mm", "Surface area 1,860 mm²", written as
 * `modelMeasures` writes them (the new order page's wording), then the flat measures ("Page count 12") as sent. A measure AMI has
 * no words for is left out rather than shown by its key.
 */
export function measureLines(measures: readonly FileMeasure[]): string[] {
  const { volume, size, surface } = modelMeasures(measures);
  const lines = [volume && `Volume ${volume}`, size && `Size ${size}`, surface && `Surface area ${surface}`].filter((line): line is string => line !== null);
  for (const measure of measures) {
    if (!FLAT_MEASURES.has(measure.type)) continue;
    const unit = unitSymbol({ key: measure.unit, name: measure.unit, seeded: true });
    lines.push(`${measureWords(measure.type as MeasureType)} ${measure.value} ${unit}`);
  }
  return lines;
}

/** The measures a model lacks, in words, joined with "or": "page count", "width or height". */
export function missingMeasuresText(measures: readonly MeasureType[]): string {
  return orList(measures.map((type) => measureWords(type).toLowerCase()));
}

/** What a model lacks for a category, from the 409's own `measures` and `category`: "It has no page count, which Printed parts needs." */
export function lacksMeasuresText(measures: readonly MeasureType[], categoryName: string): string {
  return `It has no ${missingMeasuresText(measures)}, which ${categoryName} needs.`;
}

/**
 * Why a new sizing is refused: assemblies still make `productName` at a size it no longer has. Names the assemblies, once each, and
 * says what to change.
 */
export function strandedPartsText(productName: string, assemblyNames: string[]): string {
  const names = [...new Set(assemblyNames)];
  if (names.length === 0) return `An assembly still uses ${productName} at a size this sizing no longer has. Change its parts first.`;
  const one = names.length === 1;
  return `${andList(names)} ${one ? "uses" : "use"} ${productName} at a size this sizing no longer has. Change ${one ? `${names[0]}'s` : "their"} parts first.`;
}

/** What a workspace's own unit stands for: "1 pennyweight = 1.55517384 g". The factor is shown as sent. */
export function factorLine(name: string, factor: string, base: Unit): string {
  return `1 ${name.toLowerCase()} = ${factor} ${unitSymbol(base)}`;
}

/** Why a product can't come back, by erp-api's `<kind>_retired` code: what it points at that is retired. Null for any other code. */
export function productBringBackText(name: string, code: string): string | null {
  const why: Record<string, string> = {
    category_retired: "its category is retired",
    material_retired: "its material is retired",
    option_group_retired: "an option group it offers is retired",
    option_value_retired: "an option value it offers is retired",
    product_retired: "a product it is made of is retired",
  };
  return why[code] ? `${name} can't come back yet: ${why[code]}. Bring that back or change it first.` : null;
}

/** A product's status words: Published or Not published, who it is for when private; only Retired once retired. */
export function statusWords(product: Product): string[] {
  if (!product.active) return ["Retired"];
  const words = [product.published ? "Published" : "Not published"];
  if (product.customer) words.push(`Only for ${product.customer.name}`);
  return words;
}
