"use client";

import { useRef, useState } from "react";

import { FormMessage } from "@/components/auth/form-message";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { isApiProblem } from "@/lib/api/problem";
import type { StaffUser } from "@/lib/api/schema-types";
import { useCan } from "@/lib/auth/permissions";
import { useOnline } from "@/lib/query/use-online";
import { firstName } from "@/lib/settings/labels";
import { useDeactivate, usePermissions, useReactivate } from "@/lib/settings/queries";

import { refusalText } from "./refusal";

/**
 * The foot of someone else's panel, for `user.deactivate`: Deactivate, which asks first because it signs them
 * out at once (Users mock shot 5), or for a deactivated person Reactivate, which doesn't (shot 6).
 * A refusal says why in words; `person_holds_more` names the permissions once the catalogue is read.
 */
export function PersonStatusAction({ user, onChange }: { user: StaffUser; onChange: (user: StaffUser) => void }) {
  const deactivate = useDeactivate();
  const reactivate = useReactivate();
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<unknown>(null);
  const control = useRef<HTMLButtonElement>(null);
  const first = firstName(user.name);
  // The permission names are read only once a refusal names some.
  const names = isApiProblem(refused) && Array.isArray(refused.permissions);
  const catalogue = usePermissions(useCan("role.read") && names);
  const message = refused === null ? null : refusalText(refused, { own: false, first, catalogue: catalogue.data });

  async function confirm() {
    setRefused(null);
    try {
      await deactivate.mutateAsync({ id: user.id });
    } catch (error) {
      setRefused(error);
      return;
    }
    setAsking(false);
    onChange({ ...user, status: "deactivated" });
  }

  async function bringBack() {
    setRefused(null);
    try {
      await reactivate.mutateAsync({ id: user.id });
    } catch (error) {
      setRefused(error);
      return;
    }
    onChange({ ...user, status: "active" });
  }

  return (
    <>
      {user.status === "deactivated" ? (
        <>
          <Button ref={control} disabled={!online || reactivate.isPending} aria-busy={reactivate.isPending || undefined} onClick={() => void bringBack()} className="max-md:w-full">
            {reactivate.isPending ? "Reactivating…" : "Reactivate"}
          </Button>
          <span className="text-caption text-ink-2">They sign in with their old password.</span>
        </>
      ) : (
        <>
          <Button
            ref={control}
            variant="secondary"
            onClick={() => {
              setRefused(null);
              setAsking(true);
            }}
            className="text-late-ink max-md:w-full"
          >
            Deactivate
          </Button>
          <span className="text-caption text-ink-2">Signs them out at once.</span>
        </>
      )}
      {message && !asking && (
        <p role="alert" className="w-full text-caption text-late-ink">
          {message}
        </p>
      )}

      {/* Kept mounted after Deactivate is done, so it closes as usual and gives focus to Reactivate. */}
      <Dialog
        open={asking}
        onOpenChange={(open) => {
          if (deactivate.isPending) return;
          setAsking(open);
          if (!open) setRefused(null);
        }}
      >
        <DialogContent
          role="alertdialog"
          showCloseButton={false}
          // Opened from the panel's foot, not a `DialogTrigger`: focus goes back there (Reactivate, once it's done).
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            control.current?.focus();
          }}
          className="max-w-[calc(100%-1.5rem)] gap-5 p-5 sm:max-w-md max-sm:top-auto max-sm:bottom-3 max-sm:translate-y-0"
        >
          <div className="flex flex-col gap-1.5">
            <DialogTitle className="text-[17px] font-semibold [overflow-wrap:anywhere]">{`Deactivate ${user.name}?`}</DialogTitle>
            <DialogDescription className="text-sm text-ink-2">
              {`${first} is signed out straight away and can't sign in again. Their roles, skills and everything they did stay as they are, and you can reactivate them later.`}
            </DialogDescription>
          </div>
          {message && <FormMessage tone="error">{message}</FormMessage>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setAsking(false)} disabled={deactivate.isPending}>
              {`Keep ${first}`}
            </Button>
            <Button
              onClick={() => void confirm()}
              disabled={!online || deactivate.isPending}
              aria-busy={deactivate.isPending || undefined}
              className="bg-late-ink hover:bg-late-ink/85"
            >
              {deactivate.isPending ? "Deactivating…" : "Deactivate"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
