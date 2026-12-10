"use client";

import { cn } from "cn";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useState, type MouseEvent, type ReactNode } from "react";

import { ListEnd } from "@/components/data/list-end";
import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Cell, Head, ListEmpty, ListLoading, StatusText, plural } from "@/components/workflows/lists/list-tools";
import type { Product } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { useCategories, useOptionGroups, useProductsList, type ProductsView } from "@/lib/catalog/queries";
import { MODEL_TYPE, productOptionsText, statusWords } from "@/lib/catalog/words";
import { useArrivalNote } from "@/lib/navigation/arrival-note";
import { useMediaQuery } from "@/lib/use-media-query";

import { CatalogFrame } from "../catalog-frame";
import { ShowRetired } from "../show-retired";

import { NewProductDialog } from "./new-product-dialog";
import { DEFAULT_PRODUCTS_VIEW, PhoneProductsFilters, WideProductsFilters, productFiltersSet } from "./products-filters";

const productHref = (product: Pick<Product, "id">) => `/catalog/${product.id}`;

/** `/catalog`: the products by name, searched and filtered by erp-api. Without `catalog.read` the page isn't found. */
export function ProductsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "catalog.read")) notFound();
  return <ProductsList canWrite={can(me, "catalog.write")} />;
}

/**
 * The list under its search and filters. The search, the filters and Show retired are React state, so the address stays
 * `/catalog` and a reload opens the default view. Each change is asked of erp-api, which starts the list again from its first page.
 */
function ProductsList({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();
  const [view, setView] = useState(DEFAULT_PRODUCTS_VIEW);
  // A category's "Products in it" hands over its id once: the list opens filtered to it. A reload has no note.
  useArrivalNote("/catalog", (note) => {
    if (note.catalogCategory) setView((current) => ({ ...current, categoryId: note.catalogCategory ?? "" }));
  });
  const list = useProductsList(view);
  const categories = useCategories(true);
  const groups = useOptionGroups(true);
  const wide = useMediaQuery("(min-width: 640px)");

  const allCategories = categories.data ?? null;
  const filterProps = {
    view,
    onChange: (patch: Partial<ProductsView>) => setView((current) => ({ ...current, ...patch })),
    // The active categories, and the chosen one if it has been retired since.
    categories: allCategories?.filter((category) => category.active || category.id === view.categoryId) ?? null,
  };
  const create = canWrite && <NewProductDialog categories={allCategories ?? []} onCreated={(id) => router.push(productHref({ id }))} />;
  // A group is named only once the groups have come, never by its id.
  const groupNames = new Map((groups.data ?? []).map((group) => [group.id, group.name]));

  return (
    <CatalogFrame title="Products" action={create}>
      <section aria-label="Products" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
        <div className="flex flex-col gap-2 border-b border-line px-1 pt-1 pb-3">
          {wide ? <WideProductsFilters {...filterProps} /> : <PhoneProductsFilters {...filterProps} />}
          <div className="flex flex-wrap items-center gap-2">
            <ShowRetired on={view.retired} onChange={(retired) => setView({ ...view, retired })} />
            <p aria-live="polite" className="ml-auto self-center text-caption text-ink-2 tabular-nums">
              {list.isPending ? "" : `${plural(list.items.length, "product")}${list.hasNextPage ? " so far" : ""}`}
            </p>
          </div>
        </div>
        {list.isPending ? (
          <ListLoading label="Loading products" />
        ) : list.isError && list.items.length === 0 ? (
          <div className="px-1 pt-3">
            <LoadFailure error={list.error} fallback="Products couldn’t be loaded." onRetry={() => void list.refetch()} />
          </div>
        ) : list.items.length === 0 ? (
          <Empty view={view} onClear={() => setView({ ...DEFAULT_PRODUCTS_VIEW, retired: view.retired })} create={create} />
        ) : (
          <>
            <ProductsTable products={list.items} groupNames={groupNames} wide={wide} busy={list.isPlaceholderData} />
            <ListEnd list={list} />
          </>
        )}
      </section>
    </CatalogFrame>
  );
}

/**
 * What the list says when it has no rows: nothing matches the search or the filters (with the way back), or there are no
 * products. With Show retired off the list can be empty while retired products exist, so it doesn't claim there are none.
 */
function Empty({ view, onClear, create }: { view: ProductsView; onClear: () => void; create: ReactNode }) {
  if (productFiltersSet(view)) {
    return (
      <div className="flex flex-col items-center gap-3 px-1 py-8">
        <p className="text-sm text-ink-2">No products match these filters.</p>
        <Button variant="secondary" onClick={onClear}>
          Clear filters
        </Button>
      </div>
    );
  }
  const line = "A product is what customers order: its model, options and sizes.";
  return (
    <ListEmpty title={view.retired ? "No products yet" : "No active products"} action={create}>
      {view.retired ? line : `${line} Retired ones show with Show retired.`}
    </ListEmpty>
  );
}

/** "Made of parts (2)" for an assembly, the model type's label for the others. */
const modelTypeText = (product: Product) =>
  product.kind === "assembly" ? `${MODEL_TYPE.assembly.label} (${product.parts.length})` : MODEL_TYPE[product.kind].label;

/** A product's status in `statusWords`' words ("Not published · Only for Luna Jewels"), after the dot: never colour alone. */
function ProductStatus({ product }: { product: Product }) {
  return <StatusText on={product.active && product.published} word={statusWords(product).join(" · ")} />;
}

/** The options column's words, or "None" when the product offers nothing (and the groups, which name them, have come). */
function OptionsText({ product, groupNames }: { product: Product; groupNames: ReadonlyMap<string, string> }) {
  const text = productOptionsText(product, groupNames);
  if (text !== "") return text;
  // While the groups load, a product that offers some shows nothing rather than "None".
  return groupNames.size === 0 && product.options.length > 0 ? null : "None";
}

/**
 * From 640px the product, Model type, Category, Options and Status are columns; below that a row is one stacked cell. A row
 * opens the product's page: its name is a real link (so it opens in a new tab), and a click elsewhere on the row does the same.
 */
function ProductsTable({ products, groupNames, wide, busy }: { products: Product[]; groupNames: ReadonlyMap<string, string>; wide: boolean; busy: boolean }) {
  const router = useRouter();

  function open(event: MouseEvent<HTMLTableRowElement>, product: Product) {
    // The name's link handles its own clicks, a Cmd-click included.
    if ((event.target as HTMLElement).closest("a")) return;
    router.push(productHref(product));
  }

  return (
    <table aria-busy={busy || undefined} className={cn("w-full border-collapse text-sm transition-opacity", busy && "opacity-60")}>
      <thead className="max-sm:sr-only">
        <tr>
          <Head className="sm:w-[26%]">Product</Head>
          {wide && <Head>Model type</Head>}
          {wide && <Head>Category</Head>}
          {wide && <Head>Options</Head>}
          {wide && <Head className="w-px">Status</Head>}
        </tr>
      </thead>
      <tbody>
        {products.map((product) => (
          <tr
            key={product.id}
            onClick={(event) => open(event, product)}
            className="cursor-pointer hover:bg-panel-soft has-[a:focus-visible]:bg-panel-soft has-[a:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]"
          >
            {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
            <Cell className="w-full max-w-0 sm:w-[26%] sm:max-w-none">
              <div className="flex min-w-0 flex-col gap-0.5 pointer-coarse:min-h-11 pointer-coarse:justify-center">
                <Link
                  href={productHref(product)}
                  className={cn("self-start font-semibold outline-none [overflow-wrap:anywhere] hover:underline", product.active ? "text-ink" : "text-ink-2")}
                >
                  {product.name}
                </Link>
                {!wide && (
                  <>
                    <span className="text-caption text-ink-2">
                      {modelTypeText(product)} · {product.category.name}
                    </span>
                    <span className="text-caption text-ink">
                      <OptionsText product={product} groupNames={groupNames} />
                    </span>
                    <span className="pt-0.5 text-caption">
                      <ProductStatus product={product} />
                    </span>
                  </>
                )}
              </div>
            </Cell>
            {wide && <Cell className="text-ink">{modelTypeText(product)}</Cell>}
            {wide && <Cell className="text-ink [overflow-wrap:anywhere]">{product.category.name}</Cell>}
            {wide && (
              <Cell className="text-ink [overflow-wrap:anywhere]">
                <OptionsText product={product} groupNames={groupNames} />
              </Cell>
            )}
            {wide && (
              <Cell>
                <ProductStatus product={product} />
              </Cell>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
