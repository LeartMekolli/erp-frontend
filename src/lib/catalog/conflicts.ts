import { isApiProblem, type ApiProblem } from "@/lib/api/problem";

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
