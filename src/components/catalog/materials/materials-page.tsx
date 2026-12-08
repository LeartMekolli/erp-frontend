"use client";

import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useCallback, useRef, useState } from "react";

import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth/permissions";
import type { MaterialsView } from "@/lib/catalog/queries";

import { CatalogFrame } from "../catalog-frame";

import { MaterialPanel } from "./material-panel";
import { MaterialsTable } from "./materials-table";

const EMPTY_VIEW: MaterialsView = { q: "", retired: false };

/** `/catalog/materials`: what each material costs now, where that price comes from and what uses it. Without `catalog.read` the page isn't found. */
export function MaterialsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "catalog.read")) notFound();
  return <MaterialsList canWrite={can(me, "catalog.write")} canOverride={can(me, "material.price.override")} />;
}

/**
 * The list and the panel from the right. Which material is open (or `"new"`), the search and Show retired are React state, so
 * the address stays `/catalog/materials` and a reload opens the list with no panel. The list stays usable behind the panel: a row
 * or New goes through the panel's own request, which asks before dropping changes.
 */
function MaterialsList({ canWrite, canOverride }: { canWrite: boolean; canOverride: boolean }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [view, setView] = useState(EMPTY_VIEW);
  // The open panel's way to switch to another material; a ref, because the panel hands it over on every render.
  const request = useRef<((id: string) => void) | null>(null);
  const register = useCallback((next: ((id: string) => void) | null) => {
    request.current = next;
  }, []);

  function openOther(id: string) {
    if (id === open) return;
    (request.current ?? setOpen)(id);
  }

  return (
    <CatalogFrame
      title="Materials"
      action={
        canWrite && (
          <Button className="min-h-11 md:min-h-0" onClick={() => openOther("new")}>
            <Plus aria-hidden />
            New material
          </Button>
        )
      }
    >
      <section aria-label="Materials" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
        <MaterialsTable canWrite={canWrite} view={view} onView={setView} onOpen={openOther} />
      </section>
      <MaterialPanel materialId={open} canWrite={canWrite} canOverride={canOverride} onClose={() => setOpen(null)} onOpen={setOpen} onRegisterOpen={register} />
    </CatalogFrame>
  );
}
