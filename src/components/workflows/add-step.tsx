"use client";

import { cn } from "cn";
import { Plus } from "lucide-react";
import { useId, useState } from "react";

import { LoadFailure } from "@/components/data/load-failure";
import { Button } from "@/components/ui/button";
import { Command, CommandItem, CommandList, CommandInput } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { errorMessage } from "@/lib/api/error-message";
import type { StepTypeRef } from "@/lib/api/schema-types";
import { copyStep, type CopiedStep } from "@/lib/workflows/defaults";
import type { DoneBy } from "@/lib/workflows/draft";
import { useCreateStepType, useStepTypeDetail, useStepTypes } from "@/lib/workflows/queries";
import { EMPTY_RULES } from "@/lib/workflows/rules";

/** erp-api's step type name: 1 to 200 characters. */
const NAME_LIMIT = 200;
/** The Create row's value in the list's selection; no step type's id looks like it. */
const CREATE = "create-step";

/** A step type as a workflow step carries it. erp-api's 409 `name_taken` has no description, so that one reads as none. */
function refOf(type: { id: string; key: string; name: string; priced: boolean; description?: string | null }): StepTypeRef {
  return { id: type.id, key: type.key, name: type.name, description: type.description ?? null, priced: type.priced };
}

/** What the form hands over: the step type, the key the new step takes, and what its usual settings gave it (a created step type gives none). */
export interface AddedStep {
  stepType: StepTypeRef;
  key: string;
  copied: CopiedStep;
}

export interface AddStepProps {
  /** Called with the step to add, once it is known: a created step type is made first, an existing one's settings are read first. */
  onAdd: (added: AddedStep) => void;
  /** The draft's steps, in order: the new step goes after them, and a rework goes back to the closest step of its type among them. */
  before: { key: string; stepTypeId: string }[];
  /** The key a new step of this step type's key takes (the page knows which keys are taken). */
  keyFor: (stepTypeKey: string) => string;
  /** Called when the form is done or cancelled. */
  onClose: () => void;
  /** Called with the step type's name when a step of that name already existed and was added instead. */
  onExisting?: (name: string) => void;
}

/**
 * Add step at the end of the outline: a trigger that opens the form, and the notice that a created step
 * turned out to exist already (the form is closed by then, so the notice sits beside the trigger).
 */
export function AddStepButton({ onAdd, before, keyFor, disabled = false }: Pick<AddStepProps, "onAdd" | "before" | "keyFor"> & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-2">
      {notice !== null && (
        <p role="status" className="rounded-xl bg-lilac px-3.5 py-2.5 text-sm text-ink [overflow-wrap:anywhere]">
          {notice}
        </p>
      )}
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setNotice(null);
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="secondary" className="w-fit" disabled={disabled}>
            <Plus aria-hidden />
            Add step
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Add a step" align="start" className="w-96 max-w-[calc(100vw-1rem)] gap-3 p-3">
          <AddStep onAdd={onAdd} before={before} keyFor={keyFor} onClose={() => setOpen(false)} onExisting={(name) => setNotice(`There’s already a step called ${name}, so it was added instead.`)} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * The form inside the popover: a combobox of the step types (typing filters; a name that isn't there offers
 * Create), Who does it, then Cancel and Add step. Who does it starts on the picked step's own setting. Add stays off
 * until a step and who does it are both known. An existing step's usual settings are read when Add step is pressed
 * (Adding… until they arrive) and copied into the new step; a created one starts empty.
 */
export function AddStep({ onAdd, before, keyFor, onClose, onExisting }: AddStepProps) {
  const types = useStepTypes(true);
  const create = useCreateStepType();
  const detail = useStepTypeDetail();
  const [text, setText] = useState("");
  // A step type's id, or CREATE; null while the person has only typed (a name that is on the list then counts as picked).
  const [picked, setPicked] = useState<string | null>(null);
  // What the person chose; null until they do, and again after another step is picked, so it follows that step's setting.
  const [chosenDoneBy, setChosenDoneBy] = useState<DoneBy | null>(null);
  const [highlight, setHighlight] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const headingId = useId();

  const query = text.trim();
  const lower = query.toLowerCase();
  const all = types.data ?? [];
  const matches = all.filter((type) => type.name.toLowerCase().includes(lower));
  // A name typed in another case still is the step on the list: Create isn't offered for it.
  const exact = all.find((type) => type.name.toLowerCase() === lower);
  const offerCreate = query !== "" && !exact;

  const options = [...matches.map((type) => type.id), ...(offerCreate ? [CREATE] : [])];
  const current = options.includes(highlight) ? highlight : (options[0] ?? "");

  const chosenId = picked === CREATE ? (offerCreate ? CREATE : null) : (picked ?? exact?.id ?? null);
  const chosenType = chosenId === null || chosenId === CREATE ? null : (all.find((type) => type.id === chosenId) ?? null);
  const doneBy = chosenDoneBy ?? chosenType?.done_by ?? null;
  const busy = create.isPending || detail.isPending;
  const ready = (chosenType !== null || chosenId === CREATE) && doneBy !== null && !busy;

  function edit(next: string) {
    setText(next);
    setPicked(null);
    setFailure(null);
  }

  function pick(id: string) {
    setPicked(id);
    // A step from the list brings its own setting; Create has none, so what was chosen stays.
    if (id !== CREATE) setChosenDoneBy(null);
  }

  /** Reads a step type's usual settings and hands over a step built from them. */
  async function addExisting(id: string, by: DoneBy) {
    const settings = await detail.mutateAsync({ id });
    const key = keyFor(settings.key);
    onAdd({ stepType: refOf(settings), key, copied: copyStep(settings, { key, doneBy: by, before }) });
  }

  async function submit() {
    if (doneBy === null) return;
    setFailure(null);
    try {
      if (chosenType !== null) {
        await addExisting(chosenType.id, doneBy);
        onClose();
        return;
      }
      if (chosenId !== CREATE) return;
      const result = await create.mutateAsync({ name: query });
      if (result.existed) {
        // The name was taken: that is an existing step, so its usual settings come with it.
        await addExisting(result.stepType.id, doneBy);
        onExisting?.(result.stepType.name);
      } else {
        const key = keyFor(result.stepType.key);
        onAdd({ stepType: refOf(result.stepType), key, copied: { rules: structuredClone(EMPTY_RULES), doneBy, notes: [] } });
      }
      onClose();
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void submit();
      }}
    >
      <h2 id={headingId} className="text-[15px] font-semibold">
        Add a step
      </h2>

      <div className="flex flex-col gap-1.5">
        <span aria-hidden className="text-sm font-medium text-ink">
          Step
        </span>
        {types.isPending ? (
          <p role="status" className="py-3 text-sm text-ink-2">
            Loading steps…
          </p>
        ) : types.isError ? (
          <LoadFailure error={types.error} fallback="The steps couldn't be loaded." onRetry={() => void types.refetch()} />
        ) : (
          <Command label="Step" shouldFilter={false} value={current} onValueChange={setHighlight} className="overflow-visible rounded-none! bg-transparent p-0">
            {/* The wrapper's fixed 32px height gives way to a 44px one on touch screens. */}
            <div className="pointer-coarse:**:data-[slot=input-group]:h-11!">
              <CommandInput value={text} onValueChange={edit} maxLength={NAME_LIMIT} placeholder="Find or name a step" className="text-base md:text-sm" />
            </div>
            <CommandList className="mt-1 max-h-48">
              {matches.map((type) => (
                <CommandItem key={type.id} value={type.id} data-checked={chosenId === type.id ? "true" : "false"} onSelect={() => pick(type.id)} className="min-h-9 pointer-coarse:min-h-11">
                  <span className="min-w-0 flex-1 truncate" title={type.name}>
                    {type.name}
                  </span>
                </CommandItem>
              ))}
              {offerCreate && (
                <CommandItem value={CREATE} data-checked={chosenId === CREATE ? "true" : "false"} onSelect={() => pick(CREATE)} className="min-h-9 pointer-coarse:min-h-11">
                  <Plus aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{`Create “${query}”`}</span>
                </CommandItem>
              )}
            </CommandList>
            {offerCreate && (
              <p className="px-2 pt-1.5 text-caption text-ink-2">
                {matches.length === 0 ? "No step on the list matches. A new step isn’t priced yet, so it always runs." : "A new step isn’t priced yet, so it always runs."}
              </p>
            )}
          </Command>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span id={`${headingId}-who`} className="text-sm font-medium text-ink">
          Who does it
        </span>
        <div role="group" aria-labelledby={`${headingId}-who`} className="inline-flex w-fit rounded-lg bg-panel-soft p-0.5">
          {(
            [
              { value: "partner", label: "A partner" },
              { value: "workspace", label: "In-house" },
            ] as const
          ).map((option) => {
            const pressed = option.value === doneBy;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={pressed}
                onClick={() => setChosenDoneBy(option.value)}
                className={cn(
                  "min-h-9 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
                  pressed ? "bg-ink text-white" : "text-ink-2 hover:text-ink",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {failure !== null && (
        <p role="alert" className="text-sm text-late-ink [overflow-wrap:anywhere]">
          {failure}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          {busy ? "Adding…" : "Add step"}
        </Button>
      </div>
    </form>
  );
}
