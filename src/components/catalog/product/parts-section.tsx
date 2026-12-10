"use client";

import { Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Field } from "@/components/auth/field";
import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Product, ProductPart } from "@/lib/api/schema-types";
import { retiredOf } from "@/lib/catalog/conflicts";
import { partProblems, partRowsOf, partsBody, type FormProblems, type PartRow } from "@/lib/catalog/product-form";
import { useEveryReadyMade, useSetParts } from "@/lib/catalog/queries";
import { sizeLabel } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { Section, useSectionDraft, useSectionEdit } from "./section";

const TITLE = "Parts";
const MAX_PARTS = 20;

/** How a part is sized, in words: "as it is", a named size's label, or "at 1.5×". */
function sizeWords(size: ProductPart["size"]): string {
  if (size === null) return "as it is";
  return "named" in size ? sizeLabel({ key: size.named }) : `at ${size.scale}×`;
}

/** What the last Save said: whether it was pressed (so the form's own checks show), erp-api's problems by field, and a sentence for the rest. */
interface Feedback {
  attempted: boolean;
  server: FormProblems;
  general: string | null;
}

const NONE: Feedback = { attempted: false, server: {}, general: null };

/**
 * erp-api's refusal of a save, by field: `parts.0.quantity` is that row's quantity. A 409 `product_retired` names its field in
 * `path` (`parts.0.product_id`): the sentence is "{name} is retired." under that row. Anything else is a sentence.
 */
function feedbackOf(error: unknown, rows: readonly PartRow[], nameOf: (id: string) => string): Feedback {
  const server: FormProblems = {};
  const rest: string[] = [];
  if (isApiProblem(error) && error.errors?.length) {
    for (const item of error.errors) {
      if (item.path === "parts" || item.path.startsWith("parts.")) server[item.path] = item.message;
      else rest.push(item.message);
    }
    return { attempted: true, server, general: rest.length > 0 ? rest.join(" ") : null };
  }
  const retired = retiredOf(error);
  const at = retired === null ? null : /^parts\.(\d+)\.product_id$/.exec(retired.path);
  const row = at === null ? undefined : rows[Number(at[1])];
  if (retired !== null && row !== undefined) {
    server[retired.path] = `${nameOf(row.productId)} is retired.`;
    return { attempted: true, server, general: null };
  }
  return { attempted: true, server, general: errorMessage(error) };
}

/**
 * Parts: what an assembly is made of, one line for each part. At rest it reads "2 × Nameplate, as it is"; Edit changes the
 * parts as rows with one save. Only a product made of parts has it.
 */
export function PartsSection({ product, canWrite }: { product: Product; canWrite: boolean }) {
  const edit = useSectionEdit("parts", TITLE);
  const draft = useSectionDraft(partRowsOf(product), edit.editing);
  const every = useEveryReadyMade(edit.editing);
  const update = useSetParts();
  const online = useOnline();
  const sending = useRef(false);
  const [feedback, setFeedback] = useState(NONE);
  if (!edit.editing && feedback !== NONE) setFeedback(NONE);

  const now = draft.value;
  const products = every.data ?? [];
  const blank: FormProblems = {};
  now.forEach((row, index) => {
    if (row.productId === "") blank[`parts.${index}.product_id`] = "Pick a product.";
  });
  const problems: FormProblems = { ...(feedback.attempted ? { ...partProblems(now, products), ...blank } : {}), ...feedback.server };
  const nameOf = (id: string) => products.find((one) => one.id === id)?.name ?? product.parts.find((part) => part.product.id === id)?.product.name ?? "This product";

  function change(next: (current: PartRow[]) => PartRow[]) {
    draft.update(next);
    setFeedback((last) => ({ ...last, server: {}, general: null }));
  }

  async function save() {
    if (sending.current || !online || every.data === undefined) return;
    const failed = { ...partProblems(now, products), ...blank };
    setFeedback({ attempted: true, server: {}, general: null });
    if (Object.keys(failed).length > 0) return;
    sending.current = true;
    try {
      await update.mutateAsync({ id: product.id, body: partsBody(now, products) });
      edit.close();
    } catch (error) {
      setFeedback(feedbackOf(error, now, nameOf));
    } finally {
      sending.current = false;
    }
  }

  return (
    <Section
      title={TITLE}
      edit={edit}
      canEdit={canWrite}
      dirty={draft.changed}
      canSave={draft.changed && every.data !== undefined}
      saving={update.isPending}
      error={feedback.general}
      onSave={save}
      form={
        every.data === undefined ? (
          every.isError ? (
            <LoadFailure error={every.error} fallback="The products couldn’t be loaded." onRetry={() => void every.refetch()} />
          ) : (
            <div role="status" aria-label="Loading the products" className="h-16 animate-pulse rounded-xl bg-ink/5 motion-reduce:animate-none" />
          )
        ) : (
          <PartsForm product={product} products={every.data} rows={now} problems={problems} onChange={change} />
        )
      }
    >
      {product.parts.length === 0 ? (
        <p className="text-sm text-ink-2">No parts yet.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm text-ink">
          {product.parts.map((part) => (
            <li key={part.product.id} className="[overflow-wrap:anywhere]">
              {`${part.quantity} × ${part.product.name}, ${sizeWords(part.size)}`}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function PartsForm({
  product,
  products,
  rows,
  problems,
  onChange,
}: {
  product: Product;
  products: Product[];
  rows: PartRow[];
  problems: FormProblems;
  onChange: (next: (current: PartRow[]) => PartRow[]) => void;
}) {
  const id = useId();
  const setRow = (index: number, patch: (row: PartRow) => PartRow) => onChange((current) => current.map((row, at) => (at === index ? patch(row) : row)));

  return (
    <>
      <ul className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const at = `parts.${index}`;
          const chosen = products.find((one) => one.id === row.productId);
          const sizing = chosen?.sizing;
          // A part this assembly already has that is retired now isn't in the list: it stays pickable, named from the assembly.
          const kept = row.productId !== "" && chosen === undefined ? product.parts.find((part) => part.product.id === row.productId)?.product : undefined;
          const taken = new Set(rows.filter((_, other) => other !== index).map((other) => other.productId));
          const rowId = `${id}-${index}`;
          return (
            // A new row has no product yet, so the position is the row's key (rows are added and removed by position).
            <li key={index} className="rounded-xl border border-line p-3">
              <fieldset className="flex min-w-0 flex-col gap-3">
                <legend className="px-1 text-sm font-semibold">{`Part ${index + 1}`}</legend>
                {/* As many columns as the section's own width fits (not the screen's), so Quantity is never squeezed. */}
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
                  <Field id={`${rowId}-product`} label="Part" error={problems[`${at}.product_id`]}>
                    {(aria) => (
                      <NativeSelect
                        {...aria}
                        className="pointer-coarse:h-11"
                        value={row.productId}
                        onChange={(event) => setRow(index, (current) => ({ ...current, productId: event.target.value, size: null }))}
                      >
                        <option value="">Pick a product</option>
                        {kept && <option value={kept.id}>{`${kept.name} (retired)`}</option>}
                        {products
                          .filter((one) => !taken.has(one.id))
                          .map((one) => (
                            <option key={one.id} value={one.id}>
                              {one.name}
                            </option>
                          ))}
                      </NativeSelect>
                    )}
                  </Field>
                  <Field id={`${rowId}-quantity`} label="Quantity" error={problems[`${at}.quantity`]}>
                    {(aria) => (
                      <Input
                        {...aria}
                        value={row.quantity}
                        inputMode="numeric"
                        autoComplete="off"
                        onChange={(event) => setRow(index, (current) => ({ ...current, quantity: event.target.value }))}
                      />
                    )}
                  </Field>
                  {sizing?.mode === "named" && (
                    <Field id={`${rowId}-size`} label="Size" error={problems[`${at}.size`]}>
                      {(aria) => (
                        <NativeSelect
                          {...aria}
                          className="pointer-coarse:h-11"
                          value={row.size ?? ""}
                          onChange={(event) => setRow(index, (current) => ({ ...current, size: event.target.value === "" ? null : event.target.value }))}
                        >
                          <option value="">As it is</option>
                          {sizing.sizes.map((size) => (
                            <option key={size.key} value={size.key}>
                              {sizeLabel(size)}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </Field>
                  )}
                  {sizing?.mode === "range" && (
                    <Field
                      id={`${rowId}-scale`}
                      label="Scale"
                      hint={`Leave empty for as it is. From ${sizing.min}× to ${sizing.max}×.`}
                      error={problems[`${at}.size`]}
                    >
                      {(aria) => (
                        <Input
                          {...aria}
                          value={row.size ?? ""}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="As it is"
                          onChange={(event) => setRow(index, (current) => ({ ...current, size: event.target.value === "" ? null : event.target.value }))}
                        />
                      )}
                    </Field>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-9 self-start px-2 pointer-coarse:h-11"
                  aria-label={`Remove part ${index + 1}`}
                  onClick={() => onChange((current) => current.filter((_, other) => other !== index))}
                >
                  <X aria-hidden />
                  Remove
                </Button>
              </fieldset>
            </li>
          );
        })}
      </ul>
      {problems.parts && <p className="text-caption text-late">{problems.parts}</p>}
      <Button
        type="button"
        variant="secondary"
        className="h-9 self-start px-3 pointer-coarse:h-11"
        disabled={rows.length >= MAX_PARTS}
        onClick={() => onChange((current) => [...current, { productId: "", quantity: "1", size: null }])}
      >
        <Plus aria-hidden />
        Add part
      </Button>
    </>
  );
}
