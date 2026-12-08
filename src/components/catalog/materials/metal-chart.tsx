"use client";

import { Sparkline } from "@/components/charts/sparkline";
import { LoadFailure } from "@/components/data/load-failure";
import type { FeedMetal } from "@/lib/api/schema-types";
import { compareDecimal } from "@/lib/catalog/decimal";
import { useMetalHistory } from "@/lib/catalog/queries";

/**
 * The metal's price over the last 30 days: a line for the shape, and a sentence for the figures, which is what a screen
 * reader gets. The sentence names the metal ("Silver"), not the material: these are the feed's prices, before any add-on or
 * hand-set price. Every figure is erp-api's text; only the line's place on the chart is worked out from numbers.
 */
export function MetalChart({ metal }: { metal: FeedMetal }) {
  const name = metal.name;
  const history = useMetalHistory(metal.metal);
  if (history.isError) return <LoadFailure error={history.error} fallback="The metal's last 30 days couldn't be loaded." onRetry={() => void history.refetch()} />;
  if (!history.data) {
    return (
      <p role="status" className="text-caption text-ink-2">
        Loading the last 30 days…
      </p>
    );
  }

  const prices = history.data.points.map((point) => point.price_per_gram);
  const lowest = prices.reduce((one, other) => (compareDecimal(other, one) < 0 ? other : one), prices[0] ?? "");
  const highest = prices.reduce((one, other) => (compareDecimal(other, one) > 0 ? other : one), prices[0] ?? "");
  const unit = `${history.data.currency} / g`;
  let summary: string;
  if (prices.length === 0) summary = "No prices from the feed in the last 30 days.";
  else if (compareDecimal(lowest, highest) === 0) summary = `${name}: ${lowest} ${unit}, unchanged over 30 days`;
  else summary = `${name}: ${lowest} to ${highest} ${unit} over 30 days`;

  return (
    <figure className="flex flex-col gap-1.5">
      {prices.length > 1 && (
        // The sentence below says it all, so the line is hidden from screen readers.
        <div aria-hidden>
          <Sparkline values={prices.map(Number)} label="" />
        </div>
      )}
      <figcaption className="text-caption text-ink-2">{summary}</figcaption>
    </figure>
  );
}
