"use client";

import { cn } from "cn";
import { Power, TriangleAlert } from "lucide-react";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { submitErrorText } from "@/components/production/submit-error";
import type { StepTypeListItem } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useMediaQuery } from "@/lib/use-media-query";
import { useStepTypeList, useUpdateStepType } from "@/lib/workflows/queries";
import { stepUsedIn } from "@/lib/workflows/words";

import {
  Cell,
  EMPTY_VIEW,
  Head,
  ListEmpty,
  ListLoading,
  ListTools,
  NoMatch,
  RowMenu,
  StatusText,
  matchesView,
  plural,
  useMenuFocus,
  type RowMenuItem,
} from "./list-tools";
import { TurnOffDialog } from "./turn-off-dialog";

/** Where a step is used, then a line for each workflow that calls it something else. An unused one says so. */
function UsedIn({ step }: { step: StepTypeListItem }) {
  const { line, renamed } = stepUsedIn(step.used_by, step.name);
  return (
    <>
      <span className={cn("block [overflow-wrap:anywhere]", line ? "text-ink" : "text-ink-2")}>{line ?? (step.active ? "Nothing yet" : "Nothing uses it")}</span>
      {renamed.map((text) => (
        <span key={text} className="block text-caption text-ink-2 [overflow-wrap:anywhere]">
          {text}
        </span>
      ))}
    </>
  );
}

/** A priced step that quotes can't charge for every material: a warning icon and the words, never colour alone. */
function NoDefaultPrice() {
  return (
    <span className="flex items-start gap-1.5 text-warn">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>Priced, no default price</span>
    </span>
  );
}

const whoText = (step: StepTypeListItem) => (step.done_by === "partner" ? "A partner" : "In-house");

/** A count in a column: the number, or a dash that a screen reader hears as "None". */
function Count({ n }: { n: number }) {
  return n > 0 ? (
    <span className="text-ink tabular-nums">{n}</span>
  ) : (
    <span className="text-ink-2">
      <span aria-hidden>—</span>
      <span className="sr-only">None</span>
    </span>
  );
}

/** What a step's usual settings hold, in one line for the layouts that have no columns for them: "In-house · 1 check · No defects · How-to". */
function summaryOf(step: StepTypeListItem, withPriced: boolean): string {
  return [
    whoText(step),
    step.checks_count > 0 ? plural(step.checks_count, "check") : "No checks",
    step.defects_count > 0 ? plural(step.defects_count, "defect") : "No defects",
    ...(step.has_sop ? ["How-to"] : []),
    ...(withPriced ? [step.priced ? "Priced" : "Not priced"] : []),
  ].join(" · ");
}

/**
 * The Steps list on `/steps`: every step by name with its usual settings in short, where it is used, whether it is priced and
 * whether it is on, from `GET /workflow/step-types?include_inactive=true`. The search and the Status filter run on the
 * loaded list, since erp-api sends it whole. A row's click, or Enter on its name, opens that step's panel through `onOpen`.
 * With `workflow.write` each row has a ⋯ menu with Turn off or Turn on; renaming is done in the panel.
 *
 * From 1024px every column; at 768 the usual settings and Priced move under the name; below 640 a row is one stacked cell
 * with its menu.
 */
export function StepsTable({
  canWrite,
  onOpen,
  missingDefault,
}: {
  canWrite: boolean;
  onOpen: (id: string) => void;
  /** Ids of priced steps with no default price, for someone who may read prices. Without it the Priced column is as plain as before. */
  missingDefault?: Set<string>;
}) {
  const list = useStepTypeList();
  const update = useUpdateStepType();
  const online = useOnline();
  const tablet = useMediaQuery("(min-width: 640px)");
  const full = useMediaQuery("(min-width: 1024px)");
  const [view, setView] = useState(EMPTY_VIEW);
  const [turningOff, setTurningOff] = useState<StepTypeListItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const focus = useMenuFocus(box);

  async function turnOn(step: StepTypeListItem) {
    focus.remember(step.id);
    setError(null);
    try {
      await update.mutateAsync({ id: step.id, active: true });
    } catch (caught) {
      setError(submitErrorText(caught));
    }
  }

  function menuFor(step: StepTypeListItem): RowMenuItem[] {
    return [
      step.active
        ? {
            label: "Turn off",
            icon: <Power aria-hidden />,
            onSelect: () => {
              focus.remember(step.id);
              setError(null);
              setTurningOff(step);
            },
          }
        : { label: "Turn on", icon: <Power aria-hidden />, disabled: !online || update.isPending, onSelect: () => void turnOn(step) },
    ];
  }

  function open(event: MouseEvent<HTMLTableRowElement>, step: StepTypeListItem) {
    // The name's button and the menu (its items are in a portal, which React still bubbles through) handle their own clicks.
    if ((event.target as HTMLElement).closest("button, a, [role=menuitem]")) return;
    onOpen(step.id);
  }

  const steps = list.data;
  let body: ReactNode;
  if (!steps) {
    body = list.isPending ? (
      <ListLoading label="Loading steps" />
    ) : (
      <div className="px-1 pt-3">
        <LoadFailure error={list.error} fallback="Steps couldn’t be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  } else if (steps.length === 0) {
    body = (
      <ListEmpty title="No steps yet">
        A step is one stage a piece goes through, such as Print or Finish. Workflows put steps in order.
        {canWrite ? " Make the first with New step." : ""}
      </ListEmpty>
    );
  } else {
    const shown = steps.filter((step) => matchesView(view, step.name, step.active));
    body = (
      <>
        <ListTools
          noun="steps"
          view={view}
          onChange={setView}
          statusOptions={[
            { value: "any", label: "Any" },
            { value: "on", label: "Active" },
            { value: "off", label: "Off" },
          ]}
          count={plural(shown.length, "step")}
        />
        {error && (
          <p role="alert" className="px-1 pt-3 text-sm text-late-ink">
            {error}
          </p>
        )}
        {shown.length === 0 ? (
          <NoMatch noun="steps" view={view} onClear={() => setView(EMPTY_VIEW)} />
        ) : (
          <div ref={box} tabIndex={-1} className="outline-none">
            <table className="w-full border-collapse text-sm">
              <thead className="max-sm:sr-only">
                <tr>
                  <Head className="sm:w-[22%]">Step</Head>
                  {full && <Head className="w-28">Who usually</Head>}
                  {full && <Head className="w-20">Checks</Head>}
                  {full && <Head className="w-20">Defects</Head>}
                  {full && <Head className="w-20">How-to</Head>}
                  {tablet && <Head>Used in</Head>}
                  {full && <Head className="w-24">Priced</Head>}
                  {tablet && <Head className="w-28">Status</Head>}
                  {canWrite && (
                    <Head className="w-px">
                      <span className="sr-only">Actions</span>
                    </Head>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((step) => (
                  <tr
                    key={step.id}
                    onClick={(event) => open(event, step)}
                    className="cursor-pointer hover:bg-panel-soft has-[button[data-step-name]:focus-visible]:bg-panel-soft has-[button[data-step-name]:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]"
                  >
                    {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
                    <Cell className="w-full max-w-0 sm:w-[22%] sm:max-w-none">
                      <div className="flex min-w-0 flex-col pointer-coarse:min-h-11 pointer-coarse:justify-center">
                        <button
                          type="button"
                          data-step-name
                          onClick={() => onOpen(step.id)}
                          className={cn(
                            "self-start text-left font-semibold outline-none [overflow-wrap:anywhere] hover:underline",
                            step.active ? "text-ink" : "text-ink-2",
                          )}
                        >
                          {step.name}
                        </button>
                        {!full && <span className="text-caption text-ink-2">{summaryOf(step, tablet)}</span>}
                        {!tablet && (
                          <>
                            <UsedIn step={step} />
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption">
                              {missingDefault?.has(step.id) ? (
                                <NoDefaultPrice />
                              ) : (
                                <span className={step.priced ? "text-ink" : "text-ink-2"}>{step.priced ? "Priced" : "Not priced"}</span>
                              )}
                              <StatusText on={step.active} word={step.active ? "Active" : "Off"} />
                            </span>
                          </>
                        )}
                      </div>
                    </Cell>
                    {full && <Cell className="text-ink">{whoText(step)}</Cell>}
                    {full && (
                      <Cell>
                        <Count n={step.checks_count} />
                      </Cell>
                    )}
                    {full && (
                      <Cell>
                        <Count n={step.defects_count} />
                      </Cell>
                    )}
                    {full && (
                      <Cell className={step.has_sop ? "text-ink" : "text-ink-2"}>
                        {step.has_sop ? (
                          "Yes"
                        ) : (
                          <>
                            <span aria-hidden>—</span>
                            <span className="sr-only">None</span>
                          </>
                        )}
                      </Cell>
                    )}
                    {tablet && (
                      <Cell>
                        <UsedIn step={step} />
                      </Cell>
                    )}
                    {full && (
                      <Cell className={step.priced ? "text-ink" : "text-ink-2"}>
                        {missingDefault?.has(step.id) ? <NoDefaultPrice /> : step.priced ? "Yes" : "Not priced"}
                      </Cell>
                    )}
                    {tablet && (
                      <Cell>
                        <StatusText on={step.active} word={step.active ? "Active" : "Off"} />
                      </Cell>
                    )}
                    {canWrite && (
                      <Cell className="max-sm:align-top">
                        <RowMenu id={step.id} name={step.name} items={menuFor(step)} />
                      </Cell>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      {body}
      <TurnOffDialog kind="step" item={turningOff} onClose={() => setTurningOff(null)} returnFocus={() => focus.refocus()} />
    </>
  );
}
