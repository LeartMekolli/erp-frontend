import { cn } from "cn";
import { Hand, Lock, TrendingUp, TriangleAlert } from "lucide-react";

import type { PriceSource } from "@/lib/catalog/words";

const ICONS = { metal: TrendingUp, fixed: Lock, hand: Hand, warning: TriangleAlert } as const;

/** Where a price comes from, as an icon and words: a warning (a fallback, an old feed price, no price) never shows by colour alone. */
export function PriceSourceLine({ source, className }: { source: PriceSource; className?: string }) {
  const Icon = ICONS[source.icon];
  return (
    <span className={cn("inline-flex items-start gap-1.5 [overflow-wrap:anywhere]", source.icon === "warning" ? "text-late-ink" : "text-ink-2", className)}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      {source.text}
    </span>
  );
}
