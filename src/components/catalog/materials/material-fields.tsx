"use client";

import { TriangleAlert } from "lucide-react";
import { useId, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { Dimension, FeedMetal, Unit } from "@/lib/api/schema-types";
import type { MaterialDraft, MaterialProblems } from "@/lib/catalog/material-form";
import { DIMENSION_LABEL } from "@/lib/catalog/words";
import { unitSymbol } from "@/lib/pricing/words";

import { Segmented } from "../../workflows/sections/form-parts";

/** erp-api's material name: 1 to 200 characters. */
const NAME_LIMIT = 200;

/** What a material can be priced by, in the order the picker lists them. */
const PRICED: Dimension[] = ["mass", "volume", "count"];

/** A unit in the picker: its name, with its symbol when that says something more ("Gram (g)"). */
function unitLabel(unit: Unit): string {
  const symbol = unitSymbol(unit);
  return symbol.toLowerCase() === unit.name.toLowerCase() ? unit.name : `${unit.name} (${symbol})`;
}

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** Beside the problem, for the way out of it ("Open Brass"). */
  action?: ReactNode;
  children: (aria: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode;
}

/** A labelled field with its hint under it, and its problem in words after that, announced when it appears. */
function Field({ id, label, hint, error, action, children }: FieldProps) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter((one) => one !== null).join(" ");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ id, ...(error ? { "aria-invalid": true as const } : {}), ...(described ? { "aria-describedby": described } : {}) })}
      {hint && (
        <span id={`${id}-hint`} className="text-caption text-ink-2">
          {hint}
        </span>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <FieldError id={`${id}-error`}>{error}</FieldError>
          {action}
        </div>
      )}
    </div>
  );
}

/** A problem with a field: an icon and words, never colour alone. */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

/** A value shown as text where the person may not change it. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-caption font-medium text-ink">{label}</span>
      <span className="text-sm text-ink [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

export interface MaterialFieldsProps {
  draft: MaterialDraft;
  onChange: (patch: Partial<MaterialDraft>) => void;
  /** Problems by field, shown under it. A field's own problem goes when it's typed in again. */
  problems: MaterialProblems;
  /** Beside the name's problem: when the name is taken, the way to open the material that has it. */
  nameAction?: ReactNode;
  canWrite: boolean;
  currency: string;
  /** Every unit, retired ones too: null while they load. */
  units: { data: Unit[] | undefined; error: unknown; retry: () => void };
  /** The metals the feed follows: null while they load. */
  metals: { data: FeedMetal[] | undefined; error: unknown; retry: () => void };
}

/**
 * The fields of a material: its name, what it's priced per and its density, then where its price comes from: a fixed price,
 * or a metal the price follows, with an add-on and a fallback for while the feed has no price. Without `canWrite` they are
 * read, not changed. A decimal is the text typed, and is checked before anything is sent.
 */
export function MaterialFields({ draft, onChange, problems, nameAction, canWrite, currency, units, metals }: MaterialFieldsProps) {
  const uid = useId();
  const unit = units.data?.find((one) => one.key === draft.pricedUnit);
  const per = unit ? unitSymbol(unit) : "unit";
  const metalName = metals.data?.find((one) => one.metal === draft.feedMetal)?.name;

  function pickSource(source: MaterialDraft["source"]) {
    // A metal's price is per gram: a unit that isn't a weight can't carry it.
    const weight = unit?.dimension === "mass";
    onChange({ source, ...(source === "feed" && !weight ? { pricedUnit: "g" } : {}) });
  }

  /** The units a material can be priced in, by what they measure; a metal's only by weight. */
  const choices = (units.data ?? []).filter((one) => one.active && PRICED.includes(one.dimension) && (draft.source !== "feed" || one.dimension === "mass"));
  const kept = units.data !== undefined && !choices.some((one) => one.key === draft.pricedUnit);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4">
        <Field id={`${uid}-name`} label="Name" error={problems.name} action={nameAction}>
          {(aria) => (
            <Input
              {...aria}
              value={draft.name}
              readOnly={!canWrite}
              maxLength={NAME_LIMIT}
              autoComplete="off"
              onChange={(event) => onChange({ name: event.target.value })}
            />
          )}
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {canWrite ? (
            <Field id={`${uid}-unit`} label="Priced per" error={problems.pricedUnit}>
              {(aria) =>
                units.error && !units.data ? (
                  <LoadFailure error={units.error} fallback="The units couldn’t be loaded." onRetry={units.retry} />
                ) : (
                  <NativeSelect {...aria} className="pointer-coarse:h-11" value={draft.pricedUnit} onChange={(event) => onChange({ pricedUnit: event.target.value })}>
                    {units.data === undefined && <option value={draft.pricedUnit}>Loading…</option>}
                    {kept && <option value={draft.pricedUnit}>A retired unit</option>}
                    {PRICED.map((dimension) => {
                      const ofKind = choices.filter((one) => one.dimension === dimension);
                      return ofKind.length === 0 ? null : (
                        <optgroup key={dimension} label={DIMENSION_LABEL[dimension]}>
                          {ofKind.map((one) => (
                            <option key={one.key} value={one.key}>
                              {unitLabel(one)}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </NativeSelect>
                )
              }
            </Field>
          ) : (
            <Fact label="Priced per">{unit ? unit.name : units.data === undefined ? "Loading…" : "A removed unit"}</Fact>
          )}
          <Field id={`${uid}-density`} label="Density" hint="g/cm³, to price a model's volume by weight" error={problems.density}>
            {(aria) => (
              <Input {...aria} value={draft.density} readOnly={!canWrite} inputMode="decimal" autoComplete="off" onChange={(event) => onChange({ density: event.target.value })} />
            )}
          </Field>
        </div>
      </div>

      <div className="flex flex-col gap-4 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3 className="text-sm font-semibold">Price</h3>
          {canWrite ? (
            <Segmented
              label="Where the price comes from"
              value={draft.source}
              options={[
                { value: "manual", label: "Fixed price" },
                { value: "feed", label: "Follows a metal" },
              ]}
              onPick={pickSource}
            />
          ) : (
            <span className="text-sm font-medium text-ink">{draft.source === "feed" ? "Follows a metal" : "Fixed price"}</span>
          )}
        </div>

        {draft.source === "manual" ? (
          <Field id={`${uid}-price`} label="Price" hint={`${currency} / ${per}`} error={problems.manualPrice}>
            {(aria) => (
              <Input {...aria} value={draft.manualPrice} readOnly={!canWrite} inputMode="decimal" autoComplete="off" onChange={(event) => onChange({ manualPrice: event.target.value })} />
            )}
          </Field>
        ) : (
          <>
            {canWrite ? (
              <MetalChoice uid={uid} draft={draft} onChange={onChange} metals={metals} currency={currency} error={problems.feedMetal} />
            ) : (
              <Fact label="Metal">{metalName ?? (metals.data === undefined ? "Loading…" : "A metal no longer in the feed")}</Fact>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field id={`${uid}-percent`} label="Add-on" hint="% on top of the metal" error={problems.addonPercent}>
                {(aria) => (
                  <Input {...aria} value={draft.addonPercent} readOnly={!canWrite} placeholder="0" inputMode="decimal" autoComplete="off" onChange={(event) => onChange({ addonPercent: event.target.value })} />
                )}
              </Field>
              <Field id={`${uid}-amount`} label="Plus" hint={`${currency} / ${per}`} error={problems.addonAmount}>
                {(aria) => (
                  <Input {...aria} value={draft.addonAmount} readOnly={!canWrite} placeholder="0" inputMode="decimal" autoComplete="off" onChange={(event) => onChange({ addonAmount: event.target.value })} />
                )}
              </Field>
            </div>
            <Field id={`${uid}-fallback`} label="Fallback price" hint={`${currency} / ${per}, used until the feed has a price`} error={problems.fallbackPrice}>
              {(aria) => (
                <Input {...aria} value={draft.fallbackPrice} readOnly={!canWrite} inputMode="decimal" autoComplete="off" onChange={(event) => onChange({ fallbackPrice: event.target.value })} />
              )}
            </Field>
          </>
        )}
      </div>
    </div>
  );
}

/** The feed's metals, each with its price today, to pick one from: nobody types a metal. */
function MetalChoice({
  uid,
  draft,
  onChange,
  metals,
  currency,
  error,
}: Pick<MaterialFieldsProps, "draft" | "onChange" | "metals" | "currency"> & { uid: string; error: string | undefined }) {
  const list = metals.data;
  // No metal picked yet (a new material, or one switched from a fixed price) is not a metal gone from the feed.
  const named = draft.feedMetal === "" || (list?.some((one) => one.metal === draft.feedMetal) ?? true);
  const errorId = `${uid}-metal-error`;
  return (
    <fieldset aria-describedby={error ? errorId : undefined} className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-caption font-medium text-ink">Metal</legend>
      {list === undefined ? (
        metals.error ? (
          <LoadFailure error={metals.error} fallback="The metals couldn’t be loaded." onRetry={metals.retry} />
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Loading the metals…
          </p>
        )
      ) : (
        <>
          {list.map((metal) => (
            <MetalOption
              key={metal.metal}
              uid={uid}
              value={metal.metal}
              checked={draft.feedMetal === metal.metal}
              onPick={() => onChange({ feedMetal: metal.metal })}
              text={`${metal.name} · ${metal.price_per_gram === null ? `No price in ${currency} yet` : `${metal.price_per_gram} ${metal.currency ?? currency} / g today`}`}
            />
          ))}
          {!named && <MetalOption uid={uid} value={draft.feedMetal} checked onPick={() => {}} text="A metal no longer in the feed" />}
        </>
      )}
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </fieldset>
  );
}

function MetalOption({ uid, value, checked, onPick, text }: { uid: string; value: string; checked: boolean; onPick: () => void; text: string }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink has-[:checked]:border-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-violet pointer-coarse:min-h-11">
      <input type="radio" name={`${uid}-metal`} value={value} checked={checked} onChange={onPick} className="size-4 shrink-0 accent-ink" />
      <span className="[overflow-wrap:anywhere]">{text}</span>
    </label>
  );
}
