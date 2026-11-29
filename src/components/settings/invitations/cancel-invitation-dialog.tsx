"use client";

import { useState } from "react";

import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { StaffInvitation } from "@/lib/api/schema-types";
import { useCan } from "@/lib/auth/permissions";
import { useOnline } from "@/lib/query/use-online";
import { useCancelInvitation, usePermissions } from "@/lib/settings/queries";

import { invitationRefusal, namesPermissions } from "./invitation-words";

/**
 * Cancel this invitation? (Invitations mock shot 5): asks first, since the link stops working at once.
 * `invitation` is the one asked about, or null while closed. `onClosed` gives focus back, as the list knows
 * where it should go (the row is gone once it's cancelled). A refusal stays in the dialog, in words.
 */
export function CancelInvitationDialog({
  invitation,
  onClose,
  onClosed,
}: {
  invitation: StaffInvitation | null;
  onClose: () => void;
  onClosed: () => void;
}) {
  const cancel = useCancelInvitation();
  const online = useOnline();
  const [refused, setRefused] = useState<unknown>(null);
  const [shown, setShown] = useState(invitation);
  // Keeps the last invitation while the dialog fades out.
  if (invitation && invitation !== shown) setShown(invitation);
  const asked = invitation ?? shown;
  const catalogue = usePermissions(useCan("role.read") && namesPermissions(refused));

  async function confirm() {
    if (!asked) return;
    setRefused(null);
    try {
      await cancel.mutateAsync({ id: asked.id });
    } catch (error) {
      setRefused(error);
      return;
    }
    onClose();
  }

  return (
    <Dialog
      open={invitation !== null}
      onOpenChange={(open) => {
        if (open || cancel.isPending) return;
        setRefused(null);
        onClose();
      }}
    >
      <DialogContent
        role="alertdialog"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        className="max-w-[calc(100%-1.5rem)] gap-5 p-5 sm:max-w-md max-sm:top-auto max-sm:bottom-3 max-sm:translate-y-0"
      >
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-[17px] font-semibold">Cancel this invitation?</DialogTitle>
          <DialogDescription className="text-sm text-ink-2 [overflow-wrap:anywhere]">
            {`The link sent to ${asked?.email ?? ""} stops working now. You can invite them again later.`}
          </DialogDescription>
        </div>
        {refused !== null && <FormMessage tone="error">{invitationRefusal(refused, catalogue.data)}</FormMessage>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="secondary"
            onClick={() => {
              setRefused(null);
              onClose();
            }}
            disabled={cancel.isPending}
          >
            Keep it
          </Button>
          <Button
            onClick={() => void confirm()}
            disabled={!online || cancel.isPending}
            aria-busy={cancel.isPending || undefined}
            className="bg-late-ink hover:bg-late-ink/85"
          >
            {cancel.isPending ? "Cancelling…" : "Cancel invitation"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
