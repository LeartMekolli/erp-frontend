"use client";

import { ChevronDown, ShieldAlert, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "cn";

import { Checkbox } from "@/components/ui/checkbox";
import type { PermissionInfo } from "@/lib/api/schema-types";
import { missingRequires } from "@/lib/settings/grants";

/** One of erp-api's permission areas, with its permissions in display order. */
export interface PermissionArea {
  key: string;
  name: string;
  permissions: PermissionInfo[];
}

/** The catalogue's areas in the order erp-api sends them (`GET /permissions` is in display order). */
export function areasOf(catalogue: readonly PermissionInfo[]): PermissionArea[] {
  const areas = new Map<string, PermissionArea>();
  for (const entry of catalogue) {
    const area = areas.get(entry.area.key) ?? { key: entry.area.key, name: entry.area.name, permissions: [] };
    area.permissions.push(entry);
    areas.set(entry.area.key, area);
  }
  return [...areas.values()];
}

const DONT_HOLD = " You don't hold this, so you can't give it.";

interface ChecklistProps {
  catalogue: PermissionInfo[];
  ticked: ReadonlySet<string>;
  /** Ticks or unticks a permission. Absent, the list is read only: every tick shows and none can change. */
  onToggle?: (key: string) => void;
  /** Whether the signed-in person may give this permission (`permissionGrantable`). */
  grantable: (key: string) => boolean;
  /** `open`: every area shown, headings sticking as they pass (768px and up). `fold`: one area open at a time (phone). */
  layout: "open" | "fold";
  /** While saving: every tick is held as it is. */
  disabled?: boolean;
}

/**
 * A role's permissions grouped by erp-api's areas, in erp-api's order (Roles mock shots 2 to 5 and 10): each
 * area a heading with "{n} of {m}" ticked, then a row per permission with its tick, name and description,
 * and "Sensitive" with a shield where erp-api says so. Each area is a `data-area` section, so the area row
 * can scroll to it. While editing, a permission the signed-in person doesn't hold has a greyed tick and
 * says why, and a ticked permission without one it `requires` says "Needs {name}" under it.
 */
export function PermissionChecklist({ catalogue, ticked, onToggle, grantable, layout, disabled = false }: ChecklistProps) {
  const id = useId();
  const areas = areasOf(catalogue);
  const names = new Map(catalogue.map((entry) => [entry.key, entry.name]));
  const needs = missingRequires(ticked, catalogue);
  const [openArea, setOpenArea] = useState<string | null>(() => areas[0]?.key ?? null);

  const rows = (area: PermissionArea, listId?: string) => (
    <ul id={listId} className="flex flex-col">
      {area.permissions.map((entry) => (
        <PermissionRow
          key={entry.key}
          box={`${id}-${entry.key}`}
          entry={entry}
          on={ticked.has(entry.key)}
          onToggle={onToggle}
          disabled={disabled}
          may={grantable(entry.key)}
          needs={(needs.get(entry.key) ?? []).flatMap((key) => names.get(key) ?? [])}
        />
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col">
      {areas.map((area) => {
        const count = `${area.permissions.filter((entry) => ticked.has(entry.key)).length} of ${area.permissions.length}`;
        const head = `${id}-${area.key}`;
        if (layout === "fold") {
          const open = openArea === area.key;
          return (
            <section key={area.key} data-area={area.key} className="border-b border-line last:border-b-0">
              <h3 className="m-0">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={open ? `${head}-list` : undefined}
                  onClick={() => setOpenArea(open ? null : area.key)}
                  className="flex min-h-13 w-full cursor-pointer items-center gap-2.5 py-3 text-left outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet"
                >
                  <span className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{area.name}</span>
                  {/* A space, so the button reads "Payments 1 of 7"; the flex row hides it. */}{" "}
                  <span className="text-caption font-normal text-ink-2">{count}</span>
                  <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-ink-2 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
                </button>
              </h3>
              {open && <div className="border-t border-line">{rows(area, `${head}-list`)}</div>}
            </section>
          );
        }
        return (
          <section key={area.key} data-area={area.key} aria-labelledby={head}>
            <div className="sticky top-0 z-[1] flex items-baseline justify-between gap-3 border-b border-line bg-card pt-5 pb-2">
              <h3 id={head} className="m-0 text-[15px] font-semibold text-ink">
                {area.name}
              </h3>
              <span className="text-caption text-ink-2">{count}</span>
            </div>
            {rows(area)}
          </section>
        );
      })}
    </div>
  );
}

function PermissionRow({
  box,
  entry,
  on,
  onToggle,
  disabled,
  may,
  needs,
}: {
  box: string;
  entry: PermissionInfo;
  on: boolean;
  onToggle?: (key: string) => void;
  disabled: boolean;
  may: boolean;
  /** The names of the permissions it requires that aren't ticked. */
  needs: string[];
}) {
  const editing = onToggle !== undefined;
  // Only while editing does a permission someone can't give say so; read only, nothing can be ticked anyway.
  const cant = editing && !may;
  const described = [entry.sensitive && `${box}-sensitive`, `${box}-about`, needs.length > 0 && `${box}-needs`].filter(Boolean).join(" ");

  return (
    // On a touch screen the box takes 44px; the row's extra padding keeps that inside its own row.
    <li className="flex items-start gap-3 border-b border-line py-2.5 last:border-b-0 pointer-coarse:py-3">
      <Checkbox
        id={box}
        checked={on}
        disabled={!editing || cant || disabled}
        onCheckedChange={() => onToggle?.(entry.key)}
        aria-describedby={described}
        className="mt-0.5 pointer-coarse:after:-inset-x-3.5 pointer-coarse:after:-inset-y-3.5"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <label htmlFor={box} className={cn("text-sm font-medium [overflow-wrap:anywhere]", cant ? "text-ink-2" : "text-ink")}>
            {entry.name}
          </label>
          {entry.sensitive && (
            <span id={`${box}-sensitive`} data-sensitive className="inline-flex items-center gap-1 text-caption font-medium whitespace-nowrap text-violet-ink">
              <ShieldAlert aria-hidden className="size-3.5" />
              Sensitive
            </span>
          )}
        </div>
        <p id={`${box}-about`} className="mt-0.5 text-caption/snug text-ink-2">
          {/* One string: a space at the start of a child span is dropped from the accessible description. */}
          {cant ? `${entry.description}${DONT_HOLD}` : entry.description}
        </p>
        {needs.length > 0 && (
          <div id={`${box}-needs`} className="mt-1 flex flex-col gap-0.5">
            {needs.map((name) => (
              <p key={name} className="flex items-center gap-1 text-caption font-medium text-warn">
                <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
                {`Needs ${name}`}
              </p>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}
