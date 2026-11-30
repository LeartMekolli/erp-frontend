"use client";

import { TriangleAlert } from "lucide-react";
import { useState } from "react";

import { cn } from "cn";

import { FormMessage } from "@/components/auth/form-message";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { submitErrorText } from "@/components/production/submit-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Skill } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { useUpdateSkill } from "@/lib/settings/queries";

/** The people who hold it keep it on record, from erp-api's `holders_count`; nothing to say when nobody does. */
function keepsText(holders: number): string | null {
  if (holders === 0) return null;
  return holders === 1 ? "The 1 person who holds it keeps it on record." : `The ${holders} people who hold it keep it on record.`;
}

/**
 * Archive {skill}? (Skills mock shot 4), from a row's ⋯ menu. A step that requires the skill is named with its
 * workflow, and the dialog says only the owner can work it until the skill is restored (erp-api counts holders
 * of an archived skill as not holding it); a skill no step requires says so. `skill` is the one asked about, or null.
 */
export function ArchiveSkillDialog({
  skill,
  onClose,
  returnFocus,
}: {
  skill: Skill | null;
  onClose: () => void;
  /** Where focus goes once it closes: the ⋯ button. */
  returnFocus: () => void;
}) {
  const update = useUpdateSkill();
  const online = useOnline();
  const [message, setMessage] = useState<string | null>(null);
  const [shown, setShown] = useState(skill);
  // Keeps the skill while the dialog fades out.
  if (skill && skill !== shown) setShown(skill);
  const asked = skill ?? shown;

  function close() {
    if (update.isPending) return;
    setMessage(null);
    onClose();
  }

  async function confirm() {
    if (!asked) return;
    setMessage(null);
    try {
      await update.mutateAsync({ id: asked.id, archived: true });
    } catch (error) {
      setMessage(submitErrorText(error));
      return;
    }
    onClose();
  }

  const keeps = asked ? keepsText(asked.holders_count) : null;

  return (
    <Dialog open={skill !== null} onOpenChange={(open) => !open && close()}>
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
          <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{`Archive ${asked?.name ?? ""}?`}</DialogTitle>
          {asked && asked.required_by.length > 0 ? (
            <>
              <DialogDescription className="text-sm text-ink-2">
                These steps require it, so only the owner can work them until you restore it or change the step:
              </DialogDescription>
              <ul className="flex flex-col">
                {asked.required_by.map((entry) => (
                  <li key={entry.step.id} className="flex items-start gap-2.5 border-b border-line py-2 last:border-b-0">
                    <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
                    <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                      <span className="block font-medium text-ink">{entry.step.name}</span>
                      <span className="block text-caption text-ink-2">{entry.workflow.name}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {keeps && <p className="text-sm text-ink-2">{keeps}</p>}
            </>
          ) : (
            <DialogDescription className="text-sm text-ink-2">
              No step requires it. It leaves the list and can&apos;t be given to anyone until you restore it.
            </DialogDescription>
          )}
        </div>
        {message && <FormMessage tone="error">{message}</FormMessage>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          {!online && <span className="text-caption text-ink-2 sm:mr-auto">You&apos;re offline.</span>}
          <Button variant="secondary" onClick={close} disabled={update.isPending}>
            Keep it
          </Button>
          <Button
            onClick={() => void confirm()}
            disabled={!online || update.isPending}
            aria-busy={update.isPending || undefined}
            className="bg-late-ink hover:bg-late-ink/85"
          >
            {update.isPending ? "Archiving…" : "Archive"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
