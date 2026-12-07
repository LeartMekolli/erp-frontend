"use client";

import { useId, type RefObject } from "react";
import { useFormContext, useFormState } from "react-hook-form";

import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import type { Address } from "@/lib/api/schema-types";
import { ADDRESS_FIELDS, EMPTY_ADDRESS, type AddressField, type NewOrderValues } from "@/lib/new-order/form";
import { cn } from "@/lib/utils";

import { AddressForm } from "./address-form";
import { COPY } from "./copy";
import type { Checkout } from "./use-checkout";

/** The saved address on two lines: "Luna Jewels" and "12 rue des Orfèvres, 69002 Lyon, FR". */
function addressLines(address: Address): [string, string] {
  const rest = [address.line1, address.line2, `${address.postal_code} ${address.city}`, address.region, address.country]
    .filter((part) => part !== undefined && part.trim() !== "")
    .join(", ");
  return [address.name, rest];
}

/** Whether the order goes to the customer's saved address, untouched. */
export function usingSavedAddress(checkout: Checkout): boolean {
  return checkout.draft === null && (checkout.addresses.data?.shipping_address ?? null) !== null;
}

/**
 * "Change address", for the Delivery panel's title bar: opens the form for this order on the saved
 * address. Outside the panel's fieldset, so it's locked while placing by itself.
 */
export function ChangeAddressButton({
  checkout,
  disabled,
  buttonRef,
  onChanged,
}: {
  checkout: Checkout;
  disabled: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** Called once the form is put on the saved address, so focus can follow into it. */
  onChanged: () => void;
}) {
  const saved = checkout.addresses.data?.shipping_address ?? null;
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant="outline"
      disabled={disabled}
      className="min-h-11 rounded-full"
      onClick={() => {
        if (saved === null) return;
        onChanged();
        checkout.setAddress({ ...EMPTY_ADDRESS, ...saved });
      }}
    >
      {COPY.delivery.change}
    </Button>
  );
}

/**
 * Where the order goes: the customer's saved address, or a form for this order only. With none saved,
 * the form is open and must be filled in; with one, the form offers the way back to it. An open form
 * takes both columns of the panel's grid.
 */
export function AddressChoice({
  checkout,
  formRef,
  onUseSaved,
}: {
  checkout: Checkout;
  formRef: RefObject<HTMLDivElement | null>;
  /** Called once the saved address is back, so focus can return to Change address. */
  onUseSaved: () => void;
}) {
  const { control } = useFormContext<NewOrderValues>();
  const { errors } = useFormState({ control, name: "address" });
  const labelId = useId();
  const { addresses, draft, setAddress } = checkout;
  const saved = addresses.data?.shipping_address ?? null;
  const usingSaved = usingSavedAddress(checkout);

  const addressErrors = errors.address as Partial<Record<AddressField, { message?: string }>> | undefined;
  const typedErrors: Partial<Record<AddressField, string>> = {};
  for (const field of ADDRESS_FIELDS) {
    const message = addressErrors?.[field]?.message;
    if (message) typedErrors[field] = message;
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", draft !== null && "sm:col-span-2")}>
      <span id={labelId} className="text-caption font-medium text-ink">
        {usingSaved ? COPY.delivery.shipToSaved : COPY.delivery.shipTo}
      </span>
      <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-col gap-3">
        {addresses.isPending && <p className="text-sm text-ink-2">{COPY.delivery.addressLoading}</p>}
        {addresses.isError && <LoadFailure error={addresses.error} fallback={COPY.delivery.addressFailed} onRetry={() => void addresses.refetch()} />}
        {usingSaved && saved !== null && (
          <address className="flex flex-col text-sm break-words text-ink not-italic">
            <span className="font-medium">{addressLines(saved)[0]}</span>
            <span className="text-ink-2">{addressLines(saved)[1]}</span>
          </address>
        )}
        {draft !== null && (
          <div ref={formRef} className="flex flex-col gap-3">
            <AddressForm value={draft} onChange={setAddress} errors={typedErrors} />
            {saved && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11 self-start rounded-full"
                onClick={() => {
                  onUseSaved();
                  setAddress(null);
                }}
              >
                {COPY.delivery.useSaved}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
