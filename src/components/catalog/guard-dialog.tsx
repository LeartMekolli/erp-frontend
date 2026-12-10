"use client";

import { LeaveDialog } from "@/components/new-order/leave-dialog";
import type { LeaveGuard } from "@/components/new-order/use-leave-guard";

/**
 * The question a Catalog panel asks when a click on a link inside AMI would drop what was changed ("Leave without saving?", the
 * same words as the product page). `onLeave` runs with the address just before Leave goes there, for a note to the next page
 * that must exist only when the person really leaves, never when they stay.
 */
export function GuardDialog({ guard, onLeave }: { guard: LeaveGuard["dialog"]; onLeave?: (href: string) => void }) {
  return (
    <LeaveDialog
      open={guard.open}
      stay={guard.stay}
      leave={() => {
        if (guard.href !== null) onLeave?.(guard.href);
        guard.leave();
      }}
      title="Leave without saving?"
      text="What you changed here is lost. The saved settings stay."
      stayLabel="Keep editing"
      leaveLabel="Leave"
    />
  );
}
