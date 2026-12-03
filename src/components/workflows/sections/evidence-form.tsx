"use client";

import { useId, useState } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkEvidence, type FormError, type SectionValue } from "@/lib/workflows/rules";

import { FieldError } from "./form-parts";
import { Section, type SectionFrame } from "./section";

const WHOLE = /^\d{1,9}$/;
const NOT_WHOLE = "Enter a whole number";

/** Typed text as a whole number, or null when it isn't one (empty, a decimal, words, a sign). */
function whole(text: string): number | null {
  const trimmed = text.trim();
  return WHOLE.test(trimmed) ? Number(trimmed) : null;
}

interface Fields {
  passPhotos: string;
  passComment: boolean;
  failPhotos: string;
  failComment: boolean;
  sampled: boolean;
  inspect: string;
  ofEvery: string;
}

function fieldsOf(value: SectionValue<"evidence">): Fields {
  return {
    passPhotos: String(value.pass.min_photos),
    passComment: value.pass.comment_required,
    failPhotos: String(value.fail.min_photos),
    failComment: value.fail.comment_required,
    sampled: value.sampling !== null,
    inspect: String(value.sampling?.inspect ?? 1),
    ofEvery: String(value.sampling?.of_every ?? 10),
  };
}

export interface EvidenceFormProps {
  /** What a pass and a fail must bring, and how many pieces are checked, as the draft has them. */
  value: SectionValue<"evidence">;
  onDone: (value: SectionValue<"evidence">) => void;
  onCancel: () => void;
  frame: SectionFrame;
}

/**
 * The Photos, comments and sampling section: its frame, and while open the photos and comment a pass and a fail ask
 * for, and whether every piece is checked or only the first ones of each batch. Done is off while anything is wrong,
 * with the message under the field.
 */
export function EvidenceForm({ value, onDone, onCancel, frame }: EvidenceFormProps) {
  const uid = useId();
  const [fields, setFields] = useState<Fields>(() => fieldsOf(value));
  const set = (next: Partial<Fields>) => setFields((now) => ({ ...now, ...next }));

  // Each time the form opens it starts from what the draft has now.
  const [wasEditing, setWasEditing] = useState(frame.editing);
  if (frame.editing !== wasEditing) {
    setWasEditing(frame.editing);
    if (frame.editing) setFields(fieldsOf(value));
  }

  const pass = whole(fields.passPhotos);
  const fail = whole(fields.failPhotos);
  const inspect = whole(fields.inspect);
  const ofEvery = whole(fields.ofEvery);
  const typed: FormError[] = [];
  if (pass === null) typed.push({ at: "pass.min_photos", text: NOT_WHOLE });
  if (fail === null) typed.push({ at: "fail.min_photos", text: NOT_WHOLE });
  if (fields.sampled && inspect === null) typed.push({ at: "sampling.inspect", text: NOT_WHOLE });
  if (fields.sampled && ofEvery === null) typed.push({ at: "sampling.of_every", text: NOT_WHOLE });

  const built: SectionValue<"evidence"> = {
    pass: { min_photos: pass ?? 0, comment_required: fields.passComment },
    fail: { min_photos: fail ?? 0, comment_required: fields.failComment },
    sampling: fields.sampled ? { inspect: inspect ?? 0, of_every: ofEvery ?? 0 } : null,
  };
  const errors = typed.length > 0 ? typed : checkEvidence(built);
  const errorAt = (at: string) => errors.find((error) => error.at === at);

  const sampleError = errorAt("sampling.inspect") ?? errorAt("sampling.of_every");
  const sampleErrorId = `${uid}-sample-error`;
  const checkId = `${uid}-check`;

  const form = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <PhotosRow
          title="To pass"
          photos={fields.passPhotos}
          comment={fields.passComment}
          error={errorAt("pass.min_photos")?.text}
          onPhotos={(passPhotos) => set({ passPhotos })}
          onComment={(passComment) => set({ passComment })}
        />
        <PhotosRow
          title="To fail"
          photos={fields.failPhotos}
          comment={fields.failComment}
          error={errorAt("fail.min_photos")?.text}
          onPhotos={(failPhotos) => set({ failPhotos })}
          onComment={(failComment) => set({ failComment })}
        />
      </div>

      <div role="radiogroup" aria-labelledby={checkId} className="flex flex-col gap-1 border-t border-line pt-4">
        <span id={checkId} className="text-sm font-medium text-ink">
          Check
        </span>
        <label className="flex min-h-9 items-center gap-2 text-sm text-ink pointer-coarse:min-h-11">
          <input type="radio" name={`${uid}-mode`} className="size-4 accent-ink" checked={!fields.sampled} onChange={() => set({ sampled: false })} />
          every piece
        </label>
        <div className="flex min-h-9 flex-wrap items-center gap-2 text-sm text-ink pointer-coarse:min-h-11">
          <input
            type="radio"
            name={`${uid}-mode`}
            className="size-4 accent-ink"
            aria-label={`${fields.inspect} of every ${fields.ofEvery} pieces`}
            checked={fields.sampled}
            onChange={() => set({ sampled: true })}
          />
          <Input
            aria-label="Pieces to check first"
            inputMode="numeric"
            className="h-9 w-16 text-center pointer-coarse:h-11"
            disabled={!fields.sampled}
            value={fields.inspect}
            aria-invalid={errorAt("sampling.inspect") ? true : undefined}
            aria-describedby={sampleError ? sampleErrorId : undefined}
            onChange={(event) => set({ inspect: event.target.value })}
          />
          <span aria-hidden>of every</span>
          <Input
            aria-label="Pieces in a batch"
            inputMode="numeric"
            className="h-9 w-24 text-center pointer-coarse:h-11"
            disabled={!fields.sampled}
            value={fields.ofEvery}
            aria-invalid={errorAt("sampling.of_every") ? true : undefined}
            aria-describedby={sampleError ? sampleErrorId : undefined}
            onChange={(event) => set({ ofEvery: event.target.value })}
          />
          <span aria-hidden>pieces</span>
        </div>
        {sampleError && <FieldError id={sampleErrorId} text={sampleError.text} />}
        <p className="text-sm text-ink-2">The first pieces of each batch to arrive are checked; once they pass, the rest pass without the checks.</p>
      </div>
    </div>
  );

  return <Section section="evidence" {...frame} onCancel={onCancel} onDone={() => onDone(built)} doneDisabled={errors.length > 0} form={form} />;
}

/** What a pass or a fail must bring: a number of photos and whether a comment is needed. */
function PhotosRow({
  title,
  photos,
  comment,
  error,
  onPhotos,
  onComment,
}: {
  title: string;
  photos: string;
  comment: boolean;
  error: string | undefined;
  onPhotos: (text: string) => void;
  onComment: (next: boolean) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      <span id={`${id}-title`} className="w-20 shrink-0 text-sm font-medium text-ink">
        {title}
      </span>
      <span className="flex items-center gap-2 text-sm text-ink">
        <Input
          aria-label="Photos"
          inputMode="numeric"
          className="h-9 w-16 text-center pointer-coarse:h-11"
          value={photos}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => onPhotos(event.target.value)}
        />
        <span aria-hidden>photos</span>
      </span>
      <span className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
        <Checkbox id={`${id}-comment`} checked={comment} onCheckedChange={(next) => onComment(next === true)} />
        <Label htmlFor={`${id}-comment`} className="text-sm leading-snug">
          a comment
        </Label>
      </span>
      {error && (
        <div className="basis-full">
          <FieldError id={errorId} text={error} />
        </div>
      )}
    </div>
  );
}
