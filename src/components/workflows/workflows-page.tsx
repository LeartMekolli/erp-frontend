"use client";

import { cn } from "cn";
import { ArrowRight, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useRef, useState, type MouseEvent } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { WorkflowSummary } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { useMediaQuery } from "@/lib/use-media-query";
import { useDefects, useStepTypeList, useWorkflows } from "@/lib/workflows/queries";
import { usedByText, versionText } from "@/lib/workflows/words";

import { DefectsTable } from "./lists/defects-table";
import { ListNameDialog } from "./lists/list-name-dialog";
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
} from "./lists/list-tools";
import { StepsTable } from "./lists/steps-table";
import { WorkflowNameDialog } from "./workflow-name-dialog";

export const workflowHref = (workflow: Pick<WorkflowSummary, "id">) => `/workflows/${workflow.id}`;

type Tab = "workflows" | "steps" | "defects";

const TABS: { value: Tab; name: string; button: string }[] = [
  { value: "workflows", name: "Workflows", button: "New workflow" },
  { value: "steps", name: "Steps", button: "New step" },
  { value: "defects", name: "Defects", button: "New defect" },
];

/** A workflow is in use when a category or a product uses it. */
const inUse = (workflow: Pick<WorkflowSummary, "categories" | "own_products_count">) => workflow.categories.length > 0 || workflow.own_products_count > 0;

/** `/workflows`: the Workflows, Steps and Defects tabs. Without `workflow.read` the page isn't found. */
export function WorkflowsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "workflow.read")) notFound();
  return <WorkflowsList canCreate={can(me, "workflow.write")} timeZone={me.workspace.timezone} />;
}

/**
 * The three tabs (Steps and defects mock shots 0 to 5), as Production has them: the tab, the search and the filter are React state, so the
 * address stays `/workflows` and a reload opens Workflows. Steps and Defects ask erp-api only once their tab opens; a tab's
 * count shows once its list has loaded. The black button follows the tab.
 */
function WorkflowsList({ canCreate, timeZone }: { canCreate: boolean; timeZone: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("workflows");
  const [creating, setCreating] = useState<Tab | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const workflows = useWorkflows();
  // Not enabled here: these only read what the tab has loaded, for its count.
  const steps = useStepTypeList(false);
  const defects = useDefects(false);
  const counts: Record<Tab, number | undefined> = { workflows: workflows.data?.length, steps: steps.data?.length, defects: defects.data?.length };
  const current = TABS.find((one) => one.value === tab)!;
  const close = () => setCreating(null);
  // Radix returns focus to what had it; the button is the one place a new one starts.
  const returnFocus = () => newButton.current?.focus();

  return (
    <>
      <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)} className="gap-3">
        <div className="flex items-center gap-3 pt-1">
          <h1 className="text-title font-semibold">Workflows</h1>
          {canCreate && (
            <Button ref={newButton} className="ml-auto min-h-11 md:min-h-0" onClick={() => setCreating(tab)}>
              <Plus aria-hidden />
              {current.button}
            </Button>
          )}
        </div>
        <section aria-label="Workflows" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
          <TabsList variant="line" aria-label="Workflows views" className="h-auto! self-start">
            {TABS.map(({ value, name }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="h-11 flex-none px-3 text-ink-2 group-data-horizontal/tabs:after:bottom-0 data-active:font-semibold data-active:text-ink"
              >
                {name}
                {counts[value] !== undefined && (
                  <>
                    {" "}
                    <span className="text-caption font-medium text-ink-2 tabular-nums">{counts[value]}</span>
                  </>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="workflows">
            <WorkflowsTab list={workflows} canWrite={canCreate} timeZone={timeZone} />
          </TabsContent>
          <TabsContent value="steps">
            <StepsTable canWrite={canCreate} />
          </TabsContent>
          <TabsContent value="defects">
            <DefectsTable canWrite={canCreate} />
          </TabsContent>
        </section>
      </Tabs>
      <WorkflowNameDialog
        mode="new"
        open={creating === "workflows"}
        onClose={close}
        onSaved={(summary) => router.push(workflowHref(summary))}
        returnFocus={returnFocus}
      />
      <ListNameDialog kind="step" mode="new" open={creating === "steps"} onClose={close} returnFocus={returnFocus} />
      <ListNameDialog kind="defect" mode="new" open={creating === "defects"} onClose={close} returnFocus={returnFocus} />
    </>
  );
}

function WorkflowsTab({ list, canWrite, timeZone }: { list: ReturnType<typeof useWorkflows>; canWrite: boolean; timeZone: string }) {
  const [view, setView] = useState(EMPTY_VIEW);
  const workflows = list.data;

  if (!workflows) {
    return list.isPending ? (
      <ListLoading label="Loading workflows" />
    ) : (
      <div className="px-1 pt-3">
        <LoadFailure error={list.error} fallback="Workflows couldn't be loaded." onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (workflows.length === 0) {
    return (
      <ListEmpty title="No workflows yet">
        A workflow is the steps a kind of product goes through, in order.
        {canWrite ? " Make one, then pick which categories use it in Catalog." : ""}
      </ListEmpty>
    );
  }
  const shown = workflows.filter((workflow) => matchesView(view, workflow.name, inUse(workflow)));
  return (
    <>
      <ListTools
        noun="workflows"
        view={view}
        onChange={setView}
        statusOptions={[
          { value: "any", label: "Any" },
          { value: "on", label: "In use" },
          { value: "off", label: "Not used" },
        ]}
        count={plural(shown.length, "workflow")}
      />
      {shown.length === 0 ? (
        <NoMatch noun="workflows" view={view} onClear={() => setView(EMPTY_VIEW)} />
      ) : (
        <WorkflowsTable workflows={shown} canWrite={canWrite} timeZone={timeZone} />
      )}
    </>
  );
}

function stepsText(workflow: WorkflowSummary): string {
  return workflow.steps_count > 0 ? plural(workflow.steps_count, "step") : "No steps yet";
}

/**
 * From 1024 px every column; at 768 Steps moves under the name ("3 steps · Version 4"); below 640 a row is one stacked cell
 * with its menu. A row opens the workflow's page; with `workflow.write` its ⋯ menu has Open and Rename.
 */
function WorkflowsTable({ workflows, canWrite, timeZone }: { workflows: WorkflowSummary[]; canWrite: boolean; timeZone: string }) {
  const router = useRouter();
  const tablet = useMediaQuery("(min-width: 640px)");
  const full = useMediaQuery("(min-width: 1024px)");
  const [renaming, setRenaming] = useState<WorkflowSummary | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const focus = useMenuFocus(box);

  function open(event: MouseEvent<HTMLTableRowElement>, workflow: WorkflowSummary) {
    // The name's link and the menu (its items are in a portal, which React still bubbles through) handle their own clicks.
    if ((event.target as HTMLElement).closest("a, button, [role=menuitem]")) return;
    router.push(workflowHref(workflow));
  }

  return (
    <>
      <div ref={box} tabIndex={-1} className="outline-none">
        <table className="w-full border-collapse text-sm">
          <thead className="max-sm:sr-only">
            <tr>
              <Head className="sm:w-[26%]">Workflow</Head>
              {tablet && <Head>Used in</Head>}
              {full && <Head className="w-28">Steps</Head>}
              {tablet && <Head className="w-28">Status</Head>}
              {canWrite && (
                <Head className="w-px">
                  <span className="sr-only">Actions</span>
                </Head>
              )}
            </tr>
          </thead>
          <tbody>
            {workflows.map((workflow) => {
              const usedBy = usedByText(workflow);
              const used = inUse(workflow);
              const status = <StatusText on={used} word={used ? "In use" : "Not used"} />;
              const version = workflow.version === null ? "Not saved yet" : `Version ${versionText(workflow.version, workflow.changed_at, timeZone)}`;
              return (
                <tr
                  key={workflow.id}
                  onClick={(event) => open(event, workflow)}
                  className="cursor-pointer hover:bg-panel-soft has-[a:focus-visible]:bg-panel-soft has-[a:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]"
                >
                  {/*
                    `max-w-0` gives the cell only its share of the width (all that's left on a phone, 26% from 640px), so a long name
                    is cut, not the table widened: a name's full length would otherwise set the column's width. The name wraps
                    to two lines (`line-clamp-2`) so more of it can be read than on one line; `title` gives the rest to a mouse.
                  */}
                  <Cell className="w-full max-w-0 sm:w-[26%]">
                    <div className="flex min-w-0 flex-col pointer-coarse:min-h-11 pointer-coarse:justify-center">
                      <Link href={workflowHref(workflow)} title={workflow.name} className="line-clamp-2 font-semibold text-ink outline-none [overflow-wrap:anywhere] hover:underline">
                        {workflow.name}
                      </Link>
                      {full && <span className="truncate text-caption text-ink-2">{version}</span>}
                      {tablet && !full && (
                        <span className="truncate text-caption text-ink-2">
                          {stepsText(workflow)} · {workflow.version === null ? version : `Version ${workflow.version}`}
                        </span>
                      )}
                      {!tablet && (
                        <>
                          <span className={cn("[overflow-wrap:anywhere]", usedBy ? "text-ink" : "text-ink-2")}>{usedBy ?? "Nothing yet"}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption">
                            <span className={workflow.steps_count > 0 ? "text-ink" : "text-ink-2"}>{stepsText(workflow)}</span>
                            {status}
                          </span>
                        </>
                      )}
                    </div>
                  </Cell>
                  {tablet && <Cell className={cn("[overflow-wrap:anywhere]", usedBy ? "text-ink" : "text-ink-2")}>{usedBy ?? "Nothing yet"}</Cell>}
                  {full && <Cell className={workflow.steps_count > 0 ? "text-ink" : "text-ink-2"}>{workflow.steps_count > 0 ? workflow.steps_count : "None yet"}</Cell>}
                  {tablet && <Cell>{status}</Cell>}
                  {canWrite && (
                    <Cell className="max-sm:align-top">
                      <RowMenu
                        id={workflow.id}
                        name={workflow.name}
                        items={[
                          { label: "Open", icon: <ArrowRight aria-hidden />, onSelect: () => router.push(workflowHref(workflow)) },
                          {
                            label: "Rename",
                            icon: <Pencil aria-hidden />,
                            onSelect: () => {
                              focus.remember(workflow.id);
                              setRenaming(workflow);
                            },
                          },
                        ]}
                      />
                    </Cell>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <WorkflowNameDialog
        mode="rename"
        initial={renaming?.name}
        id={renaming?.id}
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        onSaved={() => {}}
        returnFocus={() => focus.refocus()}
      />
    </>
  );
}
