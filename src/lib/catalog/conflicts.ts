import { isApiProblem, type ApiProblem } from "@/lib/api/problem";
import type { OptionRule } from "@/lib/api/schema-types";

/**
 * Readers for erp-api's Catalog refusals. A refusal with a `code` carries what AMI needs as extension members
 * of the problem body (`common/errors/api-error.ts`). Each reader takes whatever a failed call threw and
 * returns null when it isn't that refusal, so a caller tries them in turn.
 */

/** A refusal with this status and `code`, or null. */
function conflictWith(error: unknown, status: number, test: (code: string) => boolean): ApiProblem | null {
  if (!isApiProblem(error) || error.status !== status || typeof error.code !== "string") return null;
  return test(error.code) ? error : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The item that already has the name: a 409 `name_taken` carries it under its kind (`material`, `option_value`,
 * `unit`...) in its normal response shape, retired or not (`catalog/names.ts:96-100`). A unit has a `key`
 * where the others have an `id`, so its `id` here is its key.
 */
export function nameTakenOf<K extends string>(error: unknown, kind: K): { id: string; name: string; active: boolean } | null {
  const problem = conflictWith(error, 409, (code) => code === "name_taken");
  const item = problem?.[kind];
  if (!isRecord(item)) return null;
  const id = typeof item.id === "string" ? item.id : item.key;
  if (typeof id !== "string" || typeof item.name !== "string" || typeof item.active !== "boolean") return null;
  return { id, name: item.name, active: item.active };
}

/**
 * What still uses the item being retired: a 409 `in_use` with `used_by`, whose lists differ by kind
 * (`catalog/retire.ts:30-36`). Pass it to `inUseGroups` for the words.
 */
export function inUseOf(error: unknown): Record<string, unknown> | null {
  const usedBy = conflictWith(error, 409, (code) => code === "in_use")?.used_by;
  return isRecord(usedBy) ? usedBy : null;
}

/**
 * What still uses a unit whose factor was changed: a 409 `unit_in_use` with `used_by` (`catalog/units.ts`,
 * `unit_in_use`). Pass it to `usageText` for the words.
 */
export function unitInUseOf(error: unknown): Record<string, unknown> | null {
  const usedBy = conflictWith(error, 409, (code) => code === "unit_in_use")?.used_by;
  return isRecord(usedBy) ? usedBy : null;
}

/**
 * A retired item picked for a field: a 409 `<kind>_retired` (`category_retired`, `material_retired`,
 * `option_value_retired`...) with the `path` of the field (`catalog/retire.ts:157-162`).
 */
export function retiredOf(error: unknown): { code: string; path: string } | null {
  const problem = conflictWith(error, 409, (code) => code.endsWith("_retired"));
  if (!problem || typeof problem.path !== "string" || typeof problem.code !== "string") return null;
  return { code: problem.code, path: problem.path };
}

const isRef = (value: unknown): value is { id: string; name: string; active: boolean } =>
  isRecord(value) && typeof value.id === "string" && typeof value.name === "string" && typeof value.active === "boolean";

/** One option rule as erp-api shows it (`value` and `targets` name their values), or null when what came isn't one. */
function ruleOf(item: unknown): OptionRule | null {
  if (!isRecord(item)) return null;
  const { id, kind, value_id: valueId, value, targets, target_value_ids: targetIds } = item;
  if (typeof id !== "string" || typeof valueId !== "string" || (kind !== "requires" && kind !== "excludes")) return null;
  if (!isRef(value) || !Array.isArray(targets) || !targets.every(isRef)) return null;
  if (!Array.isArray(targetIds) || !targetIds.every((one): one is string => typeof one === "string")) return null;
  return {
    id,
    kind,
    value_id: valueId,
    target_value_ids: targetIds,
    value: { id: value.id, name: value.name, active: value.active },
    targets: targets.map((target) => ({ id: target.id, name: target.name, active: target.active })),
  };
}

/**
 * A rule that can't be made: a 409 `rule_exists` (the same rule is there) or `rule_conflict` (the value would both require and
 * exclude a target), each with the existing `rule` that stands in the way (`catalog/options.service.ts`, `createRule`).
 */
export function ruleConflictOf(error: unknown): { code: "rule_exists" | "rule_conflict"; rule: OptionRule } | null {
  const problem = conflictWith(error, 409, (code) => code === "rule_exists" || code === "rule_conflict");
  const rule = ruleOf(problem?.rule);
  if (!problem || !rule) return null;
  return { code: problem.code === "rule_exists" ? "rule_exists" : "rule_conflict", rule };
}

function rulesOfConflict(error: unknown, code: string): OptionRule[] | null {
  const rules = conflictWith(error, 409, (found) => found === code)?.rules;
  if (!Array.isArray(rules)) return null;
  return rules.flatMap((item: unknown) => {
    const rule = ruleOf(item);
    return rule ? [rule] : [];
  });
}

/**
 * The rules that stop a value or group being retired: the top-level `rules` of a 409 `in_use` (an empty list when only products
 * block). Null when the refusal is something else, or has no `rules` at all.
 */
export function blockingRulesOf(error: unknown): OptionRule[] | null {
  return rulesOfConflict(error, "in_use");
}

/**
 * The rules that can't work if a value or group comes back: the `rules` of a 409 `rule_targets_retired`, each needing a value
 * that is retired. Null when the refusal is something else.
 */
export function brokenRulesOf(error: unknown): OptionRule[] | null {
  return rulesOfConflict(error, "rule_targets_retired");
}

/**
 * The ready-made products whose design file lacks a measure the category now needs: a 409 `measure_missing`
 * with their `products` (`catalog/products.service.ts:716-724`).
 */
export function measureMissingOf(error: unknown): { id: string; name: string }[] | null {
  const products = conflictWith(error, 409, (code) => code === "measure_missing")?.products;
  if (!Array.isArray(products)) return null;
  return products.flatMap((product: unknown) =>
    isRecord(product) && typeof product.id === "string" && typeof product.name === "string" ? [{ id: product.id, name: product.name }] : [],
  );
}
