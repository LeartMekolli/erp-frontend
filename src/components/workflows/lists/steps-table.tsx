"use client";

import { cn } from "cn";
import { Pencil, Power } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { submitErrorText } from "@/components/production/submit-error";
import type { StepTypeListItem } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useMediaQuery } from "@/lib/use-media-query";
import { useStepTypeList, useUpdateStepType } from "@/lib/workflows/queries";
import { stepUsedIn } from "@/lib/workflows/words";

import { ListNameDialog } from "./list-name-dialog";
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

/**
 * The Steps tab (Steps and defects mock shots 1 and 5): every step by name with where it is used, whether it is priced
 * and whether it is on, from `GET /workflow/step-types?include_inactive=true`. The search and the Status filter run on the
 * loaded list, since erp-api sends it whole. With `workflow.write` each row has a ⋯ menu: Rename, and Turn off or Turn on.
 *
 * From 1024px every column; at 768 Priced moves under the name; below 640 a row is one stacked cell with its menu.
 */
export function StepsTable({ canWrite }: { canWrite: boolean }) {
  const list = useStepTypeList();
  const update = useUpdateStepType();
  const online = useOnline();
  const tablet = useMediaQuery("(min-width: 640px)");
  const full = useMediaQuery("(min-width: 1024px)");
  const [view, setView] = useState(EMPTY_VIEW);
  const [renaming, setRenaming] = useState<StepTypeListItem | null>(null);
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
      {
        label: "Rename",
        icon: <Pencil aria-hidden />,
        onSelect: () => {
          focus.remember(step.id);
          setError(null);
          setRenaming(step);
        },
      },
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
                  <Head className="sm:w-[26%]">Step</Head>
                  {tablet && <Head>Used in</Head>}
                  {full && <Head className="w-28">Priced</Head>}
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
                  <tr key={step.id}>
                    {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
                    <Cell className="w-full max-w-0 sm:w-[26%] sm:max-w-none">
                      <div className="flex min-w-0 flex-col pointer-coarse:min-h-11 pointer-coarse:justify-center">
                        <span className={cn("font-semibold [overflow-wrap:anywhere]", step.active ? "text-ink" : "text-ink-2")}>{step.name}</span>
                        {tablet && !full && <span className="text-caption text-ink-2">{step.priced ? "Priced" : "Not priced"}</span>}
                        {!tablet && (
                          <>
                            <UsedIn step={step} />
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption">
                              <span className={step.priced ? "text-ink" : "text-ink-2"}>{step.priced ? "Priced" : "Not priced"}</span>
                              <StatusText on={step.active} word={step.active ? "Active" : "Off"} />
                            </span>
                          </>
                        )}
                      </div>
                    </Cell>
                    {tablet && (
                      <Cell>
                        <UsedIn step={step} />
                      </Cell>
                    )}
                    {full && <Cell className={step.priced ? "text-ink" : "text-ink-2"}>{step.priced ? "Yes" : "Not priced"}</Cell>}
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
      <ListNameDialog
        kind="step"
        mode="rename"
        item={renaming ?? undefined}
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        returnFocus={() => focus.refocus()}
      />
      <TurnOffDialog kind="step" item={turningOff} onClose={() => setTurningOff(null)} returnFocus={() => focus.refocus()} />
    </>
  );
}
