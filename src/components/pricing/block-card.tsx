"use client";

import { ArrowDown, ArrowUp, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { Material, PriceBlock, Unit } from "@/lib/api/schema-types";
import { BLOCK_LABEL, PRICEABLE_MEASURES, unitsFor, withMeasure, type BlockKind, type FieldError } from "@/lib/pricing/editor";
import { measureName, type Measure } from "@/lib/pricing/words";

/** What each kind of block is, in a few words, under its name. */
const WHAT: Record<BlockKind, string> = {
  material: "what the piece is made of",
  machine_time: "the machine's minutes, at its hourly rate",
  labour: "someone's minutes, at their hourly rate",
  per_measure: "a price for each unit of a measure",
  fixed: "the same amount on every piece",
  setup: "per production run, shared by the quantity",
  batch: "pieces that share one batch, such as a casting tree",
};

/** The fields each kind of block shows; an error on any other field is shown at the top of the card. */
const FIELDS: Record<BlockKind, string[]> = {
  material: ["source", "basis", "loss_percent"],
  machine_time: ["base_minutes", "per", "per.minutes", "per.unit", "per.measure", "hourly_rate"],
  labour: ["base_minutes", "per", "per.minutes", "per.unit", "per.measure", "hourly_rate"],
  per_measure: ["rate", "unit", "measure"],
  fixed: ["amount"],
  setup: ["amount"],
  batch: ["size", "cost_per_batch", "material", "material.source", "material.amount", "material.unit"],
};

/** The id of one field of one block, so the editor can move focus to the first one with a problem. */
export function fieldId(block: number, field: string): string {
  return `price-block-${block}-${field.replace(/\./g, "-")}`;
}

const CONFIGURATION = "configuration";

type Source = { configuration: true } | { material_id: string };
type TimeBlock = Extract<PriceBlock, { kind: "machine_time" | "labour" }>;
type BatchBlock = Extract<PriceBlock, { kind: "batch" }>;

interface Place {
  index: number;
  /** The block's name as the fields' labels carry it ("Labour", "Fixed per piece 2"). */
  title: string;
  errors: FieldError[];
}

function Problem({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-caption text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** A text field of a block. Its accessible name starts with the block's name: "Labour hourly rate". */
function TextField({
  place,
  field,
  label,
  name = label.toLowerCase(),
  value,
  suffix,
  onChange,
}: {
  place: Place;
  field: string;
  label: string;
  name?: string;
  value: string;
  suffix?: string;
  onChange: (value: string) => void;
}) {
  const id = fieldId(place.index, field);
  const error = place.errors.find((one) => one.field === field);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          aria-label={`${place.title} ${name}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={suffix ? "pr-20" : undefined}
        />
        {suffix && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-caption text-ink-2">
            {suffix}
          </span>
        )}
      </div>
      {error && <Problem id={`${id}-error`}>{error.text}</Problem>}
    </div>
  );
}

/** A choice field of a block, named the same way. */
function SelectField({
  place,
  field,
  label,
  name = label.toLowerCase(),
  value,
  onChange,
  children,
}: {
  place: Place;
  field: string;
  label: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = fieldId(place.index, field);
  const error = place.errors.find((one) => one.field === field);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        aria-label={`${place.title} ${name}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </NativeSelect>
      {error && <Problem id={`${id}-error`}>{error.text}</Problem>}
    </div>
  );
}

/** "The order's material", then every material of the catalogue; a material that was removed keeps its place as such. */
function SourceOptions({ source, materials }: { source: Source; materials: Material[] }) {
  const named = "material_id" in source ? source.material_id : "";
  return (
    <>
      {named === "" && "material_id" in source && (
        <option value="" disabled>
          Pick a material
        </option>
      )}
      <option value={CONFIGURATION}>The order&rsquo;s material</option>
      {named !== "" && !materials.some((material) => material.id === named) && <option value={named}>A removed material</option>}
      {materials.map((material) => (
        <option key={material.id} value={material.id}>
          {material.name}
        </option>
      ))}
    </>
  );
}

const sourceValue = (source: Source) => ("material_id" in source ? source.material_id : CONFIGURATION);
const sourceOf = (value: string): Source => (value === CONFIGURATION ? { configuration: true } : { material_id: value });

function UnitOptions({ units, value }: { units: Unit[]; value: string }) {
  return (
    <>
      <option value="" disabled>
        Pick a unit
      </option>
      {value !== "" && !units.some((unit) => unit.key === value) && <option value={value}>A removed unit</option>}
      {units.map((unit) => (
        <option key={unit.key} value={unit.key}>
          {unit.name}
        </option>
      ))}
    </>
  );
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function MeasureOptions() {
  return (
    <>
      {PRICEABLE_MEASURES.map((measure) => (
        <option key={measure} value={measure}>
          {capital(measureName(measure))}
        </option>
      ))}
    </>
  );
}

const MASS_OR_VOLUME: Unit["dimension"][] = ["mass", "volume"];

/** A time block without its "plus time per measure". */
function withoutPer(block: TimeBlock): PriceBlock {
  const base = { base_minutes: block.base_minutes, hourly_rate: block.hourly_rate };
  return block.kind === "labour" ? { kind: "labour", ...base } : { kind: "machine_time", ...base };
}

function SubBlock({ title, action, children }: { title: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption font-medium text-ink">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

function TimeFields({
  place,
  block,
  units,
  currency,
  onChange,
}: {
  place: Place;
  block: TimeBlock;
  units: Unit[];
  currency: string;
  onChange: (block: PriceBlock) => void;
}) {
  const per = block.per;
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField place={place} field="base_minutes" label="Base time" value={block.base_minutes} suffix="min" onChange={(value) => onChange({ ...block, base_minutes: value })} />
        <TextField
          place={place}
          field="hourly_rate"
          label="Hourly rate"
          value={block.hourly_rate}
          suffix={`${currency} an hour`}
          onChange={(value) => onChange({ ...block, hourly_rate: value })}
        />
      </div>
      {per ? (
        <SubBlock
          title="Plus time per measure"
          action={
            <Button
              type="button"
              variant="ghost"
              aria-label={`Remove ${place.title} time per measure`}
              className="h-9 px-3 pointer-coarse:h-11"
              onClick={() => onChange(withoutPer(block))}
            >
              Remove
            </Button>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <TextField
              place={place}
              field="per.minutes"
              label="Extra minutes"
              value={per.minutes}
              suffix="min"
              onChange={(value) => onChange({ ...block, per: { ...per, minutes: value } })}
            />
            <SelectField
              place={place}
              field="per.unit"
              label="For each"
              name="extra time unit"
              value={per.unit}
              onChange={(value) => onChange({ ...block, per: { ...per, unit: value } })}
            >
              <UnitOptions units={unitsFor(per.measure, units)} value={per.unit} />
            </SelectField>
            <SelectField
              place={place}
              field="per.measure"
              label="Of"
              name="extra time measure"
              value={per.measure}
              onChange={(value) => onChange(withMeasure(block, value as Measure, units))}
            >
              <MeasureOptions />
            </SelectField>
          </div>
        </SubBlock>
      ) : (
        <div className="mt-3">
          <Button
            type="button"
            variant="secondary"
            className="h-9 px-3 pointer-coarse:h-11"
            aria-label={`${place.title} add time per measure`}
            onClick={() => onChange({ ...block, per: { measure: "surface_area", unit: "", minutes: "" } })}
          >
            <Plus aria-hidden />
            Add time per measure
          </Button>
        </div>
      )}
    </>
  );
}

function BatchFields({
  place,
  block,
  units,
  materials,
  currency,
  onChange,
}: {
  place: Place;
  block: BatchBlock;
  units: Unit[];
  materials: Material[];
  currency: string;
  onChange: (block: PriceBlock) => void;
}) {
  const lost = block.material;
  const lostUnits = units.filter((unit) => MASS_OR_VOLUME.includes(unit.dimension));
  // The block holds the size as a number, so the field keeps what was typed ("1a" stays "1a" until Save marks it).
  const [sizeText, setSizeText] = useState(() => (Number.isNaN(block.size) ? "" : String(block.size)));
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          place={place}
          field="size"
          label="Pieces per batch"
          value={sizeText}
          onChange={(value) => {
            setSizeText(value);
            onChange({ ...block, size: /^\d+$/.test(value) ? Number(value) : Number.NaN });
          }}
        />
        <TextField
          place={place}
          field="cost_per_batch"
          label="Cost per batch"
          value={block.cost_per_batch}
          suffix={currency}
          onChange={(value) => onChange({ ...block, cost_per_batch: value })}
        />
      </div>
      {lost ? (
        <SubBlock
          title="Material lost per batch"
          action={
            <Button
              type="button"
              variant="ghost"
              aria-label={`Remove ${place.title} material lost per batch`}
              className="h-9 px-3 pointer-coarse:h-11"
              onClick={() => onChange({ kind: "batch", size: block.size, cost_per_batch: block.cost_per_batch })}
            >
              Remove
            </Button>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SelectField
              place={place}
              field="material.source"
              label="Which material"
              name="lost material"
              value={sourceValue(lost.source)}
              onChange={(value) => onChange({ ...block, material: { ...lost, source: sourceOf(value) } })}
            >
              <SourceOptions source={lost.source} materials={materials} />
            </SelectField>
            <TextField
              place={place}
              field="material.amount"
              label="Amount"
              name="lost amount"
              value={lost.amount}
              onChange={(value) => onChange({ ...block, material: { ...lost, amount: value } })}
            />
            <SelectField
              place={place}
              field="material.unit"
              label="Unit"
              name="lost unit"
              value={lost.unit}
              onChange={(value) => onChange({ ...block, material: { ...lost, unit: value } })}
            >
              <UnitOptions units={lostUnits} value={lost.unit} />
            </SelectField>
          </div>
        </SubBlock>
      ) : (
        <div className="mt-3">
          <Button
            type="button"
            variant="secondary"
            className="h-9 px-3 pointer-coarse:h-11"
            aria-label={`${place.title} add material lost per batch`}
            onClick={() => onChange({ ...block, material: { source: { configuration: true }, amount: "", unit: "" } })}
          >
            <Plus aria-hidden />
            Add material lost per batch
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * One block of a price as a card (mock A): its name and what it is, move up and down and remove, then its fields in
 * words. Every field's accessible name starts with the block's name ("Labour hourly rate"). `errors` are this block's
 * own, each shown under the field it names; one on a field the card doesn't show sits at the top of the card.
 */
export function BlockCard({
  block,
  index,
  count,
  title = BLOCK_LABEL[block.kind],
  currency = "",
  errors,
  units,
  materials,
  onChange,
  onMove,
  onRemove,
}: {
  block: PriceBlock;
  index: number;
  count: number;
  /** The block's name when two of one kind exist ("Fixed per piece 2"); the kind's name by default. */
  title?: string;
  currency?: string;
  errors: FieldError[];
  units: Unit[];
  materials: Material[];
  onChange: (block: PriceBlock) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const place: Place = { index, title, errors };
  const shown = FIELDS[block.kind];
  const loose = errors.filter((error) => !shown.includes(error.field));
  const headingId = `price-block-${index}-title`;
  const tool = "pointer-coarse:size-11";

  return (
    <div role="group" aria-labelledby={headingId} className="rounded-xl border border-line bg-card p-3.5">
      <div className="mb-3 flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <b id={headingId} className="text-sm font-semibold text-ink">
            {title}
          </b>
          <span className="text-caption text-ink-2">{WHAT[block.kind]}</span>
        </div>
        <div className="-mt-1 -mr-1 flex shrink-0">
          <Button id={fieldId(index, "move-up")} type="button" variant="ghost" size="icon-sm" aria-label={`Move ${title} up`} disabled={index === 0} onClick={() => onMove(-1)} className={tool}>
            <ArrowUp aria-hidden />
          </Button>
          <Button id={fieldId(index, "move-down")} type="button" variant="ghost" size="icon-sm" aria-label={`Move ${title} down`} disabled={index === count - 1} onClick={() => onMove(1)} className={tool}>
            <ArrowDown aria-hidden />
          </Button>
          <Button id={fieldId(index, "remove")} type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${title}`} onClick={onRemove} className={tool}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>

      {loose.length > 0 && (
        <ul className="mb-3 flex flex-col gap-1">
          {loose.map((error) => (
            <li key={`${error.field}:${error.text}`}>
              <Problem id={`price-block-${index}-loose-${error.field.replace(/\./g, "-")}`}>{error.text}</Problem>
            </li>
          ))}
        </ul>
      )}

      {block.kind === "material" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SelectField
            place={place}
            field="source"
            label="Which material"
            value={sourceValue(block.source)}
            onChange={(value) => onChange({ ...block, source: sourceOf(value) })}
          >
            <SourceOptions source={block.source} materials={materials} />
          </SelectField>
          <SelectField
            place={place}
            field="basis"
            label="Charged by"
            value={block.basis}
            onChange={(value) => onChange({ ...block, basis: value as typeof block.basis })}
          >
            <option value="weight">Weight</option>
            <option value="volume">Volume</option>
            <option value="piece">Piece</option>
          </SelectField>
          <TextField place={place} field="loss_percent" label="Loss" value={block.loss_percent} suffix="%" onChange={(value) => onChange({ ...block, loss_percent: value })} />
        </div>
      )}

      {(block.kind === "machine_time" || block.kind === "labour") && (
        <TimeFields place={place} block={block} units={units} currency={currency} onChange={onChange} />
      )}

      {block.kind === "per_measure" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TextField place={place} field="rate" label="Rate" value={block.rate} suffix={currency} onChange={(value) => onChange({ ...block, rate: value })} />
          <SelectField place={place} field="unit" label="For each" name="unit" value={block.unit} onChange={(value) => onChange({ ...block, unit: value })}>
            <UnitOptions units={unitsFor(block.measure, units)} value={block.unit} />
          </SelectField>
          <SelectField
            place={place}
            field="measure"
            label="Of"
            name="measure"
            value={block.measure}
            onChange={(value) => onChange(withMeasure(block, value as Measure, units))}
          >
            <MeasureOptions />
          </SelectField>
        </div>
      )}

      {block.kind === "fixed" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField place={place} field="amount" label="Amount" value={block.amount} suffix={currency} onChange={(value) => onChange({ ...block, amount: value })} />
        </div>
      )}

      {block.kind === "setup" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField place={place} field="amount" label="Amount per run" name="amount" value={block.amount} suffix={currency} onChange={(value) => onChange({ ...block, amount: value })} />
        </div>
      )}

      {block.kind === "batch" && <BatchFields place={place} block={block} units={units} materials={materials} currency={currency} onChange={onChange} />}
    </div>
  );
}
