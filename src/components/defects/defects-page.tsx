"use client";

import { Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { useCallback, useRef, useState } from "react";

import { useMe } from "@/components/session/session-gate";
import { Button } from "@/components/ui/button";
import { can } from "@/lib/auth/permissions";

import { DefectsTable } from "../workflows/lists/defects-table";

import { DefectPanel } from "./defect-panel";

/** `/defects`: every defect with what usually happens to a piece that has it. Without `workflow.read` the page isn't found. */
export function DefectsPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "workflow.read")) notFound();
  return <DefectsList canWrite={can(me, "workflow.write")} />;
}

/**
 * The list and the panel from the right. Which defect is open (or `"new"`), the search and the filter are React state, so the
 * address stays `/defects` and a reload opens the list with no panel. The list stays usable behind the panel: a row or New
 * goes through the panel's own request, which asks before dropping changes.
 */
function DefectsList({ canWrite }: { canWrite: boolean }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  // The open panel's way to switch to another defect; a ref, because the panel hands it over on every render.
  const request = useRef<((id: string) => void) | null>(null);
  const register = useCallback((next: ((id: string) => void) | null) => {
    request.current = next;
  }, []);

  function openOther(id: string) {
    if (id === open) return;
    (request.current ?? setOpen)(id);
  }

  return (
    <>
      <div className="flex items-center gap-3 pt-1">
        <h1 className="text-title font-semibold">Defects</h1>
        {canWrite && (
          <Button className="ml-auto min-h-11 md:min-h-0" onClick={() => openOther("new")}>
            <Plus aria-hidden />
            New defect
          </Button>
        )}
      </div>
      <section aria-label="Defects" className="flex flex-col rounded-[20px] bg-card p-2 md:p-3">
        <DefectsTable canWrite={canWrite} onOpen={openOther} />
      </section>
      <DefectPanel defectId={open} canWrite={canWrite} onClose={() => setOpen(null)} onOpen={setOpen} onRegisterOpen={register} />
    </>
  );
}
