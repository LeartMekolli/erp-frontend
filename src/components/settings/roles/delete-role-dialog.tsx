"use client";

import { useState } from "react";

import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isApiProblem } from "@/lib/api/problem";
import type { Role } from "@/lib/api/schema-types";
import { useOnline } from "@/lib/query/use-online";
import { roleName } from "@/lib/settings/labels";
import { useDeleteRole, usePermissions } from "@/lib/settings/queries";

import { deleteRoleText, roleRefusal } from "./role-words";

/**
 * Delete {role}? (Roles mock shot 8), from a custom role's ⋯ menu: says what it does from erp-api's counts, and
 * asks first since it can't be undone. erp-api's 409 `only_role` names who would be left with no role and
 * what to do; Delete then stays off until the dialog is opened again. `role` is the one asked about, or null.
 */
export function DeleteRoleDialog({
  role,
  onClose,
  onDeleted,
  returnFocus,
}: {
  role: Role | null;
  onClose: () => void;
  onDeleted: () => void;
  /** Where focus goes when it closes without deleting: the ⋯ button. */
  returnFocus: () => void;
}) {
  const remove = useDeleteRole();
  const online = useOnline();
  const catalogue = usePermissions(true);
  const [refused, setRefused] = useState<unknown>(null);
  const [deleted, setDeleted] = useState(false);
  const [shown, setShown] = useState(role);
  // Keeps the role while the dialog fades out.
  if (role && role !== shown) setShown(role);
  const asked = role ?? shown;
  const stuck = isApiProblem(refused) && refused.code === "only_role";
  const name = asked ? roleName(asked) : "";

  function close() {
    if (remove.isPending) return;
    setRefused(null);
    onClose();
  }

  async function confirm() {
    if (!asked) return;
    setRefused(null);
    try {
      await remove.mutateAsync({ id: asked.id });
    } catch (error) {
      setRefused(error);
      return;
    }
    setDeleted(true);
    onClose();
    onDeleted();
  }

  return (
    <Dialog open={role !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        role="alertdialog"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Once deleted, the panel closes and the ⋯ button goes with it.
          if (!deleted) returnFocus();
        }}
        className="max-w-[calc(100%-1.5rem)] gap-5 p-5 sm:max-w-md max-sm:top-auto max-sm:bottom-3 max-sm:translate-y-0"
      >
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{`Delete ${name}?`}</DialogTitle>
          <DialogDescription className="text-sm text-ink-2">{asked ? deleteRoleText(asked) : ""}</DialogDescription>
        </div>
        {refused !== null && <FormMessage tone="error">{roleRefusal(refused, catalogue.data, "delete")}</FormMessage>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={remove.isPending}>
            {stuck ? "Close" : "Keep it"}
          </Button>
          <Button
            onClick={() => void confirm()}
            disabled={stuck || !online || remove.isPending}
            aria-busy={remove.isPending || undefined}
            className="bg-late-ink hover:bg-late-ink/85"
          >
            {remove.isPending ? "Deleting…" : "Delete role"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
