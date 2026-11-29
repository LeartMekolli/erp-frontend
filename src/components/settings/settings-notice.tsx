"use client";

import { CircleCheck, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "cn";

import { Button } from "@/components/ui/button";

/**
 * How long the live region stays empty before its words go in. A region inserted already holding its text
 * often isn't read by screen readers; one that is in the page first, then filled, is (as `CreatedNotice`).
 */
const ANNOUNCE_AFTER_MS = 100;

const TONES = {
  info: { box: "bg-lilac text-violet-ink", icon: CircleCheck },
  warn: { box: "bg-collect/15 text-warn", icon: TriangleAlert },
} as const;

/**
 * A notice above Settings' tabs, after something done in a dialog: "Invitation sent to …", or in warning
 * ink when it only half worked. The words are announced politely; `action` (Send again, say) sits at the
 * end, and the X dismisses it. `icon` replaces the tone's own (a check, or a warning sign).
 */
export function SettingsNotice({
  tone,
  children,
  action,
  icon,
  onDismiss,
}: {
  tone: "info" | "warn";
  children: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
  onDismiss: () => void;
}) {
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFilled(true), ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const Icon = icon ?? TONES[tone].icon;

  return (
    <div className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl px-3.5 py-2.5 text-sm", TONES[tone].box)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <div role="status" className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {filled && children}
      </div>
      {filled && action}
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss} className="-my-1 shrink-0 text-inherit hover:bg-card/60 hover:text-inherit">
        <X aria-hidden />
      </Button>
    </div>
  );
}
