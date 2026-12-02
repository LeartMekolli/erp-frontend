"use client";

import { cn } from "cn";
import { Pencil, Power } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { submitErrorText } from "@/components/production/submit-error";
import type { DefectListItem } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useMediaQuery } from "@/lib/use-media-query";
import { useDefects, useUpdateDefect } from "@/lib/workflows/queries";
import { defectUsedIn } from "@/lib/workflows/words";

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

/** The steps that allow a defect, by workflow. One no step allows says so. */
function UsedIn({ defect }: { defect: DefectListItem }) {
  const line = defectUsedIn(defect.used_by);
  return <span className={cn("block [overflow-wrap:anywhere]", line ? "text-ink" : "text-ink-2")}>{line ?? (defect.active ? "Nothing yet" : "Nothing uses it")}</span>;
}

/**
 * The Defects tab (Steps and defects mock shots 2 and 5): every defect by name with the steps that allow it and whether it
 * is on, from `GET /workflow/defects`. The search and the Status filter run on the loaded list. With `workflow.write` each
 * row has a ⋯ menu: Rename, and Turn off or Turn on. A used defect may be turned off: the steps that have it keep it.
 *
 * From 640px the name, Used in and Status are columns; below that a row is one stacked cell with its menu.
 */
export function DefectsTable({ canWrite }: { canWrite: boolean }) {
  const list = useDefects();
  const update = useUpdateDefect();
  const online = useOnline();
  const tablet = useMediaQuery("(min-width: 640px)");
  const [view, setView] = useState(EMPTY_VIEW);
  const [renaming, setRenaming] = useState<DefectListItem | null>(null);
  const [turningOff, setTurningOff] = useState<DefectListItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const focus = useMenuFocus(box);

  async function turnOn(defect: DefectListItem) {
    focus.remember(defect.id);
    setError(null);
    try {
      await update.mutateAsync({ id: defect.id, active: true });
    } catch (caught) {
      setError(submitErrorText(caught));
    }
  }

  function menuFor(defect: DefectListItem): RowMenuItem[] {
    return [
      {
        label: "Rename",
        icon: <Pencil aria-hidden />,
        onSelect: () => {
          focus.remember(defect.id);
          setError(null);
          setRenaming(defect);
        },
      },
      defect.active
        ? {
            label: "Turn off",
            icon: <Power aria-hidden />,
            onSelect: () => {
              focus.remember(defect.id);
              setError(null);
              setTurningOff(defect);
            },
          }
        : { label: "Turn on", icon: <Power aria-hidden />, disabled: !online || update.isPending, onSelect: () => void turnOn(defect) },
    ];
  }

  const defects = list.data;
  let body: ReactNode;
  if (!defects) {
    body = list.isPending ? (
      <ListLoading label="Loading defects" />
    ) : (
      <div className="px-1 pt-3">
        <LoadFailure error={list.error} fallback="Defects couldn’t be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  } else if (defects.length === 0) {
    body = (
      <ListEmpty title="No defects yet">
        A defect is a reason a piece fails a check, such as Scratch. Steps choose which ones they allow and what happens to the piece.
      </ListEmpty>
    );
  } else {
    const shown = defects.filter((defect) => matchesView(view, defect.name, defect.active));
    body = (
      <>
        <ListTools
          noun="defects"
          view={view}
          onChange={setView}
          statusOptions={[
            { value: "any", label: "Any" },
            { value: "on", label: "Active" },
            { value: "off", label: "Off" },
          ]}
          count={plural(shown.length, "defect")}
        />
        {error && (
          <p role="alert" className="px-1 pt-3 text-sm text-late-ink">
            {error}
          </p>
        )}
        {shown.length === 0 ? (
          <NoMatch noun="defects" view={view} onClear={() => setView(EMPTY_VIEW)} />
        ) : (
          <div ref={box} tabIndex={-1} className="outline-none">
            <table className="w-full border-collapse text-sm">
              <thead className="max-sm:sr-only">
                <tr>
                  <Head className="sm:w-[26%]">Defect</Head>
                  {tablet && <Head>Used in</Head>}
                  {tablet && <Head className="w-28">Status</Head>}
                  {canWrite && (
                    <Head className="w-px">
                      <span className="sr-only">Actions</span>
                    </Head>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((defect) => (
                  <tr key={defect.id}>
                    {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
                    <Cell className="w-full max-w-0 sm:w-[26%] sm:max-w-none">
                      <div className="flex min-w-0 flex-col pointer-coarse:min-h-11 pointer-coarse:justify-center">
                        <span className={cn("font-semibold [overflow-wrap:anywhere]", defect.active ? "text-ink" : "text-ink-2")}>{defect.name}</span>
                        {!tablet && (
                          <>
                            <UsedIn defect={defect} />
                            <span className="mt-1 flex text-caption">
                              <StatusText on={defect.active} word={defect.active ? "Active" : "Off"} />
                            </span>
                          </>
                        )}
                      </div>
                    </Cell>
                    {tablet && (
                      <Cell>
                        <UsedIn defect={defect} />
                      </Cell>
                    )}
                    {tablet && (
                      <Cell>
                        <StatusText on={defect.active} word={defect.active ? "Active" : "Off"} />
                      </Cell>
                    )}
                    {canWrite && (
                      <Cell className="max-sm:align-top">
                        <RowMenu id={defect.id} name={defect.name} items={menuFor(defect)} />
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
        kind="defect"
        mode="rename"
        item={renaming ?? undefined}
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        returnFocus={() => focus.refocus()}
      />
      <TurnOffDialog kind="defect" item={turningOff} onClose={() => setTurningOff(null)} returnFocus={() => focus.refocus()} />
    </>
  );
}
