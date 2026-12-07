"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useId, type MouseEvent } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import type { PricingStep } from "@/lib/api/schema-types";
import { usePricingSteps } from "@/lib/pricing/queries";
import { GROUP_LABEL, missingDefault, pricesSummary } from "@/lib/pricing/words";

import { ListLoading } from "../workflows/lists/list-tools";

/**
 * The Steps tab: every turned-on step in two groups, the ones quotes charge and the ones they never charge, in the order
 * erp-api gives (position). A row opens the step's panel through `onOpen`; with `pricing.write` a not-priced row also has
 * Start pricing, which opens the same panel (its Price section asks for the quote group). There is no New step: steps are
 * made in a workflow or on the Steps page.
 */
export function StepsTab({ canWrite, canOpenSteps, onOpen }: { canWrite: boolean; canOpenSteps: boolean; onOpen: (id: string) => void }) {
  const list = usePricingSteps();

  if (!list.data) {
    return list.isPending ? (
      <ListLoading label="Loading steps" />
    ) : (
      <div className="px-1 pt-1">
        <LoadFailure error={list.error} fallback="Steps couldn’t be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  }

  const active = list.data.filter((step) => step.active);
  if (active.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-1 py-8 text-center">
        <p className="max-w-[52ch] text-sm text-ink-2">No steps yet. Steps are made in a workflow or on the Steps page.</p>
        {canOpenSteps && (
          <Link href="/steps" className="text-sm font-medium text-violet-ink underline underline-offset-2 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            Go to Steps
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <Group title="Priced: quotes charge these" steps={active.filter((step) => step.priced)} canWrite={canWrite} onOpen={onOpen} />
      <Group title="Not priced: they run, but quotes never charge them" steps={active.filter((step) => !step.priced)} canWrite={canWrite} onOpen={onOpen} />
    </div>
  );
}

function Group({ title, steps, canWrite, onOpen }: { title: string; steps: PricingStep[]; canWrite: boolean; onOpen: (id: string) => void }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2 id={headingId} className="px-1 text-caption font-semibold text-ink-2">
        {title}
      </h2>
      {steps.length === 0 ? (
        <p className="px-1 py-2 text-sm text-ink-2">No steps in this group.</p>
      ) : (
        <ul className="flex flex-col">
          {steps.map((step) => (
            <Row key={step.id} step={step} canWrite={canWrite} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** One step: its name over its prices below 640px, side by side from there. The name's button is the keyboard's way in. */
function Row({ step, canWrite, onOpen }: { step: PricingStep; canWrite: boolean; onOpen: (id: string) => void }) {
  function click(event: MouseEvent<HTMLLIElement>) {
    // The name's button and Start pricing handle their own clicks.
    if ((event.target as HTMLElement).closest("button, a")) return;
    onOpen(step.id);
  }

  return (
    <li
      onClick={click}
      className="flex cursor-pointer flex-col gap-1 rounded-lg px-1 py-2 hover:bg-panel-soft has-[button[data-step-name]:focus-visible]:bg-panel-soft has-[button[data-step-name]:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)] sm:flex-row sm:items-center sm:gap-4"
    >
      <button
        type="button"
        data-step-name
        onClick={() => onOpen(step.id)}
        className="self-start text-left text-sm font-semibold text-ink outline-none [overflow-wrap:anywhere] hover:underline sm:w-[28%] sm:shrink-0 pointer-coarse:min-h-11"
      >
        {step.name}
      </button>
      {step.priced ? (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="text-ink-2 sm:w-24">{step.summary_group ? GROUP_LABEL[step.summary_group] : ""}</span>
          <span className="text-ink">{pricesSummary(step)}</span>
          {missingDefault(step) && (
            <span className="flex items-center gap-1.5 text-warn">
              <TriangleAlert aria-hidden className="size-4 shrink-0" />
              <span>No default price</span>
            </span>
          )}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center sm:justify-end">
          {canWrite && (
            <Button
              type="button"
              variant="secondary"
              className="h-9 px-3 pointer-coarse:h-11"
              aria-label={`Start pricing ${step.name}`}
              onClick={() => onOpen(step.id)}
            >
              Start pricing
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
