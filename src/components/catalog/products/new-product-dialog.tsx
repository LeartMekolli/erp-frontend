"use client";

import { cn } from "cn";
import { Plus } from "lucide-react";
import { useId, useState } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Category, ProductKind } from "@/lib/api/schema-types";
import { nameTakenOf, retiredOf } from "@/lib/catalog/conflicts";
import { useCreateProduct } from "@/lib/catalog/queries";
import { MODEL_TYPE, openTakenLabel, takenText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { Choice } from "../choice";

/** erp-api's product name: 1 to 200 characters. */
const NAME_LIMIT = 200;

/** The model types in the order the dialog offers them. */
const KINDS: readonly ProductKind[] = ["custom", "ready_made", "assembly"];

/** What erp-api refused, by the field it belongs to; `general` is for what no field owns. */
interface Problems {
  name?: string;
  category?: string;
  kind?: string;
  general?: string;
  /** The product that already has the name, so the person can open it. */
  taken?: { id: string; label: string };
}

/** erp-api's refusal of a create, in words under the field it names. */
function problemsOf(error: unknown): Problems {
  const taken = nameTakenOf(error, "product");
  if (taken) return { name: takenText(taken), taken: { id: taken.id, label: openTakenLabel(taken) } };
  const retired = retiredOf(error);
  if (retired?.path === "category_id") return { category: errorMessage(error) };
  if (isApiProblem(error) && error.errors?.length) {
    const problems: Problems = {};
    const rest: string[] = [];
    for (const one of error.errors) {
      if (one.path === "name") problems.name = one.message;
      else if (one.path === "category_id") problems.category = one.message;
      else if (one.path === "kind") problems.kind = one.message;
      else rest.push(one.message);
    }
    if (rest.length > 0) problems.general = rest.join(" ");
    return problems;
  }
  return { general: errorMessage(error) };
}

/** The problems without the ones for the fields just changed: what was refused about a value is stale once it changes. */
function without(problems: Problems, ...fields: (keyof Problems)[]): Problems {
  const next = { ...problems };
  for (const field of fields) delete next[field];
  return next;
}

/**
 * The New product button and its dialog: a name, a category and the model type, each model type with the line that says what
 * it means. Create stays off until all three are set and sends exactly them; the product starts unpublished. `onCreated` gets
 * the new product's id, and the id of the one a taken name belongs to when the person opens it. A bottom sheet on a phone.
 */
export function NewProductDialog({ categories, onCreated }: { categories: Category[]; onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  // The form is inside the content, so each opening starts from an empty one.
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => (next || !busy) && setOpen(next)}>
      <DialogTrigger asChild>
        <Button className="min-h-11 md:min-h-0">
          <Plus aria-hidden />
          New product
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className={cn(DIALOG_SHEET, "sm:max-w-md")}>
        <DialogTitle className="text-[17px] font-semibold">New product</DialogTitle>
        <NewProductForm
          categories={categories.filter((category) => category.active)}
          onBusy={setBusy}
          onCancel={() => setOpen(false)}
          onCreated={(id) => {
            setOpen(false);
            onCreated(id);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function NewProductForm({
  categories,
  onBusy,
  onCancel,
  onCreated,
}: {
  categories: Category[];
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const id = useId();
  const online = useOnline();
  const create = useCreateProduct();
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [kind, setKind] = useState<ProductKind | "">("");
  const [problems, setProblems] = useState<Problems>({});
  const trimmed = name.trim();
  const busy = create.isPending;
  const ready = trimmed !== "" && categoryId !== "" && kind !== "";

  async function send() {
    if (!ready || busy || !online) return;
    setProblems({});
    onBusy(true);
    try {
      const made = await create.mutateAsync({ name: trimmed, category_id: categoryId, kind });
      onCreated(made.id);
    } catch (error) {
      setProblems(problemsOf(error));
    } finally {
      onBusy(false);
    }
  }

  const taken = problems.taken;

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
        <Field id={`${id}-name`} label="Name" error={problems.name}>
          {(aria) => (
            <Input
              {...aria}
              value={name}
              maxLength={NAME_LIMIT}
              autoComplete="off"
              onChange={(event) => {
                setName(event.target.value);
                setProblems((current) => without(current, "name", "taken", "general"));
              }}
            />
          )}
        </Field>
        {taken && (
          <div className="-mt-2">
            <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => onCreated(taken.id)}>
              {taken.label}
            </Button>
          </div>
        )}
        <Field id={`${id}-category`} label="Category" error={problems.category}>
          {(aria) => (
            <NativeSelect
              {...aria}
              value={categoryId}
              onChange={(event) => {
                setCategoryId(event.target.value);
                setProblems((current) => without(current, "category", "general"));
              }}
              className="md:h-9 pointer-coarse:h-11"
            >
              <option value="">Choose a category</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={problems.kind ? `${id}-kind-error` : undefined}>
          <legend className="mb-1 text-caption font-medium text-ink">Model type</legend>
          {KINDS.map((option) => (
            <Choice
              key={option}
              name={`${id}-kind`}
              checked={kind === option}
              label={MODEL_TYPE[option].label}
              line={MODEL_TYPE[option].line}
              onChange={() => {
                setKind(option);
                setProblems((current) => without(current, "kind", "general"));
              }}
            />
          ))}
          {problems.kind && (
            <p id={`${id}-kind-error`} className="text-caption text-late">
              {problems.kind}
            </p>
          )}
        </fieldset>
        {problems.general && (
          <p role="alert" className="text-sm text-late">
            {problems.general}
          </p>
        )}
      </fieldset>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        {!online && <span className="text-caption text-ink-2 sm:mr-auto">{OFFLINE}</span>}
        <Button type="button" variant="ghost" className="pointer-coarse:h-11" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" className="pointer-coarse:h-11" disabled={!ready || !online || busy} aria-busy={busy || undefined}>
          Create
        </Button>
      </div>
    </form>
  );
}
