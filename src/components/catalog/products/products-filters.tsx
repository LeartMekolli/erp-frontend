"use client";

import { cn } from "cn";
import { SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";

import { SearchField } from "@/components/orders/toolbar";
import { DIALOG_SHEET } from "@/components/production/dialog-classes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import type { Category, ProductKind } from "@/lib/api/schema-types";
import type { ProductsView } from "@/lib/catalog/queries";
import { MODEL_TYPE } from "@/lib/catalog/words";

/** The Products list as it opens: no search, no filter, retired products left out. */
export const DEFAULT_PRODUCTS_VIEW: ProductsView = { q: "", categoryId: "", kind: "", scope: "", published: "", retired: false };

/** Whether the search or any filter is set. Show retired isn't a filter: it only adds the retired products. */
export function productFiltersSet(view: ProductsView): boolean {
  return view.q.trim() !== "" || filtersCount(view) > 0;
}

/** How many of the filters differ from the default; the search shows for itself. */
function filtersCount(view: ProductsView): number {
  return [view.categoryId, view.kind, view.scope, view.published].filter((value) => value !== "").length;
}

interface FilterProps {
  view: ProductsView;
  onChange: (patch: Partial<ProductsView>) => void;
  /** The categories the filter offers: the active ones, and the chosen one if it is retired. Null until they have come. */
  categories: Category[] | null;
}

function SelectField({
  label,
  value,
  onChange,
  options,
  wide,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  wide: boolean;
}) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", wide && "w-44")}>
      <label htmlFor={id} className="text-caption font-medium text-ink-2">
        {label}
      </label>
      <NativeSelect id={id} value={value} onChange={(event) => onChange(event.target.value)} className="md:h-9 pointer-coarse:h-11">
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

const KINDS: readonly ProductKind[] = ["custom", "ready_made", "assembly"];

/** Category, Model type, Shared or private and Published: the same fields in the wide row and the phone's sheet. */
function Fields({ view, onChange, categories, wide }: FilterProps & { wide: boolean }) {
  return (
    <>
      <SelectField
        label="Category"
        value={view.categoryId}
        onChange={(categoryId) => onChange({ categoryId })}
        options={[{ value: "", label: "Any category" }, ...(categories ?? []).map((category) => ({ value: category.id, label: category.name }))]}
        wide={wide}
      />
      <SelectField
        label="Model type"
        value={view.kind}
        onChange={(kind) => onChange({ kind: kind as ProductsView["kind"] })}
        options={[{ value: "", label: "Any model type" }, ...KINDS.map((kind) => ({ value: kind, label: MODEL_TYPE[kind].label }))]}
        wide={wide}
      />
      <SelectField
        label="Shared or private"
        value={view.scope}
        onChange={(scope) => onChange({ scope: scope as ProductsView["scope"] })}
        options={[
          { value: "", label: "Shared and private" },
          { value: "shared", label: "Shared" },
          { value: "private", label: "Private to a customer" },
        ]}
        wide={wide}
      />
      <SelectField
        label="Published"
        value={view.published}
        onChange={(published) => onChange({ published: published as ProductsView["published"] })}
        options={[
          { value: "", label: "Any" },
          { value: "true", label: "Published" },
          { value: "false", label: "Not published" },
        ]}
        wide={wide}
      />
    </>
  );
}

const Search = ({ view, onChange }: Pick<FilterProps, "view" | "onChange">) => (
  <SearchField q={view.q === "" ? null : view.q} onSearch={(q) => onChange({ q: q ?? "" })} label="Search products" placeholder="Search products by name" />
);

/** From 640px: the search, then every filter in one row. */
export function WideProductsFilters(props: FilterProps) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex min-w-60 flex-1 lg:flex-none">
        <Search view={props.view} onChange={props.onChange} />
      </div>
      <Fields {...props} wide />
    </div>
  );
}

/** Below 640px: the search and a Filters button; the sheet's choices apply at once. */
export function PhoneProductsFilters(props: FilterProps) {
  const [open, setOpen] = useState(false);
  const count = filtersCount(props.view);
  return (
    <div className="flex items-center gap-2">
      <Search view={props.view} onChange={props.onChange} />
      {/* A trigger, so Radix gives focus back to Filters when Done or Escape closes the sheet. */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="secondary" className="h-11 shrink-0 px-3 font-medium">
            <SlidersHorizontal aria-hidden />
            {count > 0 ? `Filters · ${count}` : "Filters"}
          </Button>
        </DialogTrigger>
        <DialogContent className={DIALOG_SHEET} aria-describedby={undefined}>
          <DialogTitle className="text-base font-semibold">Filters</DialogTitle>
          <div className="flex flex-col gap-3">
            <Fields {...props} wide={false} />
          </div>
          <Button className="h-11" onClick={() => setOpen(false)}>
            Done
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
