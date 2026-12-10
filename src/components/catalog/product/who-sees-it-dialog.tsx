"use client";

import { cn } from "cn";
import { useEffect, useId, useRef, useState } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { LoadFailure } from "@/components/data/load-failure";
import { COPY } from "@/components/new-order/copy";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { useCustomerSearch } from "@/components/shell/command/use-customer-search";
import { MAX_SEARCH_LENGTH } from "@/components/shell/command/use-search";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Product } from "@/lib/api/schema-types";
import { nameTakenOf } from "@/lib/catalog/conflicts";
import { useUpdateProduct } from "@/lib/catalog/queries";
import { takenText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { Choice } from "../choice";

/** erp-api's refusal of the change, in words. A 409 with no `code` is a model that is the customer's own. */
function refusalText(error: unknown, product: Product): string {
  if (isApiProblem(error) && error.status === 409 && typeof error.code !== "string") {
    return `${product.name} carries a customer's own model; pin another model before changing who sees it.`;
  }
  const taken = nameTakenOf(error, "product");
  if (taken) return `${takenText(taken)} Rename one of them first.`;
  return errorMessage(error);
}

interface Picked {
  id: string;
  name: string;
}

/**
 * Who sees a product: every customer, or one customer only. The customer is found by name, as on the new order page. Nothing is
 * sent before Save, which sends `customer_id` (null for everyone). Needs `catalog.write` and `customer.read`.
 */
export function WhoSeesItDialog({ product, onClose, onCloseAutoFocus }: { product: Product; onClose: () => void; onCloseAutoFocus?: (event: Event) => void }) {
  const id = useId();
  const online = useOnline();
  const sending = useRef(false);
  const update = useUpdateProduct();
  const [only, setOnly] = useState(product.customer !== null);
  const [picked, setPicked] = useState<Picked | null>(product.customer ? { id: product.customer.id, name: product.customer.name } : null);
  // Change pressed: the search shows again where the customer's name was.
  const [changing, setChanging] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { search, trimmed, customers, failed: searchFailed, searching, noMatch } = useCustomerSearch(text);
  const changeButton = useRef<HTMLButtonElement>(null);
  const focusChange = useRef(false);
  const busy = update.isPending;

  // The customer's name replaces the search once picked: focus follows to its Change button, which exists only after that render.
  useEffect(() => {
    if (!focusChange.current || changeButton.current === null) return;
    focusChange.current = false;
    changeButton.current.focus();
  });

  const showName = only && picked !== null && !changing;
  const changed = only ? picked !== null && picked.id !== product.customer_id : product.customer_id !== null;

  async function save() {
    if (sending.current || !online || !changed) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ id: product.id, body: { customer_id: only && picked !== null ? picked.id : null } });
      onClose();
    } catch (error) {
      setProblem(refusalText(error, product));
    } finally {
      sending.current = false;
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent aria-describedby={undefined} className={cn(DIALOG_SHEET, "sm:max-w-md")} onCloseAutoFocus={(event) => onCloseAutoFocus?.(event)}>
        <DialogTitle className="text-[17px] font-semibold">Who sees it</DialogTitle>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
            <legend className="sr-only">Who sees {product.name}</legend>
            <Choice
              name={`${id}-who`}
              checked={!only}
              label="Shared"
              line="Every customer can see it."
              onChange={() => {
                setOnly(false);
                setProblem(null);
              }}
            />
            <Choice
              name={`${id}-who`}
              checked={only}
              label="Only for one customer"
              line="Only that customer can see and order it."
              onChange={() => {
                setOnly(true);
                setProblem(null);
              }}
            />
            {only &&
              (showName ? (
                <div className="flex min-h-11 items-center gap-3">
                  <p className="min-w-0 flex-1 font-semibold text-ink [overflow-wrap:anywhere]">{picked.name}</p>
                  <Button
                    ref={changeButton}
                    type="button"
                    variant="secondary"
                    className="h-9 px-3 pointer-coarse:h-11"
                    aria-label={`Change customer, now ${picked.name}`}
                    onClick={() => {
                      setChanging(true);
                      setText("");
                    }}
                  >
                    Change
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <Field id={`${id}-customer`} label="Customer">
                    {(aria) => (
                      <Input
                        {...aria}
                        value={text}
                        maxLength={MAX_SEARCH_LENGTH}
                        autoComplete="off"
                        placeholder="Search by name"
                        onChange={(event) => {
                          setText(event.target.value);
                          setProblem(null);
                        }}
                      />
                    )}
                  </Field>
                  {/* The words are the new order page's. */}
                  {searching && <p className="text-sm text-ink-2">{COPY.customer.searching}</p>}
                  {noMatch && <p className="text-sm text-ink-2">{COPY.customer.noMatch(trimmed)}</p>}
                  {searchFailed && <LoadFailure error={search.error} fallback={COPY.customer.searchFailed} onRetry={() => void search.refetch()} />}
                  {trimmed !== "" && !searching && !searchFailed && customers.length > 0 && (
                    <ul aria-label="Customers found" className="flex flex-col gap-1 rounded-lg border border-line bg-card p-1">
                      {customers.map((customer) => (
                        <li key={customer.id}>
                          <button
                            type="button"
                            className="flex min-h-11 w-full items-center rounded-md px-3 text-left text-base text-ink outline-none hover:bg-ground focus-visible:outline-2 focus-visible:outline-violet md:min-h-9 md:text-sm pointer-coarse:min-h-11"
                            onClick={() => {
                              setPicked({ id: customer.id, name: customer.name });
                              setChanging(false);
                              setText("");
                              setProblem(null);
                              focusChange.current = true;
                            }}
                          >
                            {customer.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
          </fieldset>
          {problem && (
            <p role="alert" className="rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
              {problem}
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
            <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className="pointer-coarse:h-11" disabled={!online || busy || !changed} aria-busy={busy || undefined}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
