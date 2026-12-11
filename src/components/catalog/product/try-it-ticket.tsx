"use client";

import { cn } from "cn";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { Field } from "@/components/auth/field";
import { UploadStatus } from "@/components/data/upload-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { CheckResult, OptionGroup, PricePreview, Product, SummaryLabel } from "@/lib/api/schema-types";
import { compareDecimal, decimalProblem } from "@/lib/catalog/decimal";
import { useOptionGroups, useUnitsList } from "@/lib/catalog/queries";
import { measureLines, priceText, sizeLabel } from "@/lib/catalog/words";
import { formatMoney } from "@/lib/format/money";
import { quantityError } from "@/lib/new-order/form";
import { useOnline } from "@/lib/query/use-online";

import type { ProductAccess } from "./access";
import { ModelUploadFields } from "./model-upload-fields";
import { useTryIt } from "./use-try-it";

type Accepted = Extract<PricePreview, { accepted: true }>;

const TITLE = "Try it";

const LINE_LABEL = {
  material: "Material",
  making: "Making",
  finishing: "Finishing",
  quantity_discount: "Quantity discount",
  your_discount: "Customer discount",
  plan_discount: "Plan discount",
  delivery_speed: "Delivery speed",
} satisfies Record<SummaryLabel, string>;

/** The kinds of adjustment a breakdown lists, as words. */
const ADJUSTMENT_LABEL: Record<NonNullable<Accepted["breakdown"]>["adjustments"][number]["kind"], string> = {
  quantity_discount: "Quantity discount",
  customer_group: "Customer group discount",
  plan: "Plan discount",
  delivery_speed: "Delivery speed",
};

const DOT = { works: "bg-ink", refused: "bg-late", waiting: "bg-violet" } as const;

const isZero = (amount: string) => !/[1-9]/.test(amount);

/**
 * Try it: pick options, a size and a quantity of a product and see at once whether that works and what it would cost at the
 * workspace's base price. It sends no quote and saves nothing. The options come first; until they have, the ticket says so.
 * `delayMs` is how long the picks stand still before it asks again; tests that aren't about the wait make it short.
 */
export function TryItTicket({ product, access, delayMs }: { product: Product; access: ProductAccess; delayMs?: number }) {
  const groups = useOptionGroups(true);
  return (
    <div className="flex min-w-0 flex-col gap-4 rounded-[20px] bg-card p-4 md:p-5">
      <h2 className="text-[15px] font-semibold">{TITLE}</h2>
      <p className="text-caption text-ink-2">Base price: no customer discount or faster delivery. Trying doesn&apos;t save a quote.</p>
      {groups.data === undefined ? (
        groups.isError ? (
          <Failure onRetry={() => void groups.refetch()} />
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Loading the options…
          </p>
        )
      ) : (
        <Picker product={product} groups={groups.data} access={access} delayMs={delayMs} />
      )}
    </div>
  );
}

/** A short line for a request that didn't get through, with a way to ask again. erp-api's own words and the options' keys are never shown. */
function Failure({ onRetry }: { onRetry: () => void }) {
  const online = useOnline();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-ink">{online ? "This couldn’t be tried just now." : "You’re offline, so this can’t be tried."}</p>
      <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function Picker({ product, groups, access, delayMs }: { product: Product; groups: readonly OptionGroup[]; access: ProductAccess; delayMs?: number }) {
  const id = useId();
  const tryIt = useTryIt(product, groups, access, delayMs);
  const { picks } = tryIt;
  const sizing = product.sizing;
  const sizeError = sizing.mode === "range" && picks.size !== "" ? decimalProblem("scale", picks.size) : null;
  const quantityProblem = quantityError(picks.quantity);

  return (
    <>
      <div className="flex min-w-0 flex-col gap-3">
        {product.options.map((offered) => {
          const group = groups.find((one) => one.id === offered.group_id);
          if (!group) return null;
          const values = group.values.filter((value) => offered.value_ids.includes(value.id));
          return (
            <Field key={group.id} id={`${id}-${group.id}`} label={group.name}>
              {(aria) => (
                <NativeSelect {...aria} className="pointer-coarse:h-11" value={picks.options[group.id] ?? ""} onChange={(event) => tryIt.setOption(group.id, event.target.value)}>
                  {/* A group with a default has no "none": leaving it out picks the default. */}
                  {offered.default_value_id === null && <option value="">{offered.required ? "Choose…" : "None"}</option>}
                  {values.map((value) => (
                    <option key={value.id} value={value.id}>
                      {value.active ? value.name : `${value.name} (retired)`}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          );
        })}
        {sizing.mode === "named" && (
          <Field id={`${id}-size`} label="Size">
            {(aria) => (
              <NativeSelect {...aria} className="pointer-coarse:h-11" value={picks.size} onChange={(event) => tryIt.setSize(event.target.value)}>
                {sizing.sizes.map((size) => (
                  <option key={size.key} value={size.key}>
                    {sizeLabel(size)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        )}
        {sizing.mode === "range" && (
          <Field id={`${id}-size`} label="Scale" hint={`From ${sizing.min}× to ${sizing.max}×. Empty for the design as it is.`} error={sizeError ?? undefined}>
            {(aria) => <Input {...aria} className="pointer-coarse:h-11" inputMode="decimal" autoComplete="off" value={picks.size} onChange={(event) => tryIt.setSize(event.target.value.trim())} />}
          </Field>
        )}
        <Field id={`${id}-quantity`} label="Quantity" error={quantityProblem ?? undefined}>
          {(aria) => <Input {...aria} className="pointer-coarse:h-11" inputMode="numeric" autoComplete="off" value={picks.quantity} onChange={(event) => tryIt.setQuantity(event.target.value.trim())} />}
        </Field>
        {product.kind === "custom" && access.tryUpload && <ModelPick id={id} tryIt={tryIt} />}
      </div>

      <Answer product={product} access={access} tryIt={tryIt} />
    </>
  );
}

/**
 * The customer's model, uploaded here to try the product with. It isn't saved anywhere on the product. Without `file.write` there
 * is nothing to show: the headline says so. Remove puts focus back on the file input it brings back.
 */
function ModelPick({ id, tryIt }: { id: string; tryIt: ReturnType<typeof useTryIt> }) {
  const { upload, unit, setUnit } = tryIt;
  const fileInput = useRef<HTMLInputElement>(null);
  const removed = useRef(false);
  const idle = upload.phase === "idle";
  useEffect(() => {
    if (idle && removed.current) {
      removed.current = false;
      fileInput.current?.focus();
    }
  }, [idle]);

  if (idle) {
    return <ModelUploadFields id={id} fileLabel="Upload a model" unit={unit} onUnit={setUnit} onFile={upload.upload} fileRef={fileInput} className="xl:grid-cols-1" />;
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{upload.file?.name}</p>
      <UploadStatus upload={upload} />
      <Button
        type="button"
        variant="ghost"
        className="h-9 px-3 pointer-coarse:h-11"
        onClick={() => {
          removed.current = true;
          upload.reset();
        }}
      >
        Remove
      </Button>
    </div>
  );
}

/** One line of the answer: a label and an amount, the amount kept together. */
function Row({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <li className={cn("flex items-baseline justify-between gap-3 text-sm tabular-nums", strong && "font-semibold")}>
      <span className="min-w-0 text-ink [overflow-wrap:anywhere]">{label}</span>
      <span className="shrink-0 text-ink">{children}</span>
    </li>
  );
}

/**
 * What size the check answered for, and what it measured: "Medium · Volume 1,240 mm³ · Size 22 × 18 × 4 mm". The size is read from the
 * answer's own scale, so it always describes the answer on screen, not the picks that came after it.
 */
function measuresLine(product: Product, check: Extract<CheckResult, { accepted: true }>): string | null {
  const sizing = product.sizing;
  const size =
    sizing.mode === "named"
      ? (sizing.sizes.find((one) => compareDecimal(one.scale, check.scale) === 0) ?? null)
      : null;
  const parts = [size ? sizeLabel(size) : sizing.mode === "range" ? `${check.scale}×` : null, ...measureLines(check.measures)].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * The one line a screen reader is told when the answer changes, so it isn't read the whole answer again each time: the verdict and,
 * when there is one, the total or how many reasons. It differs from the words on screen, which are read by moving through the page.
 */
function summaryOf(tryIt: ReturnType<typeof useTryIt>, total: string | null): string {
  const { verdict, failed, busy, pricing, reasons } = tryIt;
  if (verdict === null) return failed ? "Couldn't try this." : busy ? "Checking…" : "";
  const said = verdict.text.replace(/\.$/, "");
  if (verdict.tone === "works") return total !== null ? `${said}. Total ${total}.` : pricing ? `${said}. Pricing…` : `${said}.`;
  if ((verdict.text === "This can't be made" || verdict.text === "This can't be priced yet") && reasons.length > 0) return `${said}. ${reasons.length} ${reasons.length === 1 ? "reason" : "reasons"}.`;
  return `${said}.`;
}

function Answer({ product, access, tryIt }: { product: Product; access: ProductAccess; tryIt: ReturnType<typeof useTryIt> }) {
  const units = useUnitsList(false);
  const { check, preview, verdict, stale, busy, failed, reasons, pricing } = tryIt;
  const accepted = check?.accepted === true ? check : null;
  const unitByKey = units.data ? new Map(units.data.map((unit) => [unit.key, unit] as const)) : null;
  const materialPrice = accepted && unitByKey?.has(accepted.material.price.per_unit) ? priceText(accepted.material.price, unitByKey) : null;
  // A price is shown only beside a verdict that says it works: a refusal never keeps the last price on screen.
  const priced = verdict?.tone === "works" && preview?.accepted === true ? preview : null;
  const summary = summaryOf(tryIt, priced ? formatMoney(priced.price.total, priced.price.currency) : null);

  return (
    <div
      role="group"
      aria-label="What Try it found"
      aria-busy={busy || undefined}
      className={cn("flex min-w-0 flex-col gap-3 border-t border-line pt-4 transition-opacity motion-reduce:transition-none", stale && "opacity-60")}
    >
      {/* Said to screen readers when it changes, and nothing else is: the rest of the answer is read by moving through it. */}
      <p role="status" className="sr-only">
        {summary}
      </p>
      {verdict ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <span aria-hidden="true" data-dot={verdict.tone} className={cn("size-2.5 shrink-0 rounded-full", DOT[verdict.tone])} />
          {verdict.text}
        </p>
      ) : (
        !failed && busy && (
          <p aria-hidden="true" className="text-sm text-ink-2">
            Checking…
          </p>
        )
      )}

      {accepted && (
        <div className="flex min-w-0 flex-col gap-1 text-sm text-ink-2">
          {measuresLine(product, accepted) && <p className="[overflow-wrap:anywhere]">{measuresLine(product, accepted)}</p>}
          <p className="[overflow-wrap:anywhere]">
            {materialPrice === null ? accepted.material.name : `${accepted.material.name}: ${materialPrice}`}
          </p>
        </div>
      )}

      {reasons.length > 0 && (
        <>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink [overflow-wrap:anywhere]">
            {reasons.map((reason, index) => (
              <li key={index}>{reason}</li>
            ))}
          </ul>
          <p className="text-sm font-medium text-ink">No price</p>
        </>
      )}

      {accepted && !access.quoteCreate && <p className="text-sm text-ink-2">Prices need permission to quote.</p>}
      {priced ? <Price product={product} preview={priced} withBreakdown={access.pricingRead} /> : verdict?.tone === "works" && pricing && <p className="text-sm text-ink-2">Pricing…</p>}

      {failed && <Failure onRetry={tryIt.retry} />}
    </div>
  );
}

/**
 * The price: step by step with `pricing.read`, the summary's lines without it, then the unit price and the total. An assembly's parts
 * are each shown per set ("Nameplate × 2", the set's own count from the product) at the part's own unit price, "each": erp-api's
 * `unit_price` of a part is the price of one piece of the part, and its `quantity` and `total` are for the whole line, which isn't
 * what the rows around them are.
 */
function Price({ product, preview, withBreakdown }: { product: Product; preview: Accepted; withBreakdown: boolean }) {
  const { price, breakdown } = preview;
  const money = (amount: string) => formatMoney(amount, price.currency);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul aria-label="Price" className="flex flex-col gap-1.5">
        {withBreakdown && breakdown ? (
          <>
            {breakdown.parts.map((part) => {
              const perSet = product.parts[part.position]?.quantity;
              return (
                <Row key={part.position} label={perSet !== undefined && perSet > 1 ? `${part.product.name} × ${perSet}` : part.product.name}>
                  {money(part.unit_price)} each
                </Row>
              );
            })}
            {/* Rounded to cents for display: the unit price and the total below are erp-api's own figures, so the rows may not add up to the cent. */}
            {breakdown.steps.map((step) => (
              <Row key={step.key} label={step.name}>
                {money(step.cost)}
              </Row>
            ))}
            {!isZero(breakdown.overhead) && <Row label="Overhead">{money(breakdown.overhead)}</Row>}
            {!isZero(breakdown.min_size_surcharge) && <Row label="Small size surcharge">{money(breakdown.min_size_surcharge)}</Row>}
            {!isZero(breakdown.margin.amount) && <Row label={`Margin ${breakdown.margin.percent}%`}>{money(breakdown.margin.amount)}</Row>}
            {breakdown.adjustments
              .filter((adjustment) => !isZero(adjustment.amount))
              .map((adjustment) => (
                <Row key={adjustment.kind} label={ADJUSTMENT_LABEL[adjustment.kind]}>
                  {money(adjustment.amount)}
                </Row>
              ))}
          </>
        ) : (
          price.lines.map((line) => (
            <Row key={line.label} label={LINE_LABEL[line.label]}>
              {money(line.amount)}
            </Row>
          ))
        )}
      </ul>
      <ul aria-label="Totals" className="flex flex-col gap-1.5 border-t border-line pt-2">
        <Row label="Unit price">{money(price.unit_price)}</Row>
        <Row label="Total" strong>
          {money(price.total)}
        </Row>
      </ul>
    </div>
  );
}
