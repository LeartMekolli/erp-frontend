"use client";

import { useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Product } from "@/lib/api/schema-types";
import { useCategories, useClearProductWorkflow, useProductWorkflow, useSetProductWorkflow } from "@/lib/catalog/queries";
import { useOnline } from "@/lib/query/use-online";

import { WorkflowChange } from "../categories/workflow-change";

import { PricingRefusal, pricingStepsOf } from "./pricing-refusal";
import { Section } from "./section";

/**
 * The workflow the product goes through: its category's, or one of its own. Change picks another and makes it the product's own;
 * Use the category's takes it back. Both need `workflow.write`, and `pricing.write` as well when what customers are charged would
 * change: erp-api then refuses, and the pricing sentence says so.
 */
export function WorkflowSection({ product, canWrite }: { product: Product; canWrite: boolean }) {
  const query = useProductWorkflow(product.id, true);
  const set = useSetProductWorkflow();
  const workflow = query.data?.workflow ?? null;
  const own = query.data?.own ?? false;
  const text = workflow === null ? null : `${workflow.name} (${own ? "its own" : "from the category"})`;

  return (
    <Section title="Workflow">
      {query.isPending ? (
        <p role="status" className="text-sm text-ink-2">
          Loading the workflow…
        </p>
      ) : query.isError ? (
        <LoadFailure error={query.error} fallback="The workflow couldn’t be loaded." onRetry={() => void query.refetch()} />
      ) : (
        <WorkflowChange
          current={workflow === null || text === null ? null : { id: workflow.id, name: text }}
          emptyLabel="No workflow"
          canChange={canWrite}
          onSave={async (workflowId) => {
            await set.mutateAsync({ id: product.id, workflowId });
          }}
          extra={own && canWrite && workflow !== null && <UseCategoryWorkflow product={product} ownId={workflow.id} />}
        />
      )}
    </Section>
  );
}

/** Use the category's: sends the product back to its category's workflow. */
function UseCategoryWorkflow({ product, ownId }: { product: Product; ownId: string }) {
  const clear = useClearProductWorkflow();
  const online = useOnline();
  // The steps erp-api names by key when it refuses for pricing, and any other refusal in words.
  const [priced, setPriced] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function send() {
    if (clear.isPending || !online) return;
    setPriced(null);
    setProblem(null);
    try {
      await clear.mutateAsync(product.id);
    } catch (error) {
      const steps = isApiProblem(error) ? pricingStepsOf(error) : null;
      if (steps !== null) {
        setPriced(steps);
      } else {
        setProblem(errorMessage(error));
      }
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" className="h-9 px-3 pointer-coarse:h-11" disabled={!online || clear.isPending} aria-busy={clear.isPending || undefined} onClick={() => void send()}>
        {clear.isPending ? "Changing…" : "Use the category's"}
      </Button>
      {problem && (
        <p role="alert" className="basis-full text-caption text-late-ink">
          {problem}
        </p>
      )}
      {priced !== null && <CategoryPricingRefusal keys={priced} ownId={ownId} categoryId={product.category_id} />}
    </>
  );
}

/** The pricing sentence for a refused Use the category's: the product's own workflow against its category's. */
function CategoryPricingRefusal({ keys, ownId, categoryId }: { keys: string[]; ownId: string; categoryId: string }) {
  const categories = useCategories(true);
  if (categories.isPending) return null;
  const categoryWorkflowId = categories.data?.find((category) => category.id === categoryId)?.workflow?.id ?? "";
  return <PricingRefusal keys={keys} fromWorkflowId={ownId} toWorkflowId={categoryWorkflowId} />;
}
