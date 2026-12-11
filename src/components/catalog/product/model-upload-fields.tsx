"use client";

import { cn } from "cn";
import type { Ref } from "react";

import { Field } from "@/components/auth/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { DECLARED_UNITS, type DeclaredUnit } from "@/lib/upload/upload";

/**
 * The two fields that start a model's upload: the file, and the unit it was drawn in. The Model section and Try it both take a model
 * this way, each with its own label for the file. Choosing a file hands it to `onFile` and clears the input, so the same file can be
 * chosen again.
 */
export function ModelUploadFields({
  id,
  fileLabel,
  unit,
  onUnit,
  onFile,
  fileRef,
  className,
}: {
  id: string;
  fileLabel: string;
  unit: DeclaredUnit;
  onUnit: (unit: DeclaredUnit) => void;
  onFile: (file: File) => void;
  /** The file input, for a caller that moves focus to it. */
  fileRef?: Ref<HTMLInputElement>;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,8rem)]", className)}>
      <Field id={`${id}-file`} label={fileLabel}>
        {(aria) => (
          <Input
            {...aria}
            ref={fileRef}
            type="file"
            className="h-auto py-2 pointer-coarse:min-h-11"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onFile(file);
            }}
          />
        )}
      </Field>
      <Field id={`${id}-unit`} label="Drawn in">
        {(aria) => (
          <NativeSelect {...aria} className="pointer-coarse:h-11" value={unit} onChange={(event) => onUnit(event.target.value as DeclaredUnit)}>
            {DECLARED_UNITS.map((one) => (
              <option key={one} value={one}>
                {one}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
    </div>
  );
}
