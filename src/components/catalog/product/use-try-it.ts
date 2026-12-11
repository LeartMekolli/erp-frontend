"use client";

import { useState } from "react";

import type { CheckBody, CheckResult, OptionGroup, PreviewBody, PricePreview, Product } from "@/lib/api/schema-types";
import { useCheck, useEveryMaterial, useOptionRules, usePreview } from "@/lib/catalog/queries";
import {
  bodyKey,
  checkBody,
  currentPicks,
  modelWaitOf,
  previewBody,
  reasonText,
  typedOf,
  verdict,
  type ReasonContext,
  type RefusalReason,
  type TryPicks,
} from "@/lib/catalog/try-it";
import { SETTLE_DELAY_MS, useDebouncedValue } from "@/lib/use-debounced-value";
import { DECLARED_UNITS, type DeclaredUnit } from "@/lib/upload/upload";
import { useUpload } from "@/lib/upload/use-upload";

import type { ProductAccess } from "./access";

/** The bodies Try it asks with: null for one that can't be sent yet. */
interface Bodies {
  check: CheckBody | null;
  preview: PreviewBody | null;
}

/**
 * What Try it holds and asks for one product. The picks are React state, nothing of them is saved or put in the address; what is
 * shown and sent is always the picks held against the product as it is now (`currentPicks`), so a value or a size the product
 * stops offering falls back at once. The bodies built from them wait until the picks have stood still for `delayMs`, and an answer
 * is `stale` until it is for the picks on screen: the last one stays, dimmed, and a late answer for older picks is never the
 * current one, because each answer is kept under its own body's key.
 */
export function useTryIt(product: Product, groups: readonly OptionGroup[], access: ProductAccess, delayMs: number = SETTLE_DELAY_MS) {
  const [typed, setTyped] = useState(() => typedOf(product));
  const [unit, setUnit] = useState<DeclaredUnit>(DECLARED_UNITS[0]);
  // A Try it upload isn't a section edit: no leave prompt, nothing to save. The file stays the person's own upload.
  const upload = useUpload({ area: "staff", kind: "design", declaredUnit: unit });
  const fileVersionId = upload.phase === "done" && upload.versionId !== undefined ? upload.versionId : null;
  const picks: TryPicks = { ...currentPicks(typed, product), fileVersionId };

  const now: Bodies = { check: checkBody(picks, product, groups), preview: previewBody(picks, product, groups) };
  const nowText = JSON.stringify(now);
  // A string, not the bodies: objects are new on every render and would restart the timer for ever.
  const settledText = useDebouncedValue(nowText, delayMs);
  const settled = JSON.parse(settledText) as Bodies;
  const debouncing = settledText !== nowText;

  const modelWait = modelWaitOf(product.kind, upload.phase, fileVersionId, access.tryUpload);
  const checkKey = settled.check === null ? "" : bodyKey(product.id, settled.check);
  const previewKey = settled.preview === null ? "" : bodyKey(product.id, settled.preview);
  const previewOn = access.quoteCreate && modelWait === null;
  const checkQuery = useCheck(product.id, settled.check, checkKey);
  const previewQuery = usePreview(settled.preview, previewKey, previewOn);

  const check: CheckResult | null = checkQuery.data ?? null;
  const preview: PricePreview | null = previewOn ? (previewQuery.data ?? null) : null;
  const previewFailed = previewOn && previewQuery.isError;
  const previewFetching = previewOn && previewQuery.isFetching;

  // The check's reasons, else the preview's; none while a model is awaited, since what the ticket says about the model is enough.
  const refused: readonly RefusalReason[] = modelWait !== null ? [] : check?.accepted === false ? check.reasons : preview?.accepted === false ? preview.reasons : [];
  const rules = useOptionRules();
  // Only a reason that names a material needs the materials. A step that has no price comes with its name.
  const materials = useEveryMaterial(refused.some((reason) => reason.material_id !== undefined));
  const context: ReasonContext = {
    product,
    groups,
    rules: rules.data ?? [],
    materialName: (id) => materials.data?.find((one) => one.id === id)?.name ?? null,
    // A part's position is its place in the product's parts.
    partName: (position) => product.parts[position]?.product.name ?? null,
  };

  return {
    picks,
    setOption: (groupId: string, valueId: string) => setTyped((last) => ({ ...last, options: { ...last.options, [groupId]: valueId } })),
    setSize: (size: string) => setTyped((last) => ({ ...last, size, sizeMode: product.sizing.mode })),
    setQuantity: (quantity: string) => setTyped((last) => ({ ...last, quantity })),
    check,
    preview,
    verdict: verdict(check, preview, modelWait),
    modelWait,
    /** The answer on screen isn't for the picks on screen: they changed, or the answer for them hasn't come. */
    stale: debouncing || checkQuery.isPlaceholderData || (previewOn && previewQuery.isPlaceholderData),
    /** Something is on its way: show the busy state to assistive technology. */
    busy: debouncing || checkQuery.isFetching || previewFetching,
    /** The check has answered and the price hasn't, so nothing of it is on screen yet. */
    pricing: previewOn && previewQuery.data === undefined && previewFetching && !previewQuery.isError,
    failed: checkQuery.isError || previewFailed,
    retry: () => {
      if (checkQuery.isError) void checkQuery.refetch();
      if (previewFailed) void previewQuery.refetch();
    },
    upload,
    unit,
    setUnit,
    reasons: refused.map((reason) => reasonText(reason, context)),
  };
}
