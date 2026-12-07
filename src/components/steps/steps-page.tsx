"use client";

import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";

import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth/permissions";
import { useArrivalNote } from "@/lib/navigation/arrival-note";
import { usePricingSteps } from "@/lib/pricing/queries";
import { missingDefault } from "@/lib/pricing/words";

import { StepsTable } from "../workflows/lists/steps-table";

import { StepDefaultsPanel } from "./step-defaults-panel";

/** `/steps`: every step with its usual settings. Without `workflow.read` the page isn't found. */
export function StepsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "workflow.read")) notFound();
  return <StepsList canWrite={can(me, "workflow.write")} canPrice={can(me, "pricing.write")} seesPrices={can(me, "pricing.read")} />;
}

/**
 * The list and the panel from the right. Which step is open (or `"new"`), the search and the filter are React state, so the
 * address stays `/steps` and a reload opens the list with no panel. The list stays usable behind the panel: a row or New
 * goes through the panel's own request, which asks before dropping changes. The Pricing page's "Open in Steps" leaves a note
 * with a step's id, which opens that step's panel once; a reload has no note and opens none.
 */
function StepsList({ canWrite, canPrice, seesPrices }: { canWrite: boolean; canPrice: boolean; seesPrices: boolean }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  useArrivalNote("/steps", (note) => {
    if (note.step) setOpen(note.step);
  });
  // Which priced steps have no default price: only asked of someone who may read prices.
  const pricing = usePricingSteps(seesPrices);
  const missing = useMemo(() => new Set((pricing.data ?? []).filter(missingDefault).map((step) => step.id)), [pricing.data]);
  // The open panel's way to switch to another step; a ref, because the panel hands it over on every render.
  const request = useRef<((id: string) => void) | null>(null);
  const register = useCallback((next: ((id: string) => void) | null) => {
    request.current = next;
  }, []);

  function openOther(id: string) {
    if (id === open) return;
    (request.current ?? setOpen)(id);
  }

  return (
    <>
      <div className="flex items-center gap-3 pt-1">
        <h1 className="text-title font-semibold">Steps</h1>
        {canWrite && (
          <Button className="ml-auto min-h-11 md:min-h-0" onClick={() => openOther("new")}>
            <Plus aria-hidden />
            New step
          </Button>
        )}
      </div>
      <section aria-label="Steps" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
        <StepsTable canWrite={canWrite} onOpen={openOther} missingDefault={seesPrices ? missing : undefined} />
      </section>
      <StepDefaultsPanel stepTypeId={open} canWrite={canWrite} canPrice={canPrice} seesPrices={seesPrices} onClose={() => setOpen(null)} onOpen={setOpen} onRegisterOpen={register} />
    </>
  );
}
