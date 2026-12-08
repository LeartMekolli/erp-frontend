import type { Material, PriceBlock, PricingStep, QuoteGroup, StepPrice, Unit } from "@/lib/api/schema-types";
import { formatRate } from "@/lib/format/money";

export const GROUP_LABEL: Record<QuoteGroup, string> = {
  material: "Material",
  making: "Making",
  finishing: "Finishing",
};

/** Where each quote group shows on the customer's summary. */
export const GROUP_HINT: Record<QuoteGroup, string> = {
  material: "Shows as the Material line: what the piece is made of.",
  making: "Shows as the Making line: the work of producing the piece.",
  finishing: "Shows as the Finishing line: polishing, plating and the like.",
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The row's words for what a step's prices cover; "" for a step that isn't priced. */
export function pricesSummary(step: PricingStep): string {
  if (!step.priced) return "";
  const materials = step.material_price_count;
  if (step.has_default_price) return materials > 0 ? `Default + ${plural(materials, "material", "materials")}` : "Default only";
  return materials > 0 ? `${plural(materials, "material", "materials")}, no default` : "No prices yet";
}

/** A priced step with no default price: quotes through it are refused for a material without its own price. */
export function missingDefault(step: PricingStep): boolean {
  return step.priced && !step.has_default_price;
}

export interface PriceContext {
  currency: string;
  materials: Map<string, Material>;
  units: Map<string, Unit>;
}

const MEASURES = {
  width: "width",
  height: "height",
  bounding_box_x: "bounding box width",
  bounding_box_y: "bounding box depth",
  bounding_box_z: "bounding box height",
  surface_area: "surface area",
  volume: "volume",
  page_count: "page count",
  resolution: "resolution",
} as const;

export type Measure = keyof typeof MEASURES;

/** A measure in words: "surface area", "bounding box width". */
export function measureName(measure: Measure): string {
  return MEASURES[measure];
}

/** The short written form of erp-api's seeded units; any other unit shows by its name. */
const UNIT_SYMBOL: Record<string, string> = {
  mm: "mm",
  cm: "cm",
  m: "m",
  mm2: "mm²",
  cm2: "cm²",
  mm3: "mm³",
  cm3: "cm³",
  ml: "ml",
  g: "g",
  kg: "kg",
  toz: "troy oz",
  piece: "piece",
};

/** A unit's short written form: its symbol when erp-api seeds it, else its name; never its key. */
export function unitSymbol(unit: Pick<Unit, "key" | "name" | "seeded">): string {
  return unit.seeded ? (UNIT_SYMBOL[unit.key] ?? unit.name) : unit.name;
}

/** A unit in a line of words, looked up by key; "a removed unit" when it isn't listed. */
function unitWords(key: string, context: PriceContext): string {
  const unit = context.units.get(key);
  return unit ? unitSymbol(unit) : "a removed unit";
}

/** The material a block names: "the order's material", or its catalogue name. */
export function sourceWords(source: { configuration: true } | { material_id: string }, context: PriceContext): string {
  if ("configuration" in source) return "the order's material";
  return context.materials.get(source.material_id)?.name ?? "a removed material";
}

const BASIS_WORDS = { weight: "by weight", volume: "by volume", piece: "per piece" } as const;

const isZero = (decimal: string) => !/[1-9]/.test(decimal);

type TimeBlock = Extract<PriceBlock, { kind: "machine_time" | "labour" }>;

function timeLine(label: string, block: TimeBlock, context: PriceContext): string {
  const per = block.per
    ? `, plus ${block.per.minutes} min per ${unitWords(block.per.unit, context)} of ${measureName(block.per.measure)}`
    : "";
  return `${label}: ${block.base_minutes} min${per}, at ${formatRate(block.hourly_rate, context.currency)} an hour`;
}

function blockLine(block: PriceBlock, context: PriceContext): string {
  const money = (amount: string) => formatRate(amount, context.currency);
  switch (block.kind) {
    case "material": {
      const loss = isZero(block.loss_percent) ? "" : `, plus ${block.loss_percent}% loss`;
      return `Material: ${sourceWords(block.source, context)}, ${BASIS_WORDS[block.basis]}${loss}`;
    }
    case "machine_time":
      return timeLine("Machine time", block, context);
    case "labour":
      return timeLine("Labour", block, context);
    case "per_measure":
      return `Rate: ${money(block.rate)} per ${unitWords(block.unit, context)} of ${measureName(block.measure)}`;
    case "fixed":
      return `Fixed: ${money(block.amount)} per piece`;
    case "setup":
      return `Setup: ${money(block.amount)} per run, shared by the quantity`;
    case "batch": {
      const lost = block.material
        ? `, and ${block.material.amount} ${unitWords(block.material.unit, context)} of ${sourceWords(block.material.source, context)} lost per batch`
        : "";
      return `Batches of ${block.size}: ${money(block.cost_per_batch)} per batch${lost}`;
    }
  }
}

/** A price as plain lines, one per block in the order saved, then the failure allowance. */
export function priceLines(price: StepPrice, context: PriceContext): string[] {
  return [...price.blocks.map((block) => blockLine(block, context)), `Failure allowance: ${price.failure_percent}%`];
}

/** "A", "A and B", "A, B and C". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * What changes for quotes when a step starts or stops being priced: it reaches them only through workflow versions
 * saved afterwards.
 */
export function versionNote(step: string, started: boolean, workflows: { id: string; name: string }[]): string {
  if (workflows.length === 0) return `No workflow uses ${step} yet.`;
  const verb = started ? "start" : "stop";
  const saved = workflows.length === 1 ? "is saved as a new version" : "are saved as new versions";
  return `Quotes ${verb} charging ${step} once ${joinNames(workflows.map((workflow) => workflow.name))} ${saved}.`;
}

/** Hours with days beside them from a day on: "4 hours", "48 hours (2 days)", "36 hours (1.5 days)". */
export function hoursAndDays(hours: number): string {
  const text = plural(hours, "hour", "hours");
  if (hours < 24) return text;
  const days = Number((hours / 24).toFixed(2));
  return `${text} (${plural(days, "day", "days")})`;
}
