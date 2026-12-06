"use client";

import { cn } from "cn";
import { useState } from "react";

import { FormMessage } from "@/components/auth/form-message";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { submitErrorText } from "@/components/production/submit-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isApiProblem } from "@/lib/api/problem";
import type { DefectListItem, StepTypeListItem, StepTypeUsage } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useUpdateDefect, useUpdateStepType } from "@/lib/workflows/queries";
import { defectUsedIn, reworkHereText } from "@/lib/workflows/words";

/** What a list holds: steps or defects. */
export type ListKind = "step" | "defect";

/** What blocks turning a step type off: the workflows that have it (erp-api's 409 `in_use` carries nothing else). */
type BlockingUsage = Pick<StepTypeUsage, "workflows">;

/** What erp-api's 409 `in_use` carries as `used_by`, when it has the shape of a step type's usage. */
function usageFrom(value: unknown): BlockingUsage | null {
  if (typeof value !== "object" || value === null) return null;
  const usage = value as Partial<BlockingUsage>;
  return Array.isArray(usage.workflows) ? { workflows: usage.workflows } : null;
}

/** What still uses a step type: a Workflows group, left out when empty. */
export function usageGroups(usage: BlockingUsage): { title: string; lines: string[] }[] {
  const groups = [{ title: "Workflows", lines: usage.workflows.map((use) => `${use.step.name} in ${use.workflow.name}`) }];
  return groups.filter((group) => group.lines.length > 0);
}

/**
 * Turn off {name}? (Steps and defects mock shot 4). A defect may be turned off while it is used; the steps that have it keep
 * it. A step may not: erp-api refuses with what uses it (409 `in_use`), and the dialog says what to take it out of, with only
 * Close. `item` is the one asked about, or null while closed. Turning on needs no confirmation, so it isn't here.
 */
export function TurnOffDialog({
  kind,
  item,
  onClose,
  returnFocus,
}: {
  kind: ListKind;
  item: StepTypeListItem | DefectListItem | null;
  onClose: () => void;
  /** Where focus goes once it closes: the row's ⋯ button. */
  returnFocus: () => void;
}) {
  const updateStep = useUpdateStepType();
  const updateDefect = useUpdateDefect();
  const online = useOnline();
  const pending = updateStep.isPending || updateDefect.isPending;
  const [message, setMessage] = useState<string | null>(null);
  const [refused, setRefused] = useState<BlockingUsage | null>(null);
  const [shown, setShown] = useState(item);
  // Keeps the item while the dialog fades out.
  if (item && item !== shown) setShown(item);
  const asked = item ?? shown;

  function close() {
    if (pending) return;
    setMessage(null);
    setRefused(null);
    onClose();
  }

  async function confirm() {
    if (!asked) return;
    setMessage(null);
    try {
      if (kind === "step") await updateStep.mutateAsync({ id: asked.id, active: false });
      else await updateDefect.mutateAsync({ id: asked.id, active: false });
    } catch (error) {
      if (isApiProblem(error) && error.status === 409 && error.code === "in_use") {
        // Where it is used, from the refusal; the list's own reading of it is the fallback.
        const usage = usageFrom(error.used_by) ?? usageFrom(asked.used_by);
        if (usage) {
          setRefused(usage);
          return;
        }
      }
      setMessage(submitErrorText(error));
      return;
    }
    onClose();
  }

  const groups = refused ? usageGroups(refused) : [];
  const defectUse = kind === "defect" && asked ? defectUsedIn((asked as DefectListItem).used_by) : null;
  // Usual settings elsewhere that rework at this step don't block turning it off; their reworks go back to the same step.
  const reworkHere = kind === "step" && asked && !refused ? reworkHereText((asked as StepTypeListItem).used_by) : null;
  const title = refused ? `${asked?.name ?? ""} is still used` : `Turn off ${asked?.name ?? ""}?`;
  const description = refused
    ? "Take it out of these first, then turn it off."
    : kind === "step"
      ? "It can’t be added to workflows any more."
      : `It can’t be added to workflows any more. Where it’s used now, it stays${defectUse ? `: ${defectUse}.` : "."}`;

  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        role="alertdialog"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className={cn(DIALOG_SHEET, "sm:max-w-md")}
      >
        <div className="flex flex-col gap-3">
          <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="text-sm text-ink-2">{description}</DialogDescription>
          {reworkHere && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{reworkHere}</p>}
          {refused && (
            <ul className="flex flex-col">
              {groups.map((group) => (
                <li key={group.title} className="flex flex-col gap-0.5 border-b border-line py-2 last:border-b-0">
                  <span className="text-caption font-semibold text-ink">{group.title}</span>
                  {group.lines.map((line) => (
                    <span key={line} className="text-sm text-ink-2 [overflow-wrap:anywhere]">
                      {line}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </div>
        {message && <FormMessage tone="error">{message}</FormMessage>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          {!online && !refused && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
          {refused ? (
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={() => void confirm()} disabled={!online || pending} aria-busy={pending || undefined}>
                {pending ? "Turning off…" : "Turn off"}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
