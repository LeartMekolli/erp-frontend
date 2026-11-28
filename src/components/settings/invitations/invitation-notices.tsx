"use client";

import { Mail, MailX } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { StaffInvitation } from "@/lib/api/schema-types";
import { useCan } from "@/lib/auth/permissions";
import { useOnline } from "@/lib/query/use-online";
import { useInvite, usePermissions } from "@/lib/settings/queries";

import { SettingsNotice } from "../settings-notice";

import { invitationRefusal, namesPermissions } from "./invitation-words";

/**
 * After Invite someone or Send again (Invitations mock shot 4): "… is invited for 7 days.", or in warning ink
 * when erp-api says the email wasn't sent, with Send again. That invites the same email and role once more,
 * which replaces the invitation in erp-api, with a fresh `Idempotency-Key` since the last one succeeded;
 * the notice then follows the new answer.
 */
export function InvitedNotice({ invitation, onDismiss }: { invitation: StaffInvitation; onDismiss: () => void }) {
  const [shown, setShown] = useState(invitation);
  const send = useInvite();
  const online = useOnline();
  const notSent = shown.email_status === "failed";
  const catalogue = usePermissions(useCan("role.read") && namesPermissions(send.error));

  function sendAgain() {
    send.mutate({ email: shown.email, role_id: shown.role.id }, { onSuccess: setShown });
  }

  return (
    <SettingsNotice
      tone={notSent ? "warn" : "info"}
      icon={notSent ? MailX : Mail}
      onDismiss={onDismiss}
      action={
        notSent && (
          <Button
            variant="secondary"
            className="h-9 px-3 pointer-coarse:h-11"
            disabled={!online || send.isPending}
            aria-busy={send.isPending || undefined}
            onClick={sendAgain}
          >
            {send.isPending ? "Sending…" : "Send again"}
          </Button>
        )
      }
    >
      {/* erp-api usually answers while the email is still `sending`, so only a failure is called out; the
          Invitations row says how the email went. */}
      {notSent ? `${shown.email} is invited, but the email wasn't sent.` : `${shown.email} is invited for 7 days.`}
      {send.isError && (
        <span role="alert" className="block text-late-ink">
          {invitationRefusal(send.error, catalogue.data)}
        </span>
      )}
    </SettingsNotice>
  );
}

/** Send again from the list, turned down by erp-api: why, in words. */
export function RefusedNotice({ error, onDismiss }: { error: unknown; onDismiss: () => void }) {
  const catalogue = usePermissions(useCan("role.read") && namesPermissions(error));
  return (
    <SettingsNotice tone="warn" onDismiss={onDismiss}>
      {invitationRefusal(error, catalogue.data)}
    </SettingsNotice>
  );
}
