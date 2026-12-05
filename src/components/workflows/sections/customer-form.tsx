"use client";

import { ExternalLink, FileText, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isApiProblem } from "@/lib/api/problem";
import type { UploadTarget } from "@/lib/upload/upload";
import { useUpload } from "@/lib/upload/use-upload";
import { useSopLink } from "@/lib/workflows/queries";
import { checkCustomer, decimalOrNull, type FormError, type SectionValue, type StepRules } from "@/lib/workflows/rules";

import { FieldError } from "./form-parts";
import { Section, type SectionFrame } from "./section";

type Sop = StepRules["sop"];

/** Stands in for the upload target while there is none: Upload is off then, so it is never started. */
const NO_TARGET: UploadTarget = { area: "sop", workflowId: "" };

/** A SOP uploaded in this draft that no version has kept yet: its link only works once it is saved. */
export function isUnsaved(sop: NonNullable<Sop>): boolean {
  return "unsaved" in sop && sop.unsaved === true;
}

interface Fields {
  shown: boolean;
  name: string;
  email: boolean;
  minutes: string;
  sop: Sop;
}

function fieldsOf(value: SectionValue<"customer">, stepName: string): Fields {
  const { customer } = value;
  return {
    shown: customer.visible,
    name: customer.visible ? customer.name : stepName,
    email: customer.visible ? customer.email : false,
    minutes: value.expected_minutes ?? "",
    sop: value.sop,
  };
}

export interface CustomerFormProps {
  /** What customers see, the minutes a piece takes and the how-to, as the draft has them. */
  value: SectionValue<"customer">;
  /** The step's name: what customers are shown as, to start with. */
  stepName: string;
  /** The how-to: where an upload goes, what an upload not kept yet says, and a kept how-to's name as the link that opens it. */
  sop: {
    /** Where a chosen file is uploaded; null turns Upload off, until there is somewhere to keep it. */
    target: UploadTarget | null;
    /** Said under a how-to uploaded in this form that nothing keeps yet, such as "Saved with the next version". */
    unsavedText: string;
    /** A kept how-to's name, as whatever opens it (or the plain name, where it can't be opened yet). */
    link: (name: string) => ReactNode;
  };
  onDone: (value: SectionValue<"customer">) => void;
  onCancel: () => void;
  frame: SectionFrame;
}

/**
 * The Customer and timing section: its frame, and while open whether customers see the step (and as what, and whether
 * they get an email), the minutes a piece takes, and the how-to document. A document is uploaded when it is chosen;
 * the step only points at it once the workflow is saved. Done is off while an upload runs or has failed.
 */
export function CustomerForm({ value, stepName, sop: place, onDone, onCancel, frame }: CustomerFormProps) {
  const uid = useId();
  const [fields, setFields] = useState<Fields>(() => fieldsOf(value, stepName));
  const set = (next: Partial<Fields>) => setFields((now) => ({ ...now, ...next }));
  // The hook always runs; with no target nothing can start an upload, so the stand-in is never used.
  const upload = useUpload(place.target ?? NO_TARGET);
  const picker = useRef<HTMLInputElement>(null);

  // Each time the form opens it starts from what the draft has now.
  const [wasEditing, setWasEditing] = useState(frame.editing);
  if (frame.editing !== wasEditing) {
    setWasEditing(frame.editing);
    if (frame.editing) setFields(fieldsOf(value, stepName));
  }

  // Whatever way the form closes, an upload left over from it doesn't reach the next time it opens.
  const { reset } = upload;
  useEffect(() => {
    if (!frame.editing) reset();
  }, [frame.editing, reset]);

  const uploaded: Sop =
    upload.phase === "done" && upload.fileId !== undefined && upload.versionId !== undefined && upload.file !== null
      ? { file_id: upload.fileId, file_version_id: upload.versionId, name: upload.file.name, unsaved: true }
      : null;
  const sop = uploaded ?? fields.sop;
  const running = upload.phase === "uploading" || upload.phase === "completing" || upload.phase === "measuring";
  const failed = upload.phase === "failed" || upload.phase === "expired";

  const minutes = decimalOrNull(fields.minutes);
  const built: SectionValue<"customer"> = {
    customer: fields.shown ? { visible: true, name: fields.name.trim(), email: fields.email } : { visible: false },
    expected_minutes: minutes.ok ? minutes.value : fields.minutes,
    sop,
  };
  const errors: FormError[] = checkCustomer(built);
  const errorAt = (at: string) => errors.find((error) => error.at === at);
  const nameError = errorAt("customer.name");
  const minutesError = errorAt("expected_minutes");

  const nameId = `${uid}-name`;
  const minutesId = `${uid}-minutes`;
  const modeName = `${uid}-mode`;

  function choose(file: File | undefined) {
    if (file) upload.upload(file);
  }

  function remove() {
    upload.reset();
    set({ sop: null });
  }

  const form = (
    <div className="grid gap-x-5 gap-y-4 md:grid-cols-[120px_1fr]">
      <span id={`${uid}-see`} className="pt-2 text-sm font-medium text-ink max-md:pt-0">
        Customers see
      </span>
      <div role="radiogroup" aria-labelledby={`${uid}-see`} className="flex flex-col gap-1">
        <label className="flex min-h-9 items-center gap-2 text-sm text-ink pointer-coarse:min-h-11">
          <input type="radio" name={modeName} className="size-4 accent-ink" checked={!fields.shown} onChange={() => set({ shown: false })} />
          nothing
        </label>
        <div className="flex min-h-9 flex-wrap items-center gap-2 text-sm text-ink pointer-coarse:min-h-11">
          <label className="flex items-center gap-2">
            <input type="radio" name={modeName} className="size-4 accent-ink" checked={fields.shown} onChange={() => set({ shown: true })} />
            this step as
          </label>
          <Input
            id={nameId}
            aria-label="Shown to customers as"
            className="h-9 w-64 max-w-full pointer-coarse:h-11"
            disabled={!fields.shown}
            value={fields.name}
            aria-invalid={nameError && fields.shown ? true : undefined}
            aria-describedby={nameError && fields.shown ? `${nameId}-error` : undefined}
            onChange={(event) => set({ name: event.target.value })}
          />
        </div>
        {fields.shown && nameError && <FieldError id={`${nameId}-error`} text={nameError.text} />}
        {fields.shown && (
          <span className="flex min-h-9 items-center gap-2 pl-6 pointer-coarse:min-h-11">
            <Checkbox id={`${uid}-email`} checked={fields.email} onCheckedChange={(next) => set({ email: next === true })} />
            <Label htmlFor={`${uid}-email`} className="text-sm leading-snug">
              email them when it’s done
            </Label>
          </span>
        )}
      </div>

      <Label htmlFor={minutesId} className="pt-2 text-sm max-md:pt-0">
        Takes about
      </Label>
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-sm text-ink">
          <Input
            id={minutesId}
            inputMode="decimal"
            className="h-9 w-24 pointer-coarse:h-11"
            value={fields.minutes}
            aria-invalid={minutesError ? true : undefined}
            aria-describedby={minutesError ? `${minutesId}-error` : undefined}
            onChange={(event) => set({ minutes: event.target.value })}
          />
          <span aria-hidden>minutes a piece</span>
        </span>
        {minutesError && <FieldError id={`${minutesId}-error`} text={minutesError.text} />}
      </div>

      <span id={`${uid}-sop`} className="pt-2 text-sm font-medium text-ink max-md:pt-0">
        How-to (SOP)
      </span>
      <div role="group" aria-labelledby={`${uid}-sop`} className="flex flex-col gap-2">
        <input
          ref={picker}
          type="file"
          hidden
          aria-label="How-to file"
          onChange={(event) => {
            choose(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        {running && (
          <div className="flex flex-col gap-2 rounded-xl border border-line bg-card px-3 py-2.5">
            <div className="flex items-center gap-2 text-sm">
              <Upload aria-hidden className="size-4 shrink-0 text-ink-2" />
              <span className="min-w-0 flex-1 font-medium text-ink [overflow-wrap:anywhere]">{upload.file?.name}</span>
              <Button type="button" variant="ghost" className="h-9 px-3 pointer-coarse:h-11" onClick={upload.reset}>
                Stop
              </Button>
            </div>
            <div
              role="progressbar"
              aria-label={`Uploading ${upload.file?.name ?? "the file"}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(upload.progress * 100)}
              className="h-1.5 overflow-hidden rounded-full bg-panel-soft"
            >
              <div className="h-full bg-violet" style={{ width: `${Math.round(upload.progress * 100)}%` }} />
            </div>
          </div>
        )}
        {failed && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-late/35 bg-card px-3 py-2.5 text-sm">
            <TriangleAlert aria-hidden className="size-4 shrink-0 text-late-ink" />
            <span role="alert" className="min-w-0 flex-1 text-late-ink [overflow-wrap:anywhere]">
              {upload.phase === "expired" ? "The upload link ran out." : (upload.message ?? `${upload.file?.name ?? "The file"} couldn’t be uploaded.`)}
            </span>
            <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={upload.retry}>
              Try again
            </Button>
            <Button type="button" variant="ghost" className="h-9 px-3 pointer-coarse:h-11" onClick={upload.reset}>
              Dismiss
            </Button>
          </div>
        )}
        {!running && !failed && sop && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-card px-3 py-2.5">
            <FileText aria-hidden className="size-4 shrink-0 text-ink-2" />
            <span className="flex min-w-0 flex-1 flex-col text-sm">
              {isUnsaved(sop) ? <span className="font-medium text-ink [overflow-wrap:anywhere]">{sop.name}</span> : place.link(sop.name)}
              {isUnsaved(sop) && <span className="text-ink-2">{place.unsavedText}</span>}
            </span>
            {place.target !== null && (
              <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => picker.current?.click()}>
                Replace
              </Button>
            )}
            <Button type="button" variant="ghost" className="h-9 px-3 text-late-ink pointer-coarse:h-11" aria-label={`Remove ${sop.name}`} onClick={remove}>
              Remove
            </Button>
          </div>
        )}
        {!running && !failed && !sop && (
          <div className="flex flex-col items-start gap-1.5">
            <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" disabled={place.target === null} onClick={() => picker.current?.click()}>
              <Upload aria-hidden />
              Upload a how-to
            </Button>
            {place.target === null && <p className="text-sm text-ink-2">Create the step first, then add its how-to</p>}
          </div>
        )}
        {(running || failed) && (
          <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
            {running ? "Waiting for the upload" : "Try the upload again, or dismiss it"}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <Section
      section="customer"
      {...frame}
      onCancel={onCancel}
      onDone={() => onDone(built)}
      doneDisabled={errors.length > 0 || running || failed}
      form={form}
    />
  );
}

/** A saved how-to's name as a button that opens it: erp-api signs a short-lived link, asked for when it is pressed. */
export function SopLink({ workflowId, stepKey, name }: { workflowId: string; stepKey: string; name: string }) {
  const link = useSopLink(workflowId);
  const errorId = useId();
  const failure = link.error;
  const text = failure === null ? null : isApiProblem(failure) && failure.status === 409 ? "The file isn’t ready yet. Try again in a moment." : "Couldn’t open the how-to. Try again.";
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <button
        type="button"
        disabled={link.isPending}
        aria-describedby={text ? errorId : undefined}
        onClick={() => {
          // The tab opens now, inside the click, so no browser takes it for a pop-up; the signed link is set once erp-api answers.
          const tab = window.open("", "_blank");
          if (tab) tab.opener = null;
          link.mutate(
            { stepKey },
            {
              onSuccess: ({ url }) => {
                if (tab) tab.location.href = url;
                else window.open(url, "_blank", "noopener,noreferrer");
              },
              onError: () => tab?.close(),
            },
          );
        }}
        className="inline-flex min-h-9 w-fit max-w-full items-center gap-1.5 rounded-md text-left text-sm font-medium text-ink underline decoration-lilac-2 decoration-2 underline-offset-4 outline-none hover:decoration-violet focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
      >
        <span className="[overflow-wrap:anywhere]">{name}</span>
        <ExternalLink aria-hidden className="size-3.5 shrink-0 text-ink-2" />
      </button>
      {text && (
        <span id={errorId} role="alert" className="text-sm text-late-ink">
          {text}
        </span>
      )}
    </span>
  );
}
