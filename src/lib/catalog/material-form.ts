import type { CreateMaterialBody, Material, Unit, UpdateMaterialBody } from "@/lib/api/schema-types";

import { decimalProblem } from "./decimal";

/** What the material panel's fields hold, all as the text typed: a decimal stays a string from erp-api to the field and back. */
export interface MaterialDraft {
  name: string;
  pricedUnit: string;
  density: string;
  source: "manual" | "feed";
  manualPrice: string;
  feedMetal: string;
  addonPercent: string;
  addonAmount: string;
  fallbackPrice: string;
}

/** The fields' problems, each in words and by field. */
export type MaterialProblems = Partial<Record<keyof MaterialDraft, string>>;

const DENSITY_NEEDED = "Needed to price parts measured by volume";
const METAL_NEEDS_WEIGHT = "A metal's price is per weight, so pick a weight unit.";

/** A material's fields as text; a new one is priced per gram at a fixed price. */
export function materialDraftOf(material: Material | null): MaterialDraft {
  if (material === null) {
    return { name: "", pricedUnit: "g", density: "", source: "manual", manualPrice: "", feedMetal: "", addonPercent: "", addonAmount: "", fallbackPrice: "" };
  }
  return {
    name: material.name,
    pricedUnit: material.priced_unit,
    density: material.density_g_cm3 ?? "",
    source: material.price_source,
    manualPrice: material.manual_price ?? "",
    feedMetal: material.feed_metal ?? "",
    addonPercent: material.addon_percent,
    addonAmount: material.addon_amount,
    fallbackPrice: material.fallback_price ?? "",
  };
}

/**
 * Why the draft can't be sent, field by field, checked as erp-api checks it. A feed material needs a metal, a weight unit
 * and a fallback; a fixed one its price. A density is needed when the unit is a weight, so a model measured by volume
 * can be priced by weight. A saved material that never had one keeps going without, until its unit changes.
 */
export function draftProblems(draft: MaterialDraft, units: readonly Unit[], saved: Material | null = null): MaterialProblems {
  const problems: MaterialProblems = {};
  if (draft.name.trim() === "") problems.name = "Enter a name.";

  const unit = units.find((one) => one.key === draft.pricedUnit);
  const density = draft.density.trim();
  if (density !== "") {
    const problem = decimalProblem("price", density);
    if (problem) problems.density = problem;
  } else if (unit?.dimension === "mass" && !(saved?.density_g_cm3 === null && saved.priced_unit === draft.pricedUnit)) {
    problems.density = DENSITY_NEEDED;
  }

  if (draft.source === "feed") {
    if (unit && unit.dimension !== "mass") problems.pricedUnit = METAL_NEEDS_WEIGHT;
    if (draft.feedMetal === "") problems.feedMetal = "Pick a metal.";
    const percent = draft.addonPercent.trim();
    const percentProblem = percent === "" ? null : decimalProblem("percent", percent);
    if (percentProblem) problems.addonPercent = percentProblem;
    const amount = draft.addonAmount.trim();
    const amountProblem = amount === "" ? null : decimalProblem("amount", amount);
    if (amountProblem) problems.addonAmount = amountProblem;
    const fallback = draft.fallbackPrice.trim();
    const fallbackProblem = fallback === "" ? "Enter a fallback price." : decimalProblem("price", fallback);
    if (fallbackProblem) problems.fallbackPrice = fallbackProblem;
  } else {
    const price = draft.manualPrice.trim();
    const priceProblem = price === "" ? "Enter a price." : decimalProblem("price", price);
    if (priceProblem) problems.manualPrice = priceProblem;
  }
  return problems;
}

/** A blank add-on is none. */
const addon = (text: string) => (text.trim() === "" ? "0" : text.trim());

/** What `POST /catalog/materials` takes: no key, erp-api makes it from the name. */
export function createBody(draft: MaterialDraft): CreateMaterialBody {
  const common = {
    name: draft.name.trim(),
    priced_unit: draft.pricedUnit,
    density_g_cm3: draft.density.trim() === "" ? null : draft.density.trim(),
  };
  if (draft.source === "manual") return { ...common, price_source: "manual", manual_price: draft.manualPrice.trim() };
  return {
    ...common,
    price_source: "feed",
    feed_metal: draft.feedMetal,
    addon_percent: addon(draft.addonPercent),
    addon_amount: addon(draft.addonAmount),
    fallback_price: draft.fallbackPrice.trim(),
  };
}

/**
 * What `PATCH /catalog/materials/{id}` takes: only what changed. Switching the source sends `price_source` with everything the
 * new source needs, because erp-api checks the result is complete.
 */
export function updateBody(draft: MaterialDraft, material: Material): UpdateMaterialBody {
  const body: UpdateMaterialBody = {};
  const name = draft.name.trim();
  if (name !== material.name) body.name = name;
  if (draft.pricedUnit !== material.priced_unit) body.priced_unit = draft.pricedUnit;
  const density = draft.density.trim() === "" ? null : draft.density.trim();
  if (density !== material.density_g_cm3) body.density_g_cm3 = density;

  const switched = draft.source !== material.price_source;
  if (switched) body.price_source = draft.source;
  if (draft.source === "manual") {
    const price = draft.manualPrice.trim();
    if (switched || price !== material.manual_price) body.manual_price = price;
    return body;
  }
  if (switched || draft.feedMetal !== material.feed_metal) body.feed_metal = draft.feedMetal;
  if (switched || addon(draft.addonPercent) !== material.addon_percent) body.addon_percent = addon(draft.addonPercent);
  if (switched || addon(draft.addonAmount) !== material.addon_amount) body.addon_amount = addon(draft.addonAmount);
  if (switched || draft.fallbackPrice.trim() !== material.fallback_price) body.fallback_price = draft.fallbackPrice.trim();
  return body;
}
