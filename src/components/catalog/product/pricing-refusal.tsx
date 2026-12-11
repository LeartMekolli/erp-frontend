"use client";

import { TriangleAlert } from "lucide-react";

import type { ApiProblem } from "@/lib/api/problem";
import { workflowRefusalText } from "@/lib/catalog/categories";
import { useWorkflow } from "@/lib/workflows/queries";

/** The priced steps a 403 `pricing_permission_required` names, by key; an empty list when it names none. Null for any other refusal. */
export function pricingStepsOf(error: ApiProblem): string[] | null {
  if (error.status !== 403 || error.code !== "pricing_permission_required") return null;
  return Array.isArray(error.steps) ? error.steps.filter((one): one is string => typeof one === "string") : [];
}

/**
 * The pricing sentence for a refused change of workflow, or a refused move of a product to another category: it changes what
 * customers are charged and needs someone who can change prices. erp-api names the steps by key, so their names are read from the two
 * workflows involved (`""` for none); a key found in neither reads "a priced step".
 */
export function PricingRefusal({ keys, fromWorkflowId, toWorkflowId }: { keys: string[]; fromWorkflowId: string; toWorkflowId: string }) {
  const from = useWorkflow(fromWorkflowId, fromWorkflowId !== "");
  const to = useWorkflow(toWorkflowId, toWorkflowId !== "");
  if ((fromWorkflowId !== "" && from.isPending) || (toWorkflowId !== "" && to.isPending)) return null;
  const steps = [...(from.data?.current_version?.steps ?? []), ...(to.data?.current_version?.steps ?? [])];
  return (
    <p role="alert" className="flex basis-full items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {workflowRefusalText(keys, steps)}
    </p>
  );
}
