"use client";

import { cn } from "cn";
import { TriangleAlert } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { LoadFailure } from "@/components/data/load-failure";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import { workflowRefusalText } from "@/lib/catalog/categories";
import { useOnline } from "@/lib/query/use-online";
import { useWorkflow, useWorkflows } from "@/lib/workflows/queries";

/** A product named in a list: what is shown of it and whether it is live. */
export interface CatalogRef {
  id: string;
  name: string;
  active: boolean;
}

export interface WorkflowChangeProps {
  /** The workflow now in use, or null for none. */
  current: { id: string; name: string } | null;
  /**
   * Sets the workflow. The caller does the work; this waits for it and closes when it worked. A rejection stays in the dialog:
   * a 403 `pricing_permission_required` as the pricing sentence, anything else in erp-api's words.
   */
  onSave: (workflowId: string) => Promise<void>;
  /** Products that have a workflow of their own, so changing this one leaves them as they are. */
  notAffected?: CatalogRef[];
  /** More beside Change: a product's "Use the category's". */
  extra?: ReactNode;
  /** Without it the workflow is only shown (no `workflow.write`). */
  canChange?: boolean;
  /** What reads when there is no workflow: "None" by default. */
  emptyLabel?: string;
}

/**
 * A workflow's name with Change, and a dialog that picks another workflow from `GET /workflow/workflows`. It knows nothing of
 * what the workflow belongs to: a category or a product hands it the current one and what to do with the pick. Nothing is sent
 * before Save.
 */
export function WorkflowChange({ current, onSave, notAffected = [], extra, canChange = true, emptyLabel = "None" }: WorkflowChangeProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 text-sm font-medium text-ink [overflow-wrap:anywhere]">{current?.name ?? emptyLabel}</p>
        <div className="flex flex-wrap items-center gap-2">
          {extra}
          {canChange && (
            <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" aria-label="Change workflow" onClick={() => setOpen(true)}>
              Change
            </Button>
          )}
        </div>
      </div>
      {open && <ChangeDialog current={current} notAffected={notAffected} onSave={onSave} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ChangeDialog({ current, notAffected, onSave, onClose }: { current: WorkflowChangeProps["current"]; notAffected: CatalogRef[]; onSave: WorkflowChangeProps["onSave"]; onClose: () => void }) {
  const id = useId();
  const online = useOnline();
  const sending = useRef(false);
  const workflows = useWorkflows();
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The steps erp-api names by key, once a refusal has come: their names are in the workflows' details.
  const [priced, setPriced] = useState<string[] | null>(null);
  const refused = priced !== null;
  const from = useWorkflow(current?.id ?? "", refused && current !== null);
  const to = useWorkflow(chosen, refused && chosen !== "");

  const others = (workflows.data ?? []).filter((workflow) => workflow.id !== current?.id);

  async function save() {
    if (sending.current || !online || chosen === "") return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    setPriced(null);
    try {
      await onSave(chosen);
      onClose();
    } catch (error) {
      if (isApiProblem(error) && error.status === 403 && error.code === "pricing_permission_required") {
        setPriced(Array.isArray(error.steps) ? error.steps.filter((one): one is string => typeof one === "string") : []);
      } else {
        setProblem(errorMessage(error));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const loadingNames = refused && (from.isLoading || to.isLoading);
  const steps = [...(from.data?.current_version?.steps ?? []), ...(to.data?.current_version?.steps ?? [])];
  const refusalText = refused && !loadingNames ? workflowRefusalText(priced, steps) : null;

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className={cn(DIALOG_SHEET, "sm:max-w-md")}>
        <DialogTitle className="text-[17px] font-semibold">Change workflow</DialogTitle>
        <DialogDescription className="text-sm text-ink-2">{current ? `Now: ${current.name}.` : "No workflow is set."}</DialogDescription>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
            {workflows.isError ? (
              <LoadFailure error={workflows.error} fallback="The workflows couldn’t be loaded." onRetry={() => void workflows.refetch()} />
            ) : (
              <Field id={`${id}-workflow`} label="New workflow">
                {(aria) => (
                  <NativeSelect {...aria} className="pointer-coarse:h-11" value={chosen} disabled={workflows.isPending} onChange={(event) => setChosen(event.target.value)}>
                    <option value="">{workflows.isPending ? "Loading…" : "Pick a workflow"}</option>
                    {others.map((workflow) => (
                      <option key={workflow.id} value={workflow.id}>
                        {workflow.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            )}
            {notAffected.length > 0 && (
              <ul className="flex flex-col gap-1 text-sm text-ink-2 [overflow-wrap:anywhere]">
                {notAffected.map((product) => (
                  <li key={product.id}>{`${product.name} has its own workflow: not affected`}</li>
                ))}
              </ul>
            )}
          </fieldset>
          {(problem ?? refusalText) && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {problem ?? refusalText}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className="pointer-coarse:h-11" disabled={!online || busy || chosen === ""} aria-busy={busy || undefined}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
