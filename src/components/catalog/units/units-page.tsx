"use client";

import { TriangleAlert, Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useRef, useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { ListEmpty, ListLoading, plural } from "@/components/workflows/lists/list-tools";
import { errorMessage } from "@/lib/api/error-message";
import type { Dimension, Unit } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { inUseOf } from "@/lib/catalog/conflicts";
import { useUnitsList, useUpdateUnit } from "@/lib/catalog/queries";
import { DIMENSION_LABEL } from "@/lib/catalog/words";
import { unitSymbol } from "@/lib/pricing/words";
import { useOnline } from "@/lib/query/use-online";

import { CatalogFrame } from "../catalog-frame";
import { RetireDialog } from "../retire-dialog";
import { ShowRetired } from "../show-retired";

import { DIMENSION_ORDER, UnitDialog } from "./unit-dialog";

/** `/catalog/units`: the units prices are counted in, grouped by what they measure. Without `catalog.read` the page isn't found. */
export function UnitsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "catalog.read")) notFound();
  return <UnitsList canWrite={can(me, "catalog.write")} />;
}

/** What the dialog is for: a new unit, or the edit of one of the workspace's own. */
type Editing = { unit: Unit | null };

/**
 * One panel for each thing a unit can measure, each unit with its factor to the group's base unit. Which dialog is open and
 * Show retired are React state, so the address stays `/catalog/units`. Built-in units can't be changed; the workspace's own
 * are marked Yours and can be edited, retired and, once retired, brought back.
 */
function UnitsList({ canWrite }: { canWrite: boolean }) {
  const online = useOnline();
  const update = useUpdateUnit();
  const sending = useRef(false);
  const [retired, setRetired] = useState(false);
  const units = useUnitsList(retired);
  const [editing, setEditing] = useState<Editing | null>(null);
  // The unit last asked about stays after the dialog closes, so its name doesn't vanish while the dialog fades out.
  const [retiring, setRetiring] = useState<Unit | null>(null);
  const [asking, setAsking] = useState(false);
  const [retireRefusal, setRetireRefusal] = useState<Record<string, unknown> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const all = units.data ?? [];
  // A built-in unit with factor 1 is what its group counts in (gram, piece...).
  const dimensionBase = new Map<Dimension, Unit>();
  for (const unit of all) if (unit.seeded && unit.factor === "1" && !dimensionBase.has(unit.dimension)) dimensionBase.set(unit.dimension, unit);

  /** Retires the unit. While something still uses it erp-api refuses, and the dialog says what; nothing changes. */
  async function retire(unit: Unit) {
    if (sending.current || !online) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ key: unit.key, body: { active: false } });
      setAsking(false);
    } catch (error) {
      const stillUsed = inUseOf(error);
      if (stillUsed !== null) {
        setRetireRefusal(stillUsed);
      } else {
        setAsking(false);
        setProblem(errorMessage(error));
      }
    } finally {
      sending.current = false;
    }
  }

  async function bringBack(unit: Unit) {
    if (sending.current || !online) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ key: unit.key, body: { active: true } });
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      sending.current = false;
    }
  }

  const newUnit = (
    <Button className="min-h-11 md:min-h-0" onClick={() => setEditing({ unit: null })}>
      <Plus aria-hidden />
      New unit
    </Button>
  );

  return (
    <CatalogFrame title="Units" action={canWrite && newUnit}>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <ShowRetired on={retired} onChange={setRetired} />
        <p aria-live="polite" className="ml-auto self-center text-caption text-ink-2 tabular-nums">
          {units.data ? plural(all.length, "unit") : ""}
        </p>
      </div>
      {problem && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      )}
      {units.isError ? (
        <section aria-label="Units" className="rounded-[20px] bg-card p-3">
          <LoadFailure error={units.error} fallback="Units couldn’t be loaded." onRetry={() => void units.refetch()} />
        </section>
      ) : units.isPending ? (
        <section aria-label="Units" className="rounded-[20px] bg-card p-3">
          <ListLoading label="Loading units" />
        </section>
      ) : all.length === 0 ? (
        <section aria-label="Units" className="rounded-[20px] bg-card p-3">
          <ListEmpty title="No units yet" action={canWrite && newUnit}>
            A unit says what a price or a size is counted in.
          </ListEmpty>
        </section>
      ) : (
        DIMENSION_ORDER.map((dimension) => {
          const ofKind = all.filter((unit) => unit.dimension === dimension);
          if (ofKind.length === 0) return null;
          const base = dimensionBase.get(dimension);
          return (
            <section key={dimension} aria-label={DIMENSION_LABEL[dimension]} className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
              <h2 className="px-1 pt-1 pb-2 text-sm font-semibold">{DIMENSION_LABEL[dimension]}</h2>
              <ul className="flex flex-col">
                {ofKind.map((unit) => (
                  <UnitRow
                    key={unit.key}
                    unit={unit}
                    base={base}
                    canWrite={canWrite}
                    online={online}
                    onEdit={() => setEditing({ unit })}
                    onRetire={() => {
                      setRetireRefusal(null);
                      setRetiring(unit);
                      setAsking(true);
                    }}
                    onBringBack={() => void bringBack(unit)}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}

      {editing && <UnitDialog unit={editing.unit} dimensionBase={dimensionBase} onClose={() => setEditing(null)} />}
      <RetireDialog
        open={asking && retiring !== null}
        name={retiring?.name ?? ""}
        kind="unit"
        refusal={retireRefusal}
        busy={update.isPending}
        onConfirm={() => {
          if (retiring) void retire(retiring);
        }}
        onClose={() => setAsking(false)}
      />
    </CatalogFrame>
  );
}

/** One unit: "Kilogram = 1000 g", or "Gram (base)" for the unit its group counts in, with its marks and what may be done to it. */
function UnitRow({
  unit,
  base,
  canWrite,
  online,
  onEdit,
  onRetire,
  onBringBack,
}: {
  unit: Unit;
  base: Unit | undefined;
  canWrite: boolean;
  online: boolean;
  onEdit: () => void;
  onRetire: () => void;
  onBringBack: () => void;
}) {
  const text = unit.key === base?.key ? `${unit.name} (base)` : base ? `${unit.name} = ${unit.factor} ${unitSymbol(base)}` : `${unit.name} = ${unit.factor}`;
  const mine = !unit.seeded;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-1 py-2 last:border-b-0 pointer-coarse:min-h-11">
      <span className={unit.active ? "min-w-0 flex-1 text-sm text-ink [overflow-wrap:anywhere]" : "min-w-0 flex-1 text-sm text-ink-2 [overflow-wrap:anywhere]"}>{text}</span>
      {mine && <span className="text-caption font-medium text-ink-2">Yours</span>}
      {!unit.active && <span className="text-caption font-medium text-ink-2">Retired</span>}
      {mine && canWrite && (
        <span className="flex items-center gap-1">
          {unit.active ? (
            <>
              <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" aria-label={`Edit ${unit.name}`} onClick={onEdit}>
                Edit
              </Button>
              <Button type="button" variant="ghost" className="h-9 px-3 pointer-coarse:h-11" aria-label={`Retire ${unit.name}`} disabled={!online} onClick={onRetire}>
                Retire
              </Button>
            </>
          ) : (
            <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" aria-label={`Bring back ${unit.name}`} disabled={!online} onClick={onBringBack}>
              Bring back
            </Button>
          )}
        </span>
      )}
    </li>
  );
}
