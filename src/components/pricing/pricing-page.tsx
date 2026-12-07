"use client";

import Link from "next/link";
import { notFound } from "next/navigation";
import { useCallback, useState } from "react";

import { useMe } from "@/components/session/session-gate";
import { LeaveGuardContext, UnsavedDialog, useLeaveGuard, type LeaveGuard } from "@/components/settings/unsaved-dialog";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { can } from "@/lib/auth/permissions";
import { leaveArrivalNote, opensHere } from "@/lib/navigation/arrival-note";
import { usePricingSteps } from "@/lib/pricing/queries";

import { DefaultsTab } from "./defaults-tab";
import { PriceSection } from "./price-section";
import { StepsTab } from "./steps-tab";

type Tab = "steps" | "defaults";

const TABS: { value: Tab; label: string }[] = [
  { value: "steps", label: "Steps" },
  { value: "defaults", label: "Workspace defaults" },
];

/** `/pricing`: every step's price and the workspace's defaults. Without `pricing.read` the page isn't found. */
export function PricingPage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (!can(me, "pricing.read")) notFound();
  return <PricingContent canWrite={can(me, "pricing.write")} canOpenSteps={can(me, "workflow.read")} />;
}

/**
 * The title and one white panel with two tabs. The tab and the open step are React state, so the address stays `/pricing`
 * and a reload opens Steps with no panel. While an editor holds changes that aren't saved, switching tab or row, or closing
 * the panel, asks first ("Leave without saving?"), through `LeaveGuardContext` as Settings does.
 */
function PricingContent({ canWrite, canOpenSteps }: { canWrite: boolean; canOpenSteps: boolean }) {
  const [tab, setTab] = useState<Tab>("steps");
  const [openId, setOpenId] = useState<string | null>(null);
  // What an open editor would lose, and what to do once the person agrees to lose it.
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ proceed: () => void } | null>(null);

  const guard: LeaveGuard = {
    leave: (proceed) => {
      if (unsaved === null) proceed();
      else setLeaving({ proceed });
    },
    setUnsaved,
  };
  const discard = () => {
    const next = leaving;
    setLeaving(null);
    setUnsaved(null);
    next?.proceed();
  };

  return (
    <LeaveGuardContext.Provider value={guard}>
      <div className="flex items-center gap-3 pt-1">
        <h1 className="text-title font-semibold">Pricing</h1>
      </div>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          if (next === tab) return;
          guard.leave(() => {
            setTab(next as Tab);
            setOpenId(null);
          });
        }}
        className="gap-0 rounded-[20px] bg-card p-2 md:p-3"
      >
        <div className="overflow-x-auto border-b border-line px-1 pb-3">
          <TabsList variant="line" aria-label="Pricing" className="h-11 md:h-9">
            {TABS.map((entry) => (
              <TabsTrigger key={entry.value} value={entry.value} className="min-h-11 px-3 md:min-h-0">
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value="steps" className="pt-3">
          <StepsTab
            canWrite={canWrite}
            canOpenSteps={canOpenSteps}
            onOpen={(id) => {
              if (id !== openId) guard.leave(() => setOpenId(id));
            }}
          />
        </TabsContent>
        <TabsContent value="defaults" className="pt-3">
          <DefaultsTab canWrite={canWrite} />
        </TabsContent>
      </Tabs>
      {tab === "steps" && openId !== null && (
        <StepPanel key={openId} stepTypeId={openId} canWrite={canWrite} canOpenSteps={canOpenSteps} onClose={() => guard.leave(() => setOpenId(null))} />
      )}
      <UnsavedDialog body={leaving ? unsaved : null} onKeep={() => setLeaving(null)} onDiscard={discard} />
    </LeaveGuardContext.Provider>
  );
}

/** The step's panel: its name, a link to the Steps page, and the Price section. */
function StepPanel({ stepTypeId, canWrite, canOpenSteps, onClose }: { stepTypeId: string; canWrite: boolean; canOpenSteps: boolean; onClose: () => void }) {
  const steps = usePricingSteps();
  const { setUnsaved } = useLeaveGuard();
  const name = steps.data?.find((step) => step.id === stepTypeId)?.name ?? "Step";
  // The guard's `setUnsaved` is a state setter, so this keeps its identity while the step stays the same.
  const onDirtyChange = useCallback(
    (dirty: boolean) => setUnsaved(dirty ? `You changed a price on ${name}. It will be lost.` : null),
    [setUnsaved, name],
  );

  return (
    <SidePanel open width="wide" label={name} onClose={onClose}>
      <SidePanelHead>
        <h2 className="min-w-0 flex-1 text-[17px] font-semibold [overflow-wrap:anywhere]">{name}</h2>
        {canOpenSteps && (
          <Link
            href="/steps"
            className="shrink-0 text-sm font-medium text-violet-ink underline underline-offset-2 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
            onClick={(event) => {
              // The Steps page opens this step's panel once; a click that opens another tab leaves nothing behind.
              if (opensHere(event)) leaveArrivalNote("/steps", { step: stepTypeId });
            }}
          >
            Open in Steps
          </Link>
        )}
      </SidePanelHead>
      <SidePanelBody className="pt-4">
        <PriceSection stepTypeId={stepTypeId} stepName={name} canWrite={canWrite} onDirtyChange={onDirtyChange} />
      </SidePanelBody>
    </SidePanel>
  );
}
