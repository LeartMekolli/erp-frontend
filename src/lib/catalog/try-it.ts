import type { CheckBody, CheckResult, OptionGroup, OptionRule, PreviewBody, PricePreview, Product } from "@/lib/api/schema-types";
import { quantityError } from "@/lib/new-order/form";
import type { UploadPhase } from "@/lib/upload/use-upload";

import { compareDecimal, decimalProblem } from "./decimal";
import { missingMeasuresText, ruleText, sizeLabel } from "./words";

/**
 * What someone has picked while trying a product: value ids by group id, the size as typed ("1.5" for a range, a named size's key
 * for named sizes, "" for none), the quantity as typed, and the measured design file of a customer's-model product.
 */
export interface TryPicks {
  options: Record<string, string>;
  size: string;
  quantity: string;
  fileVersionId: string | null;
}

/** One reason a configuration is refused, as the price preview words it: the check's reasons, plus the step and the assembly part. */
export type RefusalReason = Extract<PricePreview, { accepted: false }>["reasons"][number];

/** What `reasonText` words a reason from: the product, the names of its groups and values, its rules and, when the caller has them, material and part names. A step is named by the reason itself (`step_name`). */
export interface ReasonContext {
  product: Product;
  groups: readonly OptionGroup[];
  rules: readonly OptionRule[];
  materialName?: (id: string) => string | null;
  partName?: (position: number) => string | null;
}

/** The product's offered groups at their defaults, no size and a quantity of 1. */
export function picksOf(product: Product): TryPicks {
  const options: Record<string, string> = {};
  for (const option of product.options) {
    if (option.default_value_id !== null && option.value_ids.includes(option.default_value_id)) options[option.group_id] = option.default_value_id;
  }
  return { options, size: "", quantity: "1", fileVersionId: null };
}

/**
 * The size Try it starts at: the named size whose scale is 1 (else the first), "" (the design as it is, which is scale 1) for a range
 * that holds 1 and for a product with no sizes, and the range's smallest scale for a range that doesn't.
 */
export function startSize(sizing: Product["sizing"]): string {
  if (sizing.mode === "none") return "";
  if (sizing.mode === "range") return compareDecimal(sizing.min, "1") <= 0 && compareDecimal(sizing.max, "1") >= 0 ? "" : sizing.min;
  const sizes = sizing.sizes;
  return (sizes.find((size) => compareDecimal(size.scale, "1") === 0) ?? sizes[0])?.key ?? "";
}

/** What was typed or picked in Try it, before it is held against what the product offers now. `sizeMode` is the sizing the size was typed for. */
export interface TypedPicks {
  options: Record<string, string>;
  size: string;
  sizeMode: Product["sizing"]["mode"];
  quantity: string;
}

/** The first picks for a product: its defaults and its start size. */
export function typedOf(product: Product): TypedPicks {
  const { options, quantity } = picksOf(product);
  return { options, size: startSize(product.sizing), sizeMode: product.sizing.mode, quantity };
}

/**
 * What is picked, held against the product as it is now (it can change on the page: Options and Sizing save in place). A picked
 * value that isn't offered any more, or of a group that isn't, falls back to the group's default, else to nothing; a size that
 * isn't valid for the sizing now (another mode, or a named size that is gone) falls back to the start size.
 */
export function currentPicks(typed: TypedPicks, product: Product): Omit<TryPicks, "fileVersionId"> {
  const options: Record<string, string> = {};
  for (const offered of product.options) {
    const picked = typed.options[offered.group_id];
    if (picked !== undefined && offered.value_ids.includes(picked)) options[offered.group_id] = picked;
    else if (offered.default_value_id !== null && offered.value_ids.includes(offered.default_value_id)) options[offered.group_id] = offered.default_value_id;
  }
  const sizing = product.sizing;
  const size =
    sizing.mode === "none"
      ? ""
      : typed.sizeMode !== sizing.mode || (sizing.mode === "named" && !sizing.sizes.some((one) => one.key === typed.size))
        ? startSize(sizing)
        : typed.size;
  return { options, size, quantity: typed.quantity };
}

type SizeBody = NonNullable<CheckBody["size"]>;

/** The size the body sends: none (`{}`), a size, or null when the typed size can't be sent yet. */
function sizeOf(size: string, sizing: Product["sizing"]): { size?: SizeBody } | null {
  if (size === "") return {};
  switch (sizing.mode) {
    case "none":
      return {};
    case "range":
      return decimalProblem("scale", size) === null ? { size: { scale: size } } : null;
    case "named":
      return sizing.sizes.some((one) => one.key === size) ? { size: { named: size } } : null;
  }
}

/** The options the body sends, by group key and value key, or null while a picked group or value isn't in `groups`. */
function optionKeys(picks: TryPicks, product: Product, groups: readonly OptionGroup[]): Record<string, string> | null {
  const keys: Record<string, string> = {};
  for (const offered of product.options) {
    const group = groups.find((one) => one.id === offered.group_id);
    if (!group) return null;
    const picked = picks.options[offered.group_id];
    if (picked === undefined || picked === "") continue;
    const value = group.values.find((one) => one.id === picked);
    if (!value) return null;
    keys[group.key] = value.key;
  }
  return keys;
}

/** What `POST /catalog/products/{id}/check` takes for these picks, or null while the size or the groups aren't ready. */
export function checkBody(picks: TryPicks, product: Product, groups: readonly OptionGroup[]): CheckBody | null {
  const options = optionKeys(picks, product, groups);
  if (options === null) return null;
  const size = sizeOf(picks.size, product.sizing);
  if (size === null) return null;
  return {
    options,
    ...size,
    ...(product.kind === "custom" && picks.fileVersionId ? { file_version_id: picks.fileVersionId } : {}),
  };
}

/**
 * What `POST /pricing/quotes/preview` takes for these picks, or null while the size, the quantity (a whole number from 1 to 1,000,000,
 * the rule the new order page uses) or the groups aren't ready. It names no customer, group, speed or partner: the workspace's own base price.
 */
export function previewBody(picks: TryPicks, product: Product, groups: readonly OptionGroup[]): PreviewBody | null {
  if (quantityError(picks.quantity) !== null) return null;
  const quantity = Number(picks.quantity);
  const check = checkBody(picks, product, groups);
  if (check === null) return null;
  return { ...check, product_id: product.id, quantity };
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, one]) => [key, sorted(one)]),
    );
  }
  return value;
}

/** A stable key for a body of one product: the same picks give the same key in any key order, and two products never share one. */
export function bodyKey(productId: string, body: CheckBody | PreviewBody): string {
  return JSON.stringify(sorted({ product: productId, body }));
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** One refusal in AMI's words, from its code and the details it carries. erp-api's own message holds keys and is never shown. */
function sentence(reason: RefusalReason, ctx: ReasonContext): string {
  const material = reason.material_id === undefined ? null : (ctx.materialName?.(reason.material_id) ?? null);
  switch (reason.code) {
    case "rule_requires":
    case "rule_excludes": {
      const rule = ctx.rules.find((one) => one.id === reason.rule_id);
      return rule ? `${rule.value.name}: ${lowerFirst(ruleText(rule))}` : "These options can't go together.";
    }
    case "required_missing": {
      const group = ctx.groups.find((one) => one.id === reason.group_id);
      return group ? `Pick a value for ${group.name}.` : "Pick a value for every option this product needs.";
    }
    case "size_out_of_range": {
      const sizing = ctx.product.sizing;
      return sizing.mode === "range" ? `Pick a size from ${sizing.min}× to ${sizing.max}×.` : "Pick a size this product offers.";
    }
    case "unknown_size": {
      const sizing = ctx.product.sizing;
      return sizing.mode === "named" ? `Pick one of the sizes: ${sizing.sizes.map(sizeLabel).join(", ")}.` : "Pick a size this product offers.";
    }
    case "not_sizeable":
      return "This product comes in one size.";
    case "file_required":
      return "Upload the customer's model to price it.";
    case "file_not_measured":
      return reason.file_status === "failed" ? "The model couldn't be measured. Upload it again." : "The model isn't measured yet.";
    case "measure_missing": {
      const measures = reason.measures ?? [];
      return measures.length > 0
        ? `The model has no ${missingMeasuresText(measures)}, which this product's category needs.`
        : "The model lacks a measure this product's category needs.";
    }
    case "no_material":
      return "These options don't pick a material.";
    case "conflicting_materials":
      return "These options pick more than one material.";
    case "price_missing": {
      const name = material ?? "The material";
      if (reason.price_reason === "manual_missing") return `${name} has no price set.`;
      if (reason.price_reason === "feed_missing") return `${name} has no metal price yet, and no fallback price.`;
      if (reason.price_reason === "currency_mismatch") return `${name} is priced in another currency.`;
      return `${name} has no price yet.`;
    }
    case "density_missing":
      return `${material ?? "The material"} has no density, so it can't be priced by weight.`;
    case "unit_mismatch":
      return `${material ?? "A material"} is priced in a unit this step can't charge.`;
    case "step_price_missing": {
      return reason.step_name ? `${reason.step_name} has no price yet.` : "A step has no price yet.";
    }
    case "no_steps":
      return "No priced step of this product's workflow applies to these options.";
    case "workflow_missing":
      return "This product has no workflow.";
    case "price_too_large":
      return "The total is too large to quote.";
    case "quantity_too_large":
      return "The quantity is too large for one quote.";
    case "unknown_group":
    case "unknown_value":
    case "value_not_offered":
      return "An option picked here isn't offered any more.";
    case "partner_unavailable":
      return "This can't be priced right now.";
    default: {
      // A code erp-api adds fails the typecheck here, until it has its own words.
      const unwritten: never = reason.code;
      void unwritten;
      return "This can't be priced right now.";
    }
  }
}

/** A refusal reason in words, prefixed with the assembly part's name when it belongs to one. */
export function reasonText(reason: RefusalReason, ctx: ReasonContext): string {
  const text = sentence(reason, ctx);
  const part = reason.part === undefined ? null : (ctx.partName?.(reason.part) ?? null);
  return part ? `${part}: ${text}` : text;
}

/**
 * What a customer's-model product still needs before it can be tried: a model to upload, permission to upload one, the measures of
 * the one uploaded, or a new upload because it couldn't be measured.
 */
export type ModelWait = "upload" | "no_permission" | "measuring" | "failed";

/**
 * What Try it waits for in the model, or null when it waits for nothing: the product isn't made from a customer's model, or the
 * upload is measured (`fileVersionId` is its version).
 */
export function modelWaitOf(kind: Product["kind"], phase: UploadPhase, fileVersionId: string | null, canUpload: boolean): ModelWait | null {
  if (kind !== "custom" || fileVersionId !== null) return null;
  if (!canUpload) return "no_permission";
  if (phase === "idle") return "upload";
  return phase === "failed" || phase === "expired" ? "failed" : "measuring";
}

/** What Try it says about a configuration. */
export interface Verdict {
  tone: "works" | "refused" | "waiting";
  text:
    | "This works"
    | "This can't be made"
    | "This can't be priced yet"
    | "Upload a model to try this"
    | "Waiting for the measures"
    | "The model couldn't be measured"
    | "Uploading a model needs permission to upload files";
}

const MODEL_VERDICT: Record<ModelWait, Verdict> = {
  upload: { tone: "waiting", text: "Upload a model to try this" },
  measuring: { tone: "waiting", text: "Waiting for the measures" },
  failed: { tone: "refused", text: "The model couldn't be measured" },
  // A headline, like the others: no full stop. The screen reader's status line adds one, so the two never read the same.
  no_permission: { tone: "refused", text: "Uploading a model needs permission to upload files" },
};

/**
 * Refusals that say the workspace hasn't finished setting up its prices: the configuration can be made, it just has no price yet.
 * Any other code means the configuration itself is refused.
 */
const NOT_PRICED_YET: ReadonlySet<RefusalReason["code"]> = new Set<RefusalReason["code"]>([
  "price_missing",
  "step_price_missing",
  "density_missing",
  "unit_mismatch",
  "no_steps",
  "workflow_missing",
]);

/**
 * The headline of an answer, or null while there is nothing to say. What the model still needs comes first, said by where its upload
 * is; then any refusal (the check's or the preview's): "This can't be priced yet" when every reason is a missing price, else "This
 * can't be made"; then an accepted check.
 */
export function verdict(check: CheckResult | null, preview: PricePreview | null, modelWait: ModelWait | null): Verdict | null {
  if (modelWait !== null) return MODEL_VERDICT[modelWait];
  const refused: readonly RefusalReason[] | null = check?.accepted === false ? check.reasons : preview?.accepted === false ? preview.reasons : null;
  if (refused !== null) {
    const unpriced = refused.length > 0 && refused.every((reason) => NOT_PRICED_YET.has(reason.code));
    return { tone: "refused", text: unpriced ? "This can't be priced yet" : "This can't be made" };
  }
  if (check?.accepted === true) return { tone: "works", text: "This works" };
  return null;
}
