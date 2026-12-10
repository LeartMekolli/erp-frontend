"use client";

import { Download } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Field } from "@/components/auth/field";
import { LoadFailure } from "@/components/data/load-failure";
import { UploadStatus } from "@/components/data/upload-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { MeasureType, Product } from "@/lib/api/schema-types";
import { useCategories, useDesignFile, useSetDesignFile } from "@/lib/catalog/queries";
import { measureLines, missingMeasureWords } from "@/lib/catalog/words";
import { openFile } from "@/lib/files/download";
import { DECLARED_UNITS, type DeclaredUnit, type FileMeasure } from "@/lib/upload/upload";
import { useUpload } from "@/lib/upload/use-upload";
import { orList } from "@/lib/workflows/words";

import type { ProductAccess } from "./access";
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
 * Why a model was turned down. erp-api's 409 has no code today, so AMI says it in its own words, and names what it knows from
 * the file it measured: the measures the category needs that the file lacks.
 */
function refusalOf(error: unknown, product: Product, required: readonly MeasureType[] | undefined, measured: readonly { type: string }[]): string {
  if (!isApiProblem(error) || error.status !== 409) return errorMessage(error);
  const missing = required === undefined ? [] : missingMeasureWords(required, measured);
  const why = missing.length > 0 ? ` It has no ${orList(missing)}, which ${product.category.name} needs.` : "";
  return `This model can't be used for ${product.name}.${why}`;
}

/** Upload a new model, wait for the server to measure it, then use it. Cancel drops it from the screen; the file stays the person's own upload. */
function NewModel({ product }: { product: Product }) {
  const id = useId();
  const [unit, setUnit] = useState<DeclaredUnit>("mm");
  const upload = useUpload({ area: "staff", kind: "design", declaredUnit: unit });
  const setDesign = useSetDesignFile();
  const categories = useCategories(true);
  const sending = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const required = categories.data?.find((category) => category.id === product.category_id)?.required_measures;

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
      setRefusal(refusalOf(error, product, required, upload.measures));
    } finally {
      sending.current = false;
    }
  }

  return (
    <div className="mt-3 flex min-w-0 flex-col gap-3 border-t border-line pt-3">
      {upload.phase === "idle" ? (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,8rem)]">
          <Field id={`${id}-file`} label="Upload a new model">
            {(aria) => (
              <Input
                {...aria}
                type="file"
                className="h-auto py-2 pointer-coarse:min-h-11"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) upload.upload(file);
                }}
              />
            )}
          </Field>
          <Field id={`${id}-unit`} label="Drawn in">
            {(aria) => (
              <NativeSelect {...aria} className="pointer-coarse:h-11" value={unit} onChange={(event) => setUnit(event.target.value as DeclaredUnit)}>
                {DECLARED_UNITS.map((one) => (
                  <option key={one} value={one}>
                    {one}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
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
