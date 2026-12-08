"use client";

import { TriangleAlert } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Material } from "@/lib/api/schema-types";
import { decimalProblem } from "@/lib/catalog/decimal";
import { useSetOverride } from "@/lib/catalog/queries";
import { useOnline } from "@/lib/query/use-online";

/** erp-api's reason: 1 to 500 characters, or none. */
const REASON_LIMIT = 500;

/** A refused price or reason under its field; anything else above the buttons. */
interface Refusal {
  price: string | null;
  reason: string | null;
  other: string | null;
}

function refusalOf(error: unknown): Refusal {
  const refusal: Refusal = { price: null, reason: null, other: null };
  if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
    const rest: string[] = [];
    for (const item of error.errors) {
      if (item.path === "price") refusal.price = item.message;
      else if (item.path === "reason") refusal.reason = item.message;
      else rest.push(item.message);
    }
    if (rest.length > 0) refusal.other = rest.join(" ");
  } else {
    refusal.other = errorMessage(error);
  }
  return refusal;
}

/**
 * Sets a material's price by hand: the price, in the material's own unit, and a reason that others can read later. It
 * replaces the price from the metal or the fixed one until it is removed. A badly typed price is refused in words under
 * the field, before anything is sent, and what was typed stays.
 */
export function OverrideDialog({ open, material, unitText, onClose }: { open: boolean; material: Material; unitText: string; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false}>
        {/* Its own component, so what was typed is gone the next time the dialog opens. */}
        <OverrideForm material={material} unitText={unitText} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function OverrideForm({ material, unitText, onClose }: { material: Material; unitText: string; onClose: () => void }) {
  const uid = useId();
  const online = useOnline();
  const set = useSetOverride();
  const sending = useRef(false);
  const [price, setPrice] = useState(material.override?.price ?? "");
  const [reason, setReason] = useState(material.override?.reason ?? "");
  const [refusal, setRefusal] = useState<Refusal>({ price: null, reason: null, other: null });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || !online) return;
    const typed = price.trim();
    const problem = decimalProblem("price", typed);
    if (problem) {
      setRefusal({ price: problem, reason: null, other: null });
      return;
    }
    sending.current = true;
    setRefusal({ price: null, reason: null, other: null });
    try {
      const why = reason.trim();
      await set.mutateAsync({ id: material.id, body: why === "" ? { price: typed } : { price: typed, reason: why } });
      onClose();
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      sending.current = false;
    }
  }

  const priceId = `${uid}-price`;
  const reasonId = `${uid}-reason`;
  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">{`Set a price for ${material.name} by hand`}</DialogTitle>
        <DialogDescription>It replaces the price from the metal or the fixed one until you remove it.</DialogDescription>
      </DialogHeader>

      {refusal.other && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {refusal.other}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={priceId}>Price</Label>
        <Input
          id={priceId}
          value={price}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={refusal.price ? true : undefined}
          aria-describedby={`${priceId}-hint${refusal.price ? ` ${priceId}-error` : ""}`}
          onChange={(event) => {
            setPrice(event.target.value);
            if (refusal.price) setRefusal((now) => ({ ...now, price: null }));
          }}
        />
        <span id={`${priceId}-hint`} className="text-caption text-ink-2">{`${material.currency} / ${unitText}`}</span>
        {refusal.price && (
          <p id={`${priceId}-error`} role="alert" className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {refusal.price}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={reasonId}>Reason (optional)</Label>
        <Textarea
          id={reasonId}
          value={reason}
          rows={2}
          maxLength={REASON_LIMIT}
          aria-invalid={refusal.reason ? true : undefined}
          aria-describedby={refusal.reason ? `${reasonId}-error` : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        {refusal.reason && (
          <p id={`${reasonId}-error`} role="alert" className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {refusal.reason}
          </p>
        )}
      </div>

      <DialogFooter className="flex-col sm:flex-row">
        {!online && (
          <span role="status" className="text-caption text-ink-2 sm:mr-auto">
            {OFFLINE}
          </span>
        )}
        <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" className="min-h-11" disabled={!online || set.isPending} aria-busy={set.isPending || undefined}>
          {set.isPending ? "Setting…" : "Set price"}
        </Button>
      </DialogFooter>
    </form>
  );
}
