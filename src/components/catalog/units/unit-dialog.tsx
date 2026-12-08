"use client";

import { cn } from "cn";
import { useId, useRef, useState } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { FormMessage } from "@/components/auth/form-message";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Dimension, Unit } from "@/lib/api/schema-types";
import { nameTakenOf, unitInUseOf } from "@/lib/catalog/conflicts";
import { decimalProblem } from "@/lib/catalog/decimal";
import { useCreateUnit, useUpdateUnit } from "@/lib/catalog/queries";
import { DIMENSION_LABEL, factorLine, usageText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";
import { unitSymbol } from "@/lib/pricing/words";

/** What a unit can measure, in the order the Units page and the picker list them. */
export const DIMENSION_ORDER: readonly Dimension[] = ["mass", "volume", "area", "length", "count"];

/** erp-api's unit name: 1 to 100 characters. */
const NAME_LIMIT = 100;

interface Problems {
  name?: string;
  factor?: string;
}

/** The words under Factor when a unit in use is given another factor (`unit_in_use`). */
const factorLocked = (usedBy: Record<string, unknown>) => `Used by ${usageText(usedBy)}, so its factor can't change. Its name can.`;

export interface UnitDialogProps {
  /** The workspace's own unit to edit, or `null` for a new one. */
  unit: Unit | null;
  /** The unit each dimension's factors count in: its base. */
  dimensionBase: Map<Dimension, Unit>;
  onClose: () => void;
}

/**
 * New unit (name, what it measures, factor) and the edit of a workspace's own unit (name, factor; what it measures can't
 * change). Once the factor is valid the dialog says it back in words: "1 grain = 0.06479891 g". Nothing is sent before
 * Create or Save. A full-screen sheet on a phone.
 */
export function UnitDialog({ unit, dimensionBase, onClose }: UnitDialogProps) {
  const id = useId();
  const online = useOnline();
  const create = useCreateUnit();
  const update = useUpdateUnit();
  const sending = useRef(false);
  const [name, setName] = useState(unit?.name ?? "");
  const [dimension, setDimension] = useState<Dimension>(unit?.dimension ?? "mass");
  const [factor, setFactor] = useState(unit?.factor ?? "");
  const [problems, setProblems] = useState<Problems>({});
  const [message, setMessage] = useState<string | null>(null);
  const busy = create.isPending || update.isPending;

  const base = dimensionBase.get(dimension);
  const trimmed = name.trim();
  // A stray space around the factor isn't a mistake worth refusing, as in the material panel.
  const typedFactor = factor.trim();
  const factorOk = decimalProblem("factor", typedFactor) === null;
  const changed = unit === null || trimmed !== unit.name || typedFactor !== unit.factor;

  function change(patch: { name?: string; dimension?: Dimension; factor?: string }) {
    if (patch.name !== undefined) setName(patch.name);
    if (patch.dimension !== undefined) setDimension(patch.dimension);
    if (patch.factor !== undefined) setFactor(patch.factor);
    setMessage(null);
    setProblems((now) => ({ name: patch.name === undefined ? now.name : undefined, factor: patch.factor === undefined ? now.factor : undefined }));
  }

  function checked(): Problems {
    const found: Problems = {};
    if (trimmed === "") found.name = "Enter a name.";
    const bad = decimalProblem("factor", typedFactor);
    if (bad !== null) found.factor = bad;
    return found;
  }

  async function submit() {
    if (sending.current || !online || busy) return;
    const found = checked();
    if (found.name !== undefined || found.factor !== undefined) {
      setProblems(found);
      return;
    }
    sending.current = true;
    setMessage(null);
    try {
      if (unit === null) {
        await create.mutateAsync({ name: trimmed, dimension, factor: typedFactor });
      } else {
        await update.mutateAsync({
          key: unit.key,
          body: { ...(trimmed !== unit.name ? { name: trimmed } : {}), ...(typedFactor !== unit.factor ? { factor: typedFactor } : {}) },
        });
      }
      onClose();
    } catch (error) {
      refuse(error);
    } finally {
      sending.current = false;
    }
  }

  /** Puts erp-api's refusal where it belongs: a taken name under Name, a locked factor under Factor, the rest above the form. */
  function refuse(error: unknown) {
    const taken = nameTakenOf(error, "unit");
    const usedBy = unitInUseOf(error);
    if (isApiProblem(error) && error.status === 409 && error.code === "name_taken") {
      setProblems({ name: taken ? `${taken.name} already exists${taken.active ? "" : ", retired"}.` : "A unit with this name already exists." });
    } else if (usedBy !== null) {
      setProblems({ factor: factorLocked(usedBy) });
    } else if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
      const found: Problems = {};
      const rest: string[] = [];
      for (const item of error.errors) {
        if (item.path === "name") found.name = item.message;
        else if (item.path === "factor") found.factor = item.message;
        else rest.push(item.message);
      }
      setProblems(found);
      setMessage(rest.length > 0 ? rest.join(" ") : null);
    } else {
      setMessage(errorMessage(error));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent aria-describedby={undefined} className={cn(DIALOG_SHEET, "sm:max-w-md")}>
        <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{unit === null ? "New unit" : `Edit ${unit.name}`}</DialogTitle>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {message && <FormMessage tone="error">{message}</FormMessage>}
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
            <Field id={`${id}-name`} label="Name" error={problems.name}>
              {(aria) => <Input {...aria} value={name} maxLength={NAME_LIMIT} autoComplete="off" onChange={(event) => change({ name: event.target.value })} />}
            </Field>
            {unit === null ? (
              <Field id={`${id}-dimension`} label="What it measures">
                {(aria) => (
                  <NativeSelect {...aria} className="pointer-coarse:h-11" value={dimension} onChange={(event) => change({ dimension: event.target.value as Dimension })}>
                    {DIMENSION_ORDER.map((one) => (
                      <option key={one} value={one}>
                        {DIMENSION_LABEL[one]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            ) : (
              <p className="text-sm text-ink-2">{`Measures ${DIMENSION_LABEL[unit.dimension].toLowerCase()}. That can't change.`}</p>
            )}
            <Field id={`${id}-factor`} label="Factor" error={problems.factor} hint={base ? `How many ${unitSymbol(base)} one of it is, for example 1.55517384.` : undefined}>
              {(aria) => <Input {...aria} value={factor} inputMode="decimal" autoComplete="off" onChange={(event) => change({ factor: event.target.value })} />}
            </Field>
            {/* Always there, empty until the factor is valid: a live region added with its text isn't reliably announced. */}
            <p aria-live="polite" className="rounded-xl bg-panel-soft px-3.5 py-3 text-sm text-ink [overflow-wrap:anywhere] empty:hidden">
              {base && factorOk && trimmed !== "" ? factorLine(trimmed, typedFactor, base) : null}
            </p>
          </fieldset>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className="pointer-coarse:h-11" disabled={!online || busy || !changed} aria-busy={busy || undefined}>
              {unit === null ? (busy ? "Creating…" : "Create") : busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
