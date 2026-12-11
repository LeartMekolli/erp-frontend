"use client";

import { Download } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { UploadStatus } from "@/components/data/upload-status";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Product } from "@/lib/api/schema-types";
import { fileMeasuresMissingOf, fileRefusalOf, fileStatusOf } from "@/lib/catalog/conflicts";
import { useDesignFile, useSetDesignFile } from "@/lib/catalog/queries";
import { lacksMeasuresText, measureLines } from "@/lib/catalog/words";
import { openFile } from "@/lib/files/download";
import type { DeclaredUnit, FileMeasure } from "@/lib/upload/upload";
import { useUpload } from "@/lib/upload/use-upload";

import type { ProductAccess } from "./access";
import { ModelUploadFields } from "./model-upload-fields";
import { Section, useSectionEdit } from "./section";

/** The lines of what was measured on a file, worded as the new order page words them; a measure AMI has no words for is left out. */
function MeasureList({ measures }: { measures: readonly FileMeasure[] }) {
  const lines = measureLines(measures);
  if (lines.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5 text-sm text-ink-2 tabular-nums">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * Model: the design file a ready-made product is made from. At rest it names the pinned file, says what was measured on it and
 * offers Download; with `file.write` it also takes a new model, which is uploaded and measured before it can be used.
 */
export function ModelSection({ product, access }: { product: Product; access: ProductAccess }) {
  return (
    <Section title="Model">
      <PinnedModel product={product} canRead={access.fileRead} />
      {access.fileWrite && <NewModel product={product} />}
    </Section>
  );
}

function PinnedModel({ product, canRead }: { product: Product; canRead: boolean }) {
  const pinned = product.design_file;
  const file = useDesignFile(canRead && pinned !== null ? pinned.file_id : null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (pinned === null) return <p className="text-sm text-ink-2">No model yet. Upload one so customers can order this product.</p>;
  if (!canRead) return <p className="text-sm text-ink">A model is pinned.</p>;
  if (file.data === undefined) {
    return file.isError ? (
      <LoadFailure error={file.error} fallback="The model couldn’t be loaded." onRetry={() => void file.refetch()} />
    ) : (
      <div role="status" aria-label="Loading the model" className="h-16 animate-pulse rounded-xl bg-ink/5 motion-reduce:animate-none" />
    );
  }

  const version = file.data.versions.find((one) => one.id === pinned.version_id);
  const name = version?.original_name ?? file.data.name;

  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{name}</p>
      <MeasureList measures={version?.measures ?? []} />
      <Button
        type="button"
        variant="secondary"
        className="h-9 px-3 pointer-coarse:h-11"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailed(false);
          openFile(pinned.file_id, pinned.version_id)
            .catch(() => setFailed(true))
            .finally(() => setBusy(false));
        }}
      >
        <Download aria-hidden />
        Download
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-late-ink">
          The download link couldn&apos;t be made. Try again.
        </p>
      )}
    </div>
  );
}

/**
 * Why a model was turned down, in AMI's own words by erp-api's `code`: the file isn't measured yet (or couldn't be), isn't a design,
 * lacks a measure the category needs (named from the refusal's own `measures`), is another customer's, or the product isn't made from
 * a model of its own. Any other 409 gets the general sentence.
 */
function refusalOf(error: unknown, product: Product): string {
  if (!isApiProblem(error) || error.status !== 409) return errorMessage(error);
  switch (fileRefusalOf(error)) {
    case "file_measure_missing": {
      const lacking = fileMeasuresMissingOf(error);
      return lacking ? `This model can't be used for ${product.name}. ${lacksMeasuresText(lacking.measures, lacking.category.name)}` : `This model can't be used for ${product.name}.`;
    }
    case "file_not_measured":
      return fileStatusOf(error) === "failed" ? "This model couldn't be measured, so it can't be used. Upload it again." : "This model isn't measured yet. Wait until it is, then use it.";
    case "file_not_design":
      return "That file isn't a design file, so it can't be used as a model.";
    case "file_other_customer":
      return `This model belongs to a customer, so it can only be used on that customer's own products, not on ${product.name}.`;
    case "product_not_ready_made":
      return `${product.name} isn't made from a model of its own, so it takes no model.`;
    default:
      return `This model can't be used for ${product.name}.`;
  }
}

/** Upload a new model, wait for the server to measure it, then use it. Cancel drops it from the screen; the file stays the person's own upload. */
function NewModel({ product }: { product: Product }) {
  const id = useId();
  const [unit, setUnit] = useState<DeclaredUnit>("mm");
  const upload = useUpload({ area: "staff", kind: "design", declaredUnit: unit });
  const setDesign = useSetDesignFile();
  const sending = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  // Model isn't an edit of the page's one-at-a-time kind, but a file on its way or measured and not yet used is unsaved:
  // leaving the page (a link, the tab) asks first, as it does for a section's form.
  const { setDirty } = useSectionEdit("model", "Model");
  const unsaved = upload.phase === "uploading" || upload.phase === "completing" || upload.phase === "measuring" || upload.phase === "done";
  useEffect(() => {
    setDirty(unsaved);
  }, [setDirty, unsaved]);
  useEffect(() => () => setDirty(false), [setDirty]);

  async function use() {
    if (sending.current || upload.versionId === undefined) return;
    sending.current = true;
    setRefusal(null);
    try {
      await setDesign.mutateAsync({ id: product.id, fileVersionId: upload.versionId });
      upload.reset();
    } catch (error) {
      setRefusal(refusalOf(error, product));
    } finally {
      sending.current = false;
    }
  }

  return (
    <div className="mt-3 flex min-w-0 flex-col gap-3 border-t border-line pt-3">
      {upload.phase === "idle" ? (
        <ModelUploadFields id={id} fileLabel="Upload a new model" unit={unit} onUnit={setUnit} onFile={upload.upload} />
      ) : (
        <div className="flex min-w-0 flex-col items-start gap-2">
          <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{upload.file?.name}</p>
          <UploadStatus upload={upload} />
          {upload.phase === "done" && <MeasureList measures={upload.measures} />}
          {refusal && (
            <p role="alert" className="text-sm text-late-ink">
              {refusal}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {upload.phase === "done" && (
              <Button type="button" className="pointer-coarse:h-11" disabled={setDesign.isPending} aria-busy={setDesign.isPending || undefined} onClick={() => void use()}>
                {setDesign.isPending ? "Saving…" : "Use this file"}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              className="pointer-coarse:h-11"
              disabled={setDesign.isPending}
              onClick={() => {
                upload.reset();
                setRefusal(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
