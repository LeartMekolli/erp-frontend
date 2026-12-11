"use client";

import { useEffect, useState } from "react";

/** How long typed input stands still before something is asked about it: a typed address's shipping methods, a typed configuration's check and price. */
export const SETTLE_DELAY_MS = 400;

/** `value`, once it has stopped changing for `ms` milliseconds. */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
