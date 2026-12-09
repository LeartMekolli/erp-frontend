"use client";

import type { FieldControlProps } from "@/components/auth/field";
import { NativeSelect } from "@/components/ui/native-select";
import { useEveryMaterial, useMaterial } from "@/lib/catalog/queries";

/**
 * The materials a value can pick: every active one, and the value's current one when it has been retired (named from its own
 * record, marked "(retired)"), so a value never shows a material it hasn't. `label` is the current material in words, `null`
 * for none, and `loading` is true until the list has come.
 */
export function useMaterialChoices(current: string | null) {
  const every = useEveryMaterial();
  const known = current !== null && every.data?.some((material) => material.id === current);
  // Only a material the active list doesn't hold is asked for by itself: it's the retired one.
  const lookup = current !== null && every.data !== undefined && !known;
  const retired = useMaterial(lookup ? current : null);
  const retiredLabel = lookup ? `${retired.data?.name ?? "This material"} (retired)` : null;
  const choices = [
    ...(every.data ?? []).map((material) => ({ id: material.id, label: material.name })),
    ...(current !== null && retiredLabel !== null ? [{ id: current, label: retiredLabel }] : []),
  ];
  const label = current === null ? null : (choices.find((choice) => choice.id === current)?.label ?? null);
  return { choices, label, loading: every.isPending, failed: every.isError, retry: () => void every.refetch() };
}

/** The material a value picks, as words: its name, "(retired)" after a retired one, "None" for no material. */
export function MaterialName({ id }: { id: string | null }) {
  const { label, loading } = useMaterialChoices(id);
  if (id === null) return <>None</>;
  return <>{label ?? (loading ? "…" : "A material")}</>;
}

/**
 * The picker of a value's material: "No material" first, then the active materials by the order erp-api gives them, and the
 * saved one if it is retired (`saved`, which stays listed after the person picks another). `value` is a material's id, `""` for none.
 */
export function MaterialSelect({ value, saved = null, onChange, ...aria }: FieldControlProps & { value: string; saved?: string | null; onChange: (id: string) => void }) {
  const { choices, loading } = useMaterialChoices(saved);
  return (
    <NativeSelect {...aria} className="pointer-coarse:h-11" value={value} disabled={loading} onChange={(event) => onChange(event.target.value)}>
      <option value="">No material</option>
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.label}
        </option>
      ))}
    </NativeSelect>
  );
}
