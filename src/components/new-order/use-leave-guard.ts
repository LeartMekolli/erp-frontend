"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export interface LeaveGuard {
  /** Goes to `href` at once when nothing is entered; otherwise asks first. */
  requestLeave: (href: string) => void;
  /** Turns the guard off for good, then goes to `href`: for when what was entered is saved, such as a placed order. */
  leaveNow: (href: string) => void;
  /** `href` is where Leave would go, so a caller can hand that page a note only once Leave is chosen. */
  dialog: { open: boolean; href: string | null; leave: () => void; stay: () => void };
}

/** The link a click would follow inside this app, or null for anything the browser should handle itself. */
function followedHref(event: MouseEvent): string | null {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  if (!(event.target instanceof Element)) return null;
  const link = event.target.closest("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return null;
  const target = link.getAttribute("target");
  if ((target && target !== "_self") || link.hasAttribute("download")) return null;
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  // The same page, or a jump within it, loses nothing.
  if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * While `dirty`: the browser asks before the tab closes or reloads, and a click on a link inside AMI
 * opens the Leave dialog instead of following it.
 */
export function useLeaveGuard(dirty: boolean): LeaveGuard {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const dirtyRef = useRef(dirty);
  // Read by the listeners themselves, so the guard is off at once, before React removes them.
  const released = useRef(false);

  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (released.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    function onClick(event: MouseEvent) {
      if (released.current) return;
      const href = followedHref(event);
      if (href === null) return;
      event.preventDefault();
      event.stopPropagation();
      setPending(href);
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  function requestLeave(href: string) {
    if (dirtyRef.current && !released.current) setPending(href);
    else router.push(href);
  }

  function leaveNow(href: string) {
    released.current = true;
    setPending(null);
    router.push(href);
  }

  return {
    requestLeave,
    leaveNow,
    dialog: {
      open: pending !== null,
      href: pending,
      leave() {
        if (pending === null) return;
        const href = pending;
        setPending(null);
        router.push(href);
      },
      stay() {
        setPending(null);
      },
    },
  };
}
