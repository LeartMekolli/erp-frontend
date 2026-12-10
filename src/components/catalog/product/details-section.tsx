"use client";

import type { Product } from "@/lib/api/schema-types";
import { MODEL_TYPE } from "@/lib/catalog/words";

import { Fact, Facts, Section } from "./section";

/** Who a product is for, in words: every customer, or the one it is private to. */
export const audienceText = (product: Pick<Product, "customer">) => (product.customer ? `Only for ${product.customer.name}` : "Every customer");

/**
 * What a product is, as facts: its model type with what that means, its category, who sees it, whether it is published and, for
 * an assembly, how many parts it has. They read only: the header's menu changes the category and who sees it.
 */
export function DetailsSection({ product }: { product: Product }) {
  const type = MODEL_TYPE[product.kind];
  return (
    <Section title="Details">
      <Facts>
        <Fact label="Model type">
          <span className="font-medium">{type.label}</span>
          <span className="block text-ink-2">{type.line}</span>
        </Fact>
        <Fact label="Category">{product.category.name}</Fact>
        <Fact label="Who sees it">{audienceText(product)}</Fact>
        <Fact label="Status">{!product.active ? "Retired" : product.published ? "Published" : "Not published"}</Fact>
        {product.kind === "assembly" && <Fact label="Parts">{`${product.parts.length} ${product.parts.length === 1 ? "part" : "parts"}`}</Fact>}
      </Facts>
    </Section>
  );
}
