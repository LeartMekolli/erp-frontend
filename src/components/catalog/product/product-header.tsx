"use client";

import { cn } from "cn";
import { ChevronLeft, MoreHorizontal, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Product } from "@/lib/api/schema-types";
import { inUseOf, nameTakenOf, retiredOf } from "@/lib/catalog/conflicts";
import { useUpdateProduct } from "@/lib/catalog/queries";
import { MODEL_TYPE, openTakenLabel, productBringBackText, takenText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { NameDialog, type NameRefusal } from "../options/name-dialog";
import { RetireDialog } from "../retire-dialog";

import type { ProductAccess } from "./access";
import { ChangeCategoryDialog } from "./change-category-dialog";
import { useLeave } from "./section";
import { WhoSeesItDialog } from "./who-sees-it-dialog";

type Dialog = "rename" | "category" | "who" | "retire";

/** erp-api's refusal of a rename, in words, with a way to open the product that has the name. */
function renameRefusal(error: unknown, open: (id: string) => void): NameRefusal {
  const taken = nameTakenOf(error, "product");
  if (taken) return { text: takenText(taken), open: { label: openTakenLabel(taken), run: () => open(taken.id) } };
  const message = isApiProblem(error) && error.errors?.find((item) => item.path === "name")?.message;
  return { text: message || errorMessage(error) };
}

/** The meta line: "Our model · Printed parts · Shared", or "Only for X" in place of Shared. */
export function metaLine(product: Product): string {
  return [MODEL_TYPE[product.kind].label, product.category.name, product.customer ? `Only for ${product.customer.name}` : "Shared"].join(" · ");
}

/**
 * The top of a product's page: the way back to Products, the name as the page's heading, the Published switch (the only control
 * here that acts at once) and the More menu with Rename, Change category, Who sees it and Retire or Bring back. Without
 * `catalog.write` the switch reads as words and there is no menu.
 */
export function ProductHeader({ product, access }: { product: Product; access: ProductAccess }) {
  const online = useOnline();
  const leave = useLeave();
  const update = useUpdateProduct();
  const more = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [renaming, setRenaming] = useState<NameRefusal | null>(null);
  const [retireRefusal, setRetireRefusal] = useState<Record<string, unknown> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /** A dialog opened from the menu has no trigger to give focus back to, so More takes it. */
  const backToMore = (event: Event) => {
    event.preventDefault();
    more.current?.focus();
  };

  /** Sends one change, and says whether it worked; a refusal goes to `onRefused`. */
  async function change(body: { published?: boolean; active?: boolean }, onRefused: (error: unknown) => void): Promise<boolean> {
    if (sending.current || !online) return false;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ id: product.id, body });
      return true;
    } catch (error) {
      onRefused(error);
      return false;
    } finally {
      sending.current = false;
    }
  }

  const publish = () => change({ published: !product.published }, (error) => setProblem(errorMessage(error)));

  const bringBack = () =>
    change({ active: true }, (error) => {
      const retired = retiredOf(error);
      setProblem((retired && productBringBackText(product.name, retired.code)) || errorMessage(error));
    });

  /** Retires the product. While an active assembly has it as a part erp-api refuses, and the dialog says which; nothing changes. */
  async function retire() {
    const worked = await change({ active: false }, (error) => {
      const stillUsed = inUseOf(error);
      if (stillUsed !== null) {
        setRetireRefusal(stillUsed);
      } else {
        setDialog(null);
        setProblem(errorMessage(error));
      }
    });
    if (worked) setDialog(null);
  }

  return (
    <header className="flex flex-col gap-2 pt-1">
      <nav aria-label="Breadcrumb">
        <Link
          href="/catalog"
          className="inline-flex min-h-9 items-center gap-1 rounded-md pr-2 text-sm font-medium text-ink-2 outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-violet pointer-coarse:min-h-11"
        >
          <ChevronLeft aria-hidden className="size-4" />
          Products
        </Link>
      </nav>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="min-w-0 flex-1 text-title font-semibold [overflow-wrap:anywhere]">{product.name}</h1>
        <div className="flex items-center gap-2">
          {!product.active ? (
            <span className="text-sm font-medium text-ink-2">Retired</span>
          ) : access.write ? (
            <button
              type="button"
              role="switch"
              aria-checked={product.published}
              aria-label="Published"
              disabled={update.isPending || !online}
              onClick={() => void publish()}
              className="inline-flex h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet disabled:cursor-not-allowed disabled:opacity-60 md:h-9 pointer-coarse:h-11"
            >
              <span aria-hidden className={cn("relative h-[22px] w-9 shrink-0 rounded-full transition-colors", product.published ? "bg-ink" : "bg-ink-2")}>
                <span className={cn("absolute top-[3px] size-4 rounded-full bg-white transition-[left]", product.published ? "left-[17px]" : "left-[3px]")} />
              </span>
              {product.published ? "Published" : "Not published"}
            </button>
          ) : (
            <span className="text-sm font-medium text-ink">{product.published ? "Published" : "Not published"}</span>
          )}
          {access.write && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={more} type="button" variant="secondary" size="icon-sm" aria-label={`More for ${product.name}`}>
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 min-w-56 rounded-xl p-1.5">
                <DropdownMenuItem
                  className="min-h-11"
                  onSelect={() => {
                    setRenaming(null);
                    setDialog("rename");
                  }}
                >
                  Rename
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11" onSelect={() => setDialog("category")}>
                  Change category
                </DropdownMenuItem>
                {access.chooseCustomer && product.kind !== "assembly" && (
                  <DropdownMenuItem className="min-h-11" onSelect={() => setDialog("who")}>
                    Who sees it
                  </DropdownMenuItem>
                )}
                {product.active ? (
                  <DropdownMenuItem
                    className="min-h-11"
                    onSelect={() => {
                      // The last refusal is cleared on opening, not on closing, so the dialog doesn't change while it fades out.
                      setRetireRefusal(null);
                      setDialog("retire");
                    }}
                  >
                    Retire
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem className="min-h-11" onSelect={() => void bringBack()}>
                    Bring back
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{metaLine(product)}</p>
      {problem && (
        <p role="alert" className="flex items-start gap-2 self-start rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      )}

      {dialog === "rename" && (
        <NameDialog
          title={`Rename ${product.name}`}
          label="Name"
          initial={product.name}
          submit="Save"
          refusal={renaming}
          onClose={() => setDialog(null)}
          onCloseAutoFocus={backToMore}
          onSubmit={async (name) => {
            setRenaming(null);
            try {
              await update.mutateAsync({ id: product.id, body: { name } });
              setDialog(null);
            } catch (error) {
              setRenaming(
                renameRefusal(error, (id) => {
                  setDialog(null);
                  leave(`/catalog/${id}`);
                }),
              );
            }
          }}
        />
      )}
      {dialog === "category" && <ChangeCategoryDialog product={product} onClose={() => setDialog(null)} onCloseAutoFocus={backToMore} />}
      {dialog === "who" && <WhoSeesItDialog product={product} onClose={() => setDialog(null)} onCloseAutoFocus={backToMore} />}
      <RetireDialog
        open={dialog === "retire"}
        name={product.name}
        kind="product"
        refusal={retireRefusal}
        busy={update.isPending}
        onConfirm={() => void retire()}
        onClose={() => setDialog(null)}
        onCloseAutoFocus={backToMore}
      />
    </header>
  );
}
