"use client";

import { ArrowLeft, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";

import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/lib/use-media-query";

const CloseContext = createContext<() => void>(() => {});

/** Where focus may land that isn't the list behind the panel: another dialog, a menu, a popover. */
const LAYERED = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';

/**
 * A panel floating over the right of a list, which stays usable behind it: clicking another row switches
 * what the panel shows instead of closing it. 460px (`narrow`) or 600px (`wide`) from 768px, full screen
 * below with the footer as a bar at the bottom, where it traps focus. Esc or Close shuts it, and focus goes back to the last
 * thing focused outside it (the row that opened it, or the row it was switched to).
 *
 * `label` names the panel for screen readers. Children are a `SidePanelHead` and a `SidePanelBody`;
 * `footer` sits under the body and stays put while the body scrolls. `fallbackFocus` says where focus goes on
 * close when that element has gone (its row was deleted), so a keyboard user doesn't land on the page's start.
 */
export function SidePanel({
  open,
  width,
  label,
  onClose,
  children,
  footer,
  fallbackFocus,
  onEscapeKeyDown,
}: {
  open: boolean;
  width: "narrow" | "wide";
  label: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  fallbackFocus?: () => HTMLElement | null | undefined;
  /** Esc reaches this first, from the panel's topmost layer; `preventDefault()` keeps the panel open. */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const wide = useMediaQuery("(min-width: 768px)");

  // Radix would give focus back to a trigger, and the panel has none: the rows open it. So it remembers
  // the last element focused outside it, which is the row clicked last, and goes back there on close.
  useEffect(() => {
    const track = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || content.current?.contains(target) || target.closest(LAYERED)) return;
      opener.current = target;
    };
    document.addEventListener("focusin", track);
    return () => document.removeEventListener("focusin", track);
  }, []);

  return (
    <Sheet
      open={open}
      // Below 768px the panel covers the list, so focus stays inside it; from 768px the list stays usable.
      modal={!wide}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        ref={content}
        side="right"
        showCloseButton={false}
        aria-describedby={undefined}
        // Clicks and focus on the list behind leave it open; the list switches what it shows.
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={onEscapeKeyDown}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus();
          else fallbackFocus?.()?.focus();
        }}
        className={cn(
          "gap-0 overflow-hidden bg-card p-0 text-ink",
          "data-[side=right]:inset-0 data-[side=right]:h-auto data-[side=right]:w-full data-[side=right]:border-l-0 data-[side=right]:sm:max-w-none",
          "data-[side=right]:md:inset-y-3 data-[side=right]:md:right-3 data-[side=right]:md:left-auto data-[side=right]:md:max-w-[calc(100vw-24px)] data-[side=right]:md:rounded-[20px] data-[side=right]:md:shadow-[0_12px_40px_rgb(22_20_28/0.16)]",
          width === "wide" ? "data-[side=right]:md:w-[600px]" : "data-[side=right]:md:w-[460px]",
          "motion-reduce:data-closed:animate-none motion-reduce:data-open:animate-none",
        )}
      >
        <SheetTitle asChild>
          <span className="sr-only">{label}</span>
        </SheetTitle>
        <CloseContext.Provider value={onClose}>{children}</CloseContext.Provider>
        {footer && <SidePanelFoot>{footer}</SidePanelFoot>}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The panel's top row: `children` (a heading and a line under it), the Close button from 768px, and on a
 * phone a back arrow to the list. With `onBack` (a step inside the panel, like Change roles) the arrow goes
 * back there instead, on every screen size.
 */
export function SidePanelHead({
  children,
  onBack,
  backLabel = "Back",
  className,
}: {
  children: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  className?: string;
}) {
  const close = useContext(CloseContext);
  // Every button here is `type="button"`: the head sits inside an editor's form, where a plain button would submit it.
  return (
    <div className={cn("flex shrink-0 items-center gap-2.5 border-b border-line px-5 pt-[max(16px,env(safe-area-inset-top))] pb-3.5 md:pt-4.5", className)}>
      {onBack ? (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={backLabel} onClick={onBack} className="-ml-2 text-ink">
          <ArrowLeft aria-hidden />
        </Button>
      ) : (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to the list" onClick={close} className="-ml-2 text-ink md:hidden">
          <ArrowLeft aria-hidden />
        </Button>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">{children}</div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={close} className="-mr-2 self-start max-md:hidden">
        <X aria-hidden />
      </Button>
    </div>
  );
}

/**
 * The bar under the body that stays put while it scrolls: Save and Cancel, or the person's Deactivate. `SidePanel`'s
 * `footer` uses it; a step inside the panel that keeps its own form state (Change roles) puts one in its children.
 */
export function SidePanelFoot({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex shrink-0 flex-wrap items-center gap-2.5 border-t border-line bg-card px-5 py-3 max-md:pb-[max(12px,env(safe-area-inset-bottom))]", className)}>
      {children}
    </div>
  );
}

/** The part of the panel that scrolls. */
export function SidePanelBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5", className)}>{children}</div>;
}
