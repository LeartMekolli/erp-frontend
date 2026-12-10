"use client";

import { cn } from "cn";
import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useCallback, useRef, useState, type MouseEvent } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Cell, Head, ListEmpty, ListLoading, plural } from "@/components/workflows/lists/list-tools";
import type { Category } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { measuresText } from "@/lib/catalog/categories";
import { useCategories } from "@/lib/catalog/queries";
import { useMediaQuery } from "@/lib/use-media-query";

import { CatalogFrame } from "../catalog-frame";
import { ShowRetired } from "../show-retired";

import { CategoryPanel } from "./category-panel";

/** `/catalog/categories`: the kinds of product, the measures their models' files must have and the workflow each goes through. Without `catalog.read` the page isn't found. */
export function CategoriesPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "catalog.read")) notFound();
  return <CategoriesList canWrite={can(me, "catalog.write")} canWorkflow={{ read: can(me, "workflow.read"), write: can(me, "workflow.write") }} />;
}

/**
 * The list and the panel from the right. Which category is open (or `"new"`) and Show retired are React state, so the address
 * stays `/catalog/categories` and a reload opens the list with no panel. The list stays usable behind the panel: a row or New goes
 * through the panel's own request, which asks before dropping changes.
 */
function CategoriesList({ canWrite, canWorkflow }: { canWrite: boolean; canWorkflow: { read: boolean; write: boolean } }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [retired, setRetired] = useState(false);
  const list = useCategories(retired);
  // Every category, retired ones too: to know whether one that is being opened is hidden by Show retired.
  const every = useCategories(true);
  // The open panel's way to switch to another category; a ref, because the panel hands it over on every render.
  const request = useRef<((id: string) => void) | null>(null);
  const register = useCallback((next: ((id: string) => void) | null) => {
    request.current = next;
  }, []);

  /** Opens a panel. A retired category (the name that was taken is retired) turns Show retired on, so the list holds it too. */
  function openCategory(id: string) {
    if (every.data?.some((category) => category.id === id && !category.active)) setRetired(true);
    setOpen(id);
  }

  function openOther(id: string) {
    if (id === open) return;
    (request.current ?? openCategory)(id);
  }

  return (
    <CatalogFrame
      title="Categories"
      action={
        canWrite && (
          <Button className="min-h-11 md:min-h-0" onClick={() => openOther("new")}>
            <Plus aria-hidden />
            New category
          </Button>
        )
      }
    >
      <section aria-label="Categories" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
        <CategoriesTable list={list} canWrite={canWrite} showWorkflow={canWorkflow.read} retired={retired} onRetired={setRetired} onOpen={openOther} />
      </section>
      <CategoryPanel categoryId={open} canWrite={canWrite} canWorkflow={canWorkflow} onClose={() => setOpen(null)} onOpen={openCategory} onRegisterOpen={register} />
    </CatalogFrame>
  );
}

/**
 * Every category with the workflow its products go through, the measures its models' files must have and how many products are in
 * it, from `GET /catalog/categories`. A row's click, or Enter on its name, opens its panel through `onOpen`. Without
 * `workflow.read` there is no Workflow column. From 640px these are columns; below that a row is one stacked cell.
 */
function CategoriesTable({
  list,
  canWrite,
  showWorkflow,
  retired,
  onRetired,
  onOpen,
}: {
  list: ReturnType<typeof useCategories>;
  canWrite: boolean;
  showWorkflow: boolean;
  retired: boolean;
  onRetired: (retired: boolean) => void;
  onOpen: (id: string) => void;
}) {
  const tablet = useMediaQuery("(min-width: 640px)");

  function open(event: MouseEvent<HTMLTableRowElement>, category: Category) {
    // The name's button handles its own click.
    if ((event.target as HTMLElement).closest("button")) return;
    onOpen(category.id);
  }

  if (list.isError) {
    return (
      <div className="px-1 pt-3">
        <LoadFailure error={list.error} fallback="Categories couldn’t be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (list.isPending) return <ListLoading label="Loading categories" />;

  const categories = list.data;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-1 pt-1 pb-3">
        <ShowRetired on={retired} onChange={onRetired} />
        <p aria-live="polite" className="ml-auto self-center text-caption text-ink-2 tabular-nums">
          {`${categories.length} ${categories.length === 1 ? "category" : "categories"}`}
        </p>
      </div>
      {categories.length === 0 ? (
        <ListEmpty
          // With Show retired off the list can be empty while retired categories exist, so it doesn't claim there are none.
          title={retired ? "No categories yet" : "No active categories"}
          action={
            canWrite && (
              <Button className="min-h-11 md:min-h-0" onClick={() => onOpen("new")}>
                <Plus aria-hidden />
                New category
              </Button>
            )
          }
        >
          {retired
            ? "A category is a kind of product. It sets what a model's file must have and the workflow its products go through."
            : "A category is a kind of product. It sets what a model's file must have and the workflow its products go through. Retired ones show with Show retired."}
        </ListEmpty>
      ) : (
        <table aria-busy={list.isPlaceholderData || undefined} className={cn("w-full border-collapse text-sm", list.isPlaceholderData && "opacity-60")}>
          <thead className="max-sm:sr-only">
            <tr>
              <Head className="sm:w-[26%]">Category</Head>
              {tablet && showWorkflow && <Head className="sm:w-[26%]">Workflow</Head>}
              {tablet && <Head>Files must have</Head>}
              {tablet && <Head className="sm:w-[14%]">Products</Head>}
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => {
              const workflow = category.workflow?.name ?? "None";
              const needs = measuresText(category.required_measures);
              const count = category.used_by.products;
              return (
                <tr
                  key={category.id}
                  onClick={(event) => open(event, category)}
                  className="cursor-pointer hover:bg-panel-soft has-[button[data-category-name]:focus-visible]:bg-panel-soft has-[button[data-category-name]:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]"
                >
                  {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
                  <Cell className="w-full max-w-0 sm:w-[26%] sm:max-w-none">
                    <div className="flex min-w-0 flex-col gap-0.5 pointer-coarse:min-h-11 pointer-coarse:justify-center">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <button
                          type="button"
                          data-category-name
                          onClick={() => onOpen(category.id)}
                          className={cn("self-start text-left font-semibold outline-none [overflow-wrap:anywhere] hover:underline", category.active ? "text-ink" : "text-ink-2")}
                        >
                          {category.name}
                        </button>
                        {!category.active && <span className="text-caption font-medium text-ink-2">Retired</span>}
                      </div>
                      {!tablet && (
                        <>
                          {showWorkflow && <span className="text-caption text-ink-2">{`Workflow: ${workflow}`}</span>}
                          <span className="text-caption text-ink-2">{`Files must have: ${needs}`}</span>
                          <span className="text-caption text-ink-2">{count === 0 ? "No products" : plural(count, "product")}</span>
                        </>
                      )}
                    </div>
                  </Cell>
                  {tablet && showWorkflow && <Cell className="text-ink [overflow-wrap:anywhere]">{workflow}</Cell>}
                  {tablet && <Cell className="text-ink [overflow-wrap:anywhere]">{needs}</Cell>}
                  {tablet && <Cell className="text-ink tabular-nums">{count}</Cell>}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
