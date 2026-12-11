"use client";

import Link from "next/link";
import { notFound } from "next/navigation";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { isApiProblem } from "@/lib/api/problem";
import type { Product } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { isProductId } from "@/lib/catalog/pages";
import { useProduct } from "@/lib/catalog/queries";

import { productAccessOf, type ProductAccess } from "./access";
import { DetailsSection } from "./details-section";
import { ModelSection } from "./model-section";
import { OptionsSection } from "./options-section";
import { PartsSection } from "./parts-section";
import { ProductHeader } from "./product-header";
import { SectionsProvider } from "./section";
import { SizingMaterialSection } from "./sizing-material-section";
import { TryItTicket } from "./try-it-ticket";
import { WorkflowSection } from "./workflow-section";

/**
 * `/catalog/{id}`: one product, every part of it readable at once, each section with its own Edit. An id that isn't one erp-api
 * could have made, or no `catalog.read`, isn't found, without asking erp-api. What is open for editing is React state: the address
 * stays the product's.
 */
export function ProductPage({ id }: { id: string }) {
  const { data: me } = useMe();
  if (!isProductId(id)) return notFound();
  if (!me) return null;
  if (!can(me, "catalog.read")) return notFound();
  return <ProductView id={id} access={productAccessOf(me)} />;
}

function BackToProducts() {
  return (
    <Button asChild variant="link" className="self-start">
      <Link href="/catalog">Back to Products</Link>
    </Button>
  );
}

function ProductView({ id, access }: { id: string; access: ProductAccess }) {
  const query = useProduct(id);

  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading the product" className="flex flex-col gap-3.5 pt-1">
        <div className="h-14 w-80 max-w-full animate-pulse rounded-2xl bg-card motion-reduce:animate-none" />
        <div className="grid gap-3.5 md:grid-cols-2">
          <div className="h-40 animate-pulse rounded-[20px] bg-card motion-reduce:animate-none" />
          <div className="h-40 animate-pulse rounded-[20px] bg-card motion-reduce:animate-none" />
        </div>
      </div>
    );
  }

  if (!query.data) {
    // erp-api answers 400 for an id that isn't a uuid and 404 for one nobody has: no such product either way, and trying again can't help.
    if (isApiProblem(query.error) && (query.error.status === 404 || query.error.status === 400)) {
      return (
        <section className="flex flex-col items-start gap-3 rounded-[20px] bg-card px-6 py-7">
          <h1 className="text-title font-semibold">This product doesn&apos;t exist or was removed.</h1>
          <BackToProducts />
        </section>
      );
    }
    return (
      <section className="flex flex-col items-start gap-3 rounded-[20px] bg-card px-6 py-7">
        <BackToProducts />
        <LoadFailure error={query.error} fallback="This product couldn’t be loaded." onRetry={() => void query.refetch()} />
      </section>
    );
  }

  return (
    <SectionsProvider>
      <ProductHeader product={query.data} access={access} />
      <ProductBody product={query.data} access={access} />
    </SectionsProvider>
  );
}

/**
 * The panels in the order `product.html` has them, two columns from 768px: Sizing and material, then Model (ready-made products)
 * or Parts (assemblies) beside it, Options across both columns, Workflow and Details. Every section is a `Section` from
 * `./section`, so they edit one at a time. The Model's upload is not an edit: it works beside the pinned file.
 *
 * Beside them, the "Try it" ticket: a 380px column on the right from 1280px, and the last thing on the page below that. It always has
 * its heading and its two fixed lines, so it is there for anyone who reaches the page. `minmax(0, 1fr)` lets the sections shrink
 * to what is left. The sections are two columns from 768px, one column from 1280px while the ticket takes the right (about 600px
 * each, so the Parts editor keeps its room), and two again from 1536px.
 */
function ProductBody({ product, access }: { product: Product; access: ProductAccess }) {
  return (
    <div className="grid min-w-0 items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid min-w-0 items-start gap-3.5 md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
        {product.kind !== "assembly" && <SizingMaterialSection product={product} canWrite={access.write} />}
        {product.kind === "ready_made" && <ModelSection product={product} access={access} />}
        {product.kind === "assembly" && <PartsSection product={product} canWrite={access.write} />}
        <OptionsSection product={product} canWrite={access.write} />
        {access.workflowRead && <WorkflowSection product={product} canWrite={access.workflowWrite} />}
        <DetailsSection product={product} />
      </div>
      {/* Sticky, and never taller than the window: a ticket taller than it scrolls inside itself, so its total can always be reached. */}
      <aside aria-label="Try it" className="min-w-0 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto">
        <TryItTicket key={product.id} product={product} access={access} />
      </aside>
    </div>
  );
}
