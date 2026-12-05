"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { errorMessage } from "@/lib/api/error-message";
import type { DefectListItem } from "@/lib/api/schema-types";
import { useCreateDefect } from "@/lib/workflows/queries";

/** erp-api's defect name: 1 to 200 characters. */
const NAME_LIMIT = 200;
/** The Create row's value in the list's selection; no defect's id looks like it. */
const CREATE = "create-defect";

export interface AddDefectProps {
  /** The ids of the defects the step already has: they aren't offered again. */
  taken: ReadonlySet<string>;
  /** Every defect, turned-off ones too (a turned-off one is never offered, and its name is never created again). */
  defects: DefectListItem[];
  /** Called with the defect to add: one from the list, or one just made (or found, when the name was taken), with its usual outcome. */
  onPick: (defect: DefectListItem, created: boolean) => void;
}

/**
 * Add defect: a combobox of the active defects the step doesn't have yet (typing filters), and Create for a name that
 * isn't on the list at all, in any case. A created defect is on the list for every workflow at once, whether or not
 * this draft is saved. When erp-api says the name already exists, that defect is added instead, and a notice says so.
 */
export function AddDefect({ taken, defects, onPick }: AddDefectProps) {
  const create = useCreateDefect();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [highlight, setHighlight] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const query = text.trim();
  const lower = query.toLowerCase();
  const matches = defects.filter((defect) => defect.active && !taken.has(defect.id) && defect.name.toLowerCase().includes(lower));
  // A name typed in another case still is the defect on the list, wherever it is: Create isn't offered for it.
  const exact = defects.find((defect) => defect.name.toLowerCase() === lower);
  const offerCreate = query !== "" && !exact;
  const options = [...matches.map((defect) => defect.id), ...(offerCreate ? [CREATE] : [])];
  const current = options.includes(highlight) ? highlight : (options[0] ?? "");

  function edit(next: string) {
    setText(next);
    setFailure(null);
  }

  function close() {
    setOpen(false);
    setText("");
    setHighlight("");
    setFailure(null);
  }

  /** `created` is true only for a defect this Add made just now (not one found by its name, nor one picked from the list). */
  function pick(defect: DefectListItem, created = false) {
    onPick(defect, created);
    close();
  }

  async function createDefect() {
    setFailure(null);
    try {
      const { defect, existed } = await create.mutateAsync({ name: query });
      if (!defect.active) {
        setFailure(`${defect.name} is turned off. Turn it on in the Defects list to add it.`);
        return;
      }
      if (taken.has(defect.id)) {
        setFailure(`${defect.name} is already on this step.`);
        return;
      }
      setNotice(existed ? `There’s already a defect called ${defect.name}, so it was added instead.` : null);
      // A made defect carries its defaults. A taken name's answer carries none: the list has them, and a defect the list
      // doesn't know yet (made elsewhere meanwhile) starts as erp-api's own default, a rework at the same step.
      const known = defects.find((one) => one.id === defect.id);
      const item: DefectListItem = known ?? {
        description: null,
        outcome: "rework",
        rework_to_step_type: null,
        ...defect,
        used_by: { workflows: [], step_types: [] },
      };
      pick(item, !existed);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  }

  let hint: string | null = null;
  if (exact && taken.has(exact.id)) hint = `${exact.name} is already on this step.`;
  else if (exact && !exact.active) hint = `${exact.name} is turned off. Turn it on in the Defects list to add it.`;
  else if (offerCreate) hint = matches.length === 0 ? "No defect on the list matches. It’s added to the list for every workflow." : "A new defect is added to the list for every workflow.";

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
          if (next) setNotice(null);
          if (next) setOpen(true);
          else close();
        }}
      >
        <PopoverTrigger asChild>
          <Button type="button" variant="secondary" className="h-9 w-fit px-3 pointer-coarse:h-11" data-focus="add-defect">
            <Plus aria-hidden />
            Add defect
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Add a defect" align="start" className="w-96 max-w-[calc(100vw-1rem)] gap-2 p-3">
          <Command label="Defect" shouldFilter={false} value={current} onValueChange={setHighlight} className="overflow-visible rounded-none! bg-transparent p-0">
            {/* The wrapper's fixed 32px height gives way to a 44px one on touch screens. */}
            <div className="pointer-coarse:**:data-[slot=input-group]:h-11!">
              <CommandInput value={text} onValueChange={edit} maxLength={NAME_LIMIT} placeholder="Find or name a defect" className="text-base md:text-sm" />
            </div>
            <CommandList className="mt-1 max-h-48">
              {matches.map((defect) => (
                <CommandItem key={defect.id} value={defect.id} onSelect={() => pick(defect, false)} className="min-h-9 pointer-coarse:min-h-11">
                  <span className="min-w-0 flex-1 truncate" title={defect.name}>
                    {defect.name}
                  </span>
                </CommandItem>
              ))}
              {offerCreate && (
                <CommandItem value={CREATE} disabled={create.isPending} onSelect={() => void createDefect()} className="min-h-9 pointer-coarse:min-h-11">
                  <Plus aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{`Create “${query}”`}</span>
                </CommandItem>
              )}
            </CommandList>
            {hint !== null && <p className="px-2 pt-1.5 text-caption text-ink-2">{hint}</p>}
            {failure !== null && (
              <p role="alert" className="px-2 pt-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
                {failure}
              </p>
            )}
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
