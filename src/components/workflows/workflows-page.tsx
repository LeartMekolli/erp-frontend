"use client";

import { cn } from "cn";
import { ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { notFound, useRouter } from "next/navigation";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import type { WorkflowSummary } from "@/lib/api/schema-types";
import { can } from "@/lib/auth/permissions";
import { useWorkflows } from "@/lib/workflows/queries";
import { usedByText, versionText } from "@/lib/workflows/words";

import { WorkflowNameDialog } from "./workflow-name-dialog";

export const workflowHref = (workflow: Pick<WorkflowSummary, "id">) => `/workflows/${workflow.id}`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `/workflows`: every workflow by name, with what uses it. Without `workflow.read` the page isn't found. */
export function WorkflowsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "workflow.read")) notFound();
  return <WorkflowsList canCreate={can(me, "workflow.write")} timeZone={me.workspace.timezone} />;
}

function WorkflowsList({ canCreate, timeZone }: { canCreate: boolean; timeZone: string }) {
  const router = useRouter();
  const list = useWorkflows();
  const [naming, setNaming] = useState(false);
  const newButton = useRef<HTMLButtonElement>(null);

  return (
    <>
      <div className="flex items-center gap-3 pt-1">
        <h1 className="text-title font-semibold">Workflows</h1>
        {canCreate && (
          <Button ref={newButton} className="ml-auto min-h-11 md:min-h-0" onClick={() => setNaming(true)}>
            <Plus aria-hidden />
            New workflow
          </Button>
        )}
      </div>
      <section aria-label="Workflows" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
        {list.isPending ? (
          <div role="status" aria-label="Loading workflows" className="flex flex-col gap-2 pt-1">
            {[0, 1, 2].map((n) => (
              <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
            ))}
          </div>
        ) : list.isError ? (
          <div className="px-1">
            <LoadFailure error={list.error} fallback="Workflows couldn't be loaded." onRetry={() => void list.refetch()} />
          </div>
        ) : list.data.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-1 py-8 text-center">
            <p className="text-sm font-semibold text-ink">No workflows yet</p>
            <p className="text-sm text-ink-2">
              A workflow is the steps a kind of product goes through, in order.
              {canCreate ? " Make one, then pick which categories use it in Catalog." : ""}
            </p>
          </div>
        ) : (
          <>
            <WorkflowsTable workflows={list.data} timeZone={timeZone} />
            <p className="px-3 pt-3 pb-1 text-caption text-ink-2">{plural(list.data.length, "workflow")}</p>
          </>
        )}
      </section>
      <WorkflowNameDialog
        mode="new"
        open={naming}
        onClose={() => {
          setNaming(false);
          // Radix returns focus to what had it; the button is the one place a new workflow starts.
          newButton.current?.focus();
        }}
        onSaved={(summary) => router.push(workflowHref(summary))}
      />
    </>
  );
}

function Head({ className, children }: { className?: string; children?: ReactNode }) {
  return <th className={cn("px-3 pt-3 pb-2 text-left text-caption font-medium text-ink-2", className)}>{children}</th>;
}

function Cell({ className, children }: { className?: string; children?: ReactNode }) {
  return <td className={cn("border-t border-line px-2.5 py-2.5 align-middle md:px-3", className)}>{children}</td>;
}

/** From 1024 px every column; at 768 no Version; below 640, the name with its steps and use under it. */
function WorkflowsTable({ workflows, timeZone }: { workflows: WorkflowSummary[]; timeZone: string }) {
  const router = useRouter();

  function open(event: MouseEvent<HTMLTableRowElement>, workflow: WorkflowSummary) {
    // The name's link handles its own clicks, a Cmd-click included.
    if ((event.target as HTMLElement).closest("a")) return;
    router.push(workflowHref(workflow));
  }

  return (
    <table className="w-full border-collapse text-sm">
      <thead className="max-sm:sr-only">
        <tr>
          <Head className="sm:w-[34%]">Workflow</Head>
          <Head className="hidden sm:table-cell">Steps</Head>
          <Head className="hidden sm:table-cell">Used by</Head>
          <Head className="hidden lg:table-cell">Version</Head>
          <Head className="w-px">
            <span className="sr-only">Open</span>
          </Head>
        </tr>
      </thead>
      <tbody>
        {workflows.map((workflow) => {
          const usedBy = usedByText(workflow);
          const steps = workflow.steps_count > 0 ? String(workflow.steps_count) : null;
          return (
            <tr
              key={workflow.id}
              onClick={(event) => open(event, workflow)}
              className="cursor-pointer hover:bg-panel-soft has-[a:focus-visible]:bg-panel-soft has-[a:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]"
            >
              {/* `max-w-0` at every size gives the name only its column's width (all that's left on a phone, 34% from 640),
                  so a long one is cut, not the table widened. */}
              <Cell className="w-full max-w-0 sm:w-[34%]">
                <span className="flex min-w-0 flex-col">
                  <Link href={workflowHref(workflow)} title={workflow.name} className="truncate font-semibold text-ink outline-none hover:underline">
                    {workflow.name}
                  </Link>
                  <span className="truncate text-caption text-ink-2 sm:hidden">
                    {steps ? plural(workflow.steps_count, "step") : "No steps yet"} · {usedBy ? `Used by ${usedBy}` : "Not used yet"}
                  </span>
                </span>
              </Cell>
              <Cell className={cn("hidden sm:table-cell", steps ? "text-ink" : "text-ink-2")}>{steps ?? "None yet"}</Cell>
              <Cell className={cn("hidden [overflow-wrap:anywhere] sm:table-cell", usedBy ? "text-ink" : "text-ink-2")}>
                {usedBy ?? "Nothing yet"}
              </Cell>
              <Cell className={cn("hidden whitespace-nowrap lg:table-cell", workflow.version === null ? "text-ink-2" : "text-ink")}>
                {versionText(workflow.version, workflow.changed_at, timeZone)}
              </Cell>
              <Cell className="text-ink-2">
                <ChevronRight aria-hidden className="size-4" />
              </Cell>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
