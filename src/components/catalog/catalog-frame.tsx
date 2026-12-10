"use client";

import { cn } from "cn";
import Link from "next/link";
import { notFound, usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useMe } from "@/components/session/session-gate";
import { can } from "@/lib/auth/permissions";
import { CATALOG_PAGES, isCurrentCatalogPage } from "@/lib/catalog/pages";

/**
 * The frame every Catalog page sits in: the title with its action, then a row of the Catalog's pages with the current
 * one marked. Without `catalog.read` the page isn't found. The row scrolls sideways on a narrow screen.
 */
export function CatalogFrame({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const { data: me } = useMe();
  const pathname = usePathname();
  if (!me) return null;
  if (!can(me, "catalog.read")) notFound();

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <h1 className="min-w-0 flex-1 text-title font-semibold [overflow-wrap:anywhere]">{title}</h1>
        {action}
      </div>
      <nav aria-label="Catalog" className="-mt-1 flex gap-1 overflow-x-auto [scrollbar-width:none]">
        {CATALOG_PAGES.map((page) => {
          const current = isCurrentCatalogPage(page, pathname);
          return (
            <Link
              key={page.href}
              href={page.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "inline-flex h-9 shrink-0 items-center rounded-[10px] px-3 text-sm whitespace-nowrap outline-none transition-colors pointer-coarse:min-h-11",
                "focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring",
                current ? "bg-card font-semibold text-ink underline decoration-2 underline-offset-8 shadow-[0_0_0_1px_var(--line)]" : "font-medium text-ink-2 hover:text-ink",
              )}
            >
              {page.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
