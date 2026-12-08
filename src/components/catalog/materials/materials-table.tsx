"use client";

import { cn } from "cn";
import { Plus } from "lucide-react";
import type { MouseEvent } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { SearchField } from "@/components/orders/toolbar";
import { Button } from "@/components/ui/button";
import { Cell, Head, ListEmpty, ListLoading, NoMatch, plural } from "@/components/workflows/lists/list-tools";
import type { Material } from "@/lib/api/schema-types";
import { useFeedMetals, useMaterialsList, useUnitsList, type MaterialsView } from "@/lib/catalog/queries";
import { priceFrom, priceText, usageText } from "@/lib/catalog/words";
import { useMediaQuery } from "@/lib/use-media-query";
import { useNow } from "@/lib/use-now";

import { ShowRetired } from "../show-retired";

import { PriceSourceLine } from "./price-source";

/**
 * The Materials list on `/catalog/materials`: every material by name with its price as erp-api sends it, where that price
 * comes from and what uses it, from `GET /catalog/materials`. The search and Show retired are asked of erp-api, which starts
 * the list again from its first page; both are React state, so the address stays the same. A row's click, or Enter on its
 * name, opens that material's panel through `onOpen`. A material with no price says why.
 *
 * From 640px the name, Price, Price from and Used by are columns; below that a row is one stacked cell.
 */
export function MaterialsTable({ canWrite, view, onView, onOpen }: { canWrite: boolean; view: MaterialsView; onView: (view: MaterialsView) => void; onOpen: (id: string) => void }) {
  const list = useMaterialsList(view);
  const units = useUnitsList(true);
  const metals = useFeedMetals();
  const tablet = useMediaQuery("(min-width: 640px)");
  // "2 hours ago" is measured from a clock that's never earlier than erp-api's answer, and that moves on each minute.
  const ticking = useNow(60_000);
  const now = new Date(Math.max(ticking, list.dataUpdatedAt));

  function open(event: MouseEvent<HTMLTableRowElement>, material: Material) {
    // The name's button and the product links handle their own clicks.
    if ((event.target as HTMLElement).closest("button, a")) return;
    onOpen(material.id);
  }

  // A price says its unit, which the units' list tells: no row is drawn before it has come. The feed's metals only name the
  // metal in "Price from", so the rows don't wait for them; until they come (or if they can't) a row says "Follows a metal".
  const failure =
    list.isError && list.items.length === 0
      ? { error: list.error, retry: () => void list.refetch() }
      : units.isError
        ? { error: units.error, retry: () => void units.refetch() }
        : null;

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-1 pt-1 pb-3">
      <SearchField q={view.q === "" ? null : view.q} onSearch={(q) => onView({ ...view, q: q ?? "" })} label="Search materials" placeholder="Search materials by name" />
      <ShowRetired on={view.retired} onChange={(retired) => onView({ ...view, retired })} />
      <p aria-live="polite" className="ml-auto self-center text-caption text-ink-2 tabular-nums">
        {plural(list.items.length, "material")}
        {list.hasNextPage ? " so far" : ""}
      </p>
    </div>
  );

  if (failure) {
    return (
      <div className="px-1 pt-3">
        <LoadFailure error={failure.error} fallback="Materials couldn’t be loaded." onRetry={failure.retry} />
      </div>
    );
  }
  if (list.isPending || units.isPending) return <ListLoading label="Loading materials" />;

  const unitMap = new Map((units.data ?? []).map((unit) => [unit.key, unit]));
  const metalMap = metals.data === undefined ? null : new Map(metals.data.map((metal) => [metal.metal, metal]));
  const searching = view.q.trim() !== "";

  return (
    <>
      {toolbar}
      {metals.isError && (
        // Its own words, not erp-api's: what matters here is what the list can't say without the metals.
        <div className="flex flex-wrap items-center gap-3 px-1 pt-3">
          <p role="status" className="text-sm text-ink">
            The feed’s metals couldn’t be loaded, so a price that follows a metal doesn’t name it.
          </p>
          <Button type="button" variant="secondary" onClick={() => void metals.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {list.items.length === 0 ? (
        searching ? (
          <NoMatch noun="materials" view={{ q: view.q, status: "any" }} onClear={() => onView({ ...view, q: "" })} />
        ) : (
          <ListEmpty
            // With Show retired off the list can be empty while retired materials exist, so it doesn't claim there are none.
            title={view.retired ? "No materials yet" : "No active materials"}
            action={
              canWrite && (
                <Button className="min-h-11 md:min-h-0" onClick={() => onOpen("new")}>
                  <Plus aria-hidden />
                  New material
                </Button>
              )
            }
          >
            {view.retired
              ? "A material sets what a product is made of and what it costs."
              : "A material sets what a product is made of and what it costs. Retired ones show with Show retired."}
          </ListEmpty>
        )
      ) : (
        <>
          <table aria-busy={list.isPlaceholderData || undefined} className={cn("w-full border-collapse text-sm", list.isPlaceholderData && "opacity-60")}>
            <thead className="max-sm:sr-only">
              <tr>
                <Head className="sm:w-[24%]">Material</Head>
                {tablet && <Head className="sm:w-[16%]">Price</Head>}
                {tablet && <Head>Price from</Head>}
                {tablet && <Head className="sm:w-[22%]">Used by</Head>}
              </tr>
            </thead>
            <tbody>
              {list.items.map((material) => {
                const price = material.current_price ? priceText(material.current_price, unitMap) : "No price";
                const source = <PriceSourceLine source={priceFrom(material, metalMap, now)} />;
                return (
                  <tr
                    key={material.id}
                    onClick={(event) => open(event, material)}
                    className="cursor-pointer hover:bg-panel-soft has-[button[data-material-name]:focus-visible]:bg-panel-soft has-[button[data-material-name]:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]"
                  >
                    {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
                    <Cell className="w-full max-w-0 sm:w-[24%] sm:max-w-none">
                      <div className="flex min-w-0 flex-col gap-0.5 pointer-coarse:min-h-11 pointer-coarse:justify-center">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <button
                            type="button"
                            data-material-name
                            onClick={() => onOpen(material.id)}
                            className={cn("self-start text-left font-semibold outline-none [overflow-wrap:anywhere] hover:underline", material.active ? "text-ink" : "text-ink-2")}
                          >
                            {material.name}
                          </button>
                          {!material.active && <span className="text-caption font-medium text-ink-2">Retired</span>}
                        </div>
                        {!tablet && (
                          <>
                            <span className="text-ink tabular-nums">{price}</span>
                            <span className="text-caption">{source}</span>
                            <span className="text-caption text-ink-2">{usageText(material.used_by)}</span>
                          </>
                        )}
                      </div>
                    </Cell>
                    {tablet && <Cell className="text-ink tabular-nums [overflow-wrap:anywhere]">{price}</Cell>}
                    {tablet && <Cell>{source}</Cell>}
                    {tablet && <Cell className="text-ink [overflow-wrap:anywhere]">{usageText(material.used_by)}</Cell>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <ListEnd list={list} />
        </>
      )}
    </>
  );
}
