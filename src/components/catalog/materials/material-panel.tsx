"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { LoadFailure } from "@/components/data/load-failure";
import { LeaveDialog } from "@/components/new-order/leave-dialog";
import { useLeaveGuard } from "@/components/new-order/use-leave-guard";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { FeedMetal, Material, Unit } from "@/lib/api/schema-types";
import { inUseOf, nameTakenOf, retiredOf } from "@/lib/catalog/conflicts";
import { createBody, draftProblems, materialDraftOf, updateBody, type MaterialDraft, type MaterialProblems } from "@/lib/catalog/material-form";
import { useCreateMaterial, useFeedMetals, useMaterial, useRemoveOverride, useUnitsList, useUpdateMaterial } from "@/lib/catalog/queries";
import { openTakenLabel, priceFrom, priceText, takenText } from "@/lib/catalog/words";
import { useFormat } from "@/lib/format/use-format";
import { unitSymbol } from "@/lib/pricing/words";
import { useOnline } from "@/lib/query/use-online";
import { useNow } from "@/lib/use-now";

import { DiscardDialog } from "../../steps/discard-dialog";
import { GuardDialog } from "../guard-dialog";
import { RetireDialog } from "../retire-dialog";

import { MaterialFields } from "./material-fields";
import { MetalChart } from "./metal-chart";
import { OverrideDialog } from "./override-dialog";
import { PriceSourceLine } from "./price-source";

const REMOVED = "This material was removed; reload the list";

export interface MaterialPanelProps {
  /** The material to show, `"new"` for the empty one, or `null` for no panel. */
  materialId: string | "new" | null;
  /** Without it there is no Create, Save, Retire or Bring back. */
  canWrite: boolean;
  /** Without it there is no Set price by hand or Remove (`material.price.override`). */
  canOverride: boolean;
  onClose: () => void;
  /** Switch to another material: after a Create (to the one just made) or "Open {name}", the latter after the discard prompt. */
  onOpen: (id: string) => void;
  /**
   * Lets the list behind the panel switch it through the discard prompt: the panel hands over a function that opens another
   * material (or `"new"`), asking first when it holds changes, and hands over `null` when it goes away.
   */
  onRegisterOpen?: (request: ((id: string) => void) | null) => void;
}

/**
 * The panel from the right for New material and for any material: today's price and where it comes from, the fields, a
 * price set by hand, and what uses it. Nothing is sent before Create or Save. The state lives only here; the address never
 * changes.
 */
export function MaterialPanel({ materialId, ...rest }: MaterialPanelProps) {
  if (materialId === null) return null;
  // Another material starts the panel afresh: its own state, nothing left over from the last one.
  return <OpenPanel key={materialId} materialId={materialId} {...rest} />;
}

function OpenPanel({ materialId, ...rest }: MaterialPanelProps & { materialId: string }) {
  const isNew = materialId === "new";
  const detail = useMaterial(isNew ? null : materialId);
  if (isNew) return <Editor material={null} answeredAt={0} {...rest} />;
  if (detail.data) return <Editor material={detail.data} answeredAt={detail.dataUpdatedAt} {...rest} />;
  const gone = isApiProblem(detail.error) && detail.error.status === 404;
  return (
    <SidePanel open width="narrow" label="Material" onClose={rest.onClose}>
      <SidePanelHead>
        <h2 className="min-w-0 flex-1 text-[17px] font-semibold">Material</h2>
      </SidePanelHead>
      <SidePanelBody className="pt-4">
        {detail.isError ? (
          gone ? (
            <Alert>{REMOVED}</Alert>
          ) : (
            <LoadFailure error={detail.error} fallback="The material couldn’t be loaded." onRetry={() => void detail.refetch()} />
          )
        ) : (
          <p role="status" className="text-sm text-ink-2">
            Loading the material…
          </p>
        )}
      </SidePanelBody>
    </SidePanel>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

/** What erp-api refused on the last Create, Save or Bring back, placed where it belongs. */
interface Refusal {
  fields: MaterialProblems;
  /** Another material already has the name: it can be opened instead. */
  taken: { id: string; name: string; active: boolean } | null;
  /** Failures with no field of their own, in erp-api's words. */
  other: string[];
  /** A 404: the material was removed elsewhere. */
  removed: boolean;
}

const noRefusal = (): Refusal => ({ fields: {}, taken: null, other: [], removed: false });

/** The field each of erp-api's paths belongs to. */
const FIELD_OF: Record<string, keyof MaterialDraft> = {
  name: "name",
  priced_unit: "pricedUnit",
  density_g_cm3: "density",
  price_source: "source",
  feed_metal: "feedMetal",
  manual_price: "manualPrice",
  fallback_price: "fallbackPrice",
  addon_percent: "addonPercent",
  addon_amount: "addonAmount",
};

/** erp-api's refusal of a Create, a Save or a Bring back: a path names a field. */
function refusalOf(error: unknown): Refusal {
  const refusal = noRefusal();
  if (!isApiProblem(error)) {
    refusal.other.push(errorMessage(error));
    return refusal;
  }
  const taken = nameTakenOf(error, "material");
  const retired = retiredOf(error);
  if (error.status === 404) {
    refusal.removed = true;
  } else if (error.status === 409 && error.code === "name_taken") {
    refusal.taken = taken;
    if (taken === null) refusal.fields.name = "A material with this name already exists.";
  } else if (retired !== null) {
    const field = FIELD_OF[retired.path];
    if (field === "pricedUnit") refusal.fields.pricedUnit = "That unit is retired. Pick another one.";
    else refusal.other.push(errorMessage(error));
  } else if (error.status === 400 && error.errors?.length) {
    for (const item of error.errors) {
      const field = FIELD_OF[item.path];
      if (field) refusal.fields[field] = item.message;
      else refusal.other.push(item.message);
    }
  } else {
    refusal.other.push(errorMessage(error));
  }
  return refusal;
}

type Pending = { kind: "close" } | { kind: "open"; id: string };

function Editor({
  material,
  answeredAt,
  canWrite,
  canOverride,
  onClose,
  onOpen,
  onRegisterOpen,
}: {
  material: Material | null;
  /** When erp-api's answer for the material came (`dataUpdatedAt`), so the price's age is never measured from earlier. */
  answeredAt: number;
} & Omit<MaterialPanelProps, "materialId">) {
  const online = useOnline();
  const create = useCreateMaterial();
  const update = useUpdateMaterial();
  const units = useUnitsList(true);
  const metals = useFeedMetals();
  const sending = useRef(false);
  const [draft, setDraft] = useState(() => materialDraftOf(material));
  const [refusal, setRefusal] = useState<Refusal>(noRefusal);
  const [pending, setPending] = useState<Pending | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [retireRefusal, setRetireRefusal] = useState<Record<string, unknown> | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const changed = material === null ? JSON.stringify(draft) !== JSON.stringify(materialDraftOf(null)) : Object.keys(updateBody(draft, material)).length > 0;
  // Used by sits under the fields with links to the products: a click on one, or on the tabs and sidebar behind a wide panel, asks first.
  const guard = useLeaveGuard(changed);
  const busy = create.isPending || update.isPending;
  const title = material === null ? "New material" : material.name;
  const unitMap = new Map((units.data ?? []).map((unit) => [unit.key, unit]));
  const metalMap = new Map((metals.data ?? []).map((metal) => [metal.metal, metal]));
  const format = useFormat();
  const currency = material?.currency ?? format.currency;

  function change(patch: Partial<MaterialDraft>) {
    setDraft((now) => ({ ...now, ...patch }));
    setJustSaved(false);
    setRefusal((now) => {
      const fields = { ...now.fields };
      for (const key of Object.keys(patch) as (keyof MaterialDraft)[]) delete fields[key];
      return { ...now, fields, taken: "name" in patch ? null : now.taken };
    });
  }

  function requestClose() {
    if (changed) setPending({ kind: "close" });
    else onClose();
  }

  function requestOpen(id: string) {
    if (changed) setPending({ kind: "open", id });
    else onOpen(id);
  }

  // The list behind the panel stays clickable: its rows and New go through the same prompt as "Open {name}".
  useEffect(() => {
    onRegisterOpen?.(requestOpen);
    return () => onRegisterOpen?.(null);
  });

  async function submit() {
    if (sending.current || !online || !canWrite) return;
    const problems = draftProblems(draft, units.data ?? [], material);
    if (Object.keys(problems).length > 0) {
      setRefusal({ ...noRefusal(), fields: problems });
      return;
    }
    sending.current = true;
    setRefusal(noRefusal());
    setJustSaved(false);
    try {
      if (material === null) {
        const created = await create.mutateAsync(createBody(draft));
        onOpen(created.id);
      } else {
        const body = updateBody(draft, material);
        if (Object.keys(body).length === 0) return;
        const saved = await update.mutateAsync({ id: material.id, body });
        setDraft(materialDraftOf(saved));
        setJustSaved(true);
      }
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      sending.current = false;
    }
  }

  /** Brings a retired material back. A retired unit it is priced in is refused under Priced per. */
  async function bringBack() {
    if (material === null || sending.current || !online) return;
    sending.current = true;
    setRefusal(noRefusal());
    setJustSaved(false);
    try {
      await update.mutateAsync({ id: material.id, body: { active: true } });
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      sending.current = false;
    }
  }

  /** Retires the material. While something still uses it erp-api refuses, and the dialog says what; nothing changes. */
  async function retire() {
    if (material === null || sending.current || !online) return;
    sending.current = true;
    setRefusal(noRefusal());
    try {
      await update.mutateAsync({ id: material.id, body: { active: false } });
      setRetiring(false);
    } catch (error) {
      const stillUsed = inUseOf(error);
      if (stillUsed !== null) {
        setRetireRefusal(stillUsed);
      } else {
        setRetiring(false);
        setRefusal(refusalOf(error));
      }
    } finally {
      sending.current = false;
    }
  }

  const taken = refusal.taken;
  const nameProblem = taken ? takenText(taken) : refusal.fields.name;
  const problems: MaterialProblems = { ...refusal.fields, ...(nameProblem ? { name: nameProblem } : {}) };

  return (
    <>
      <SidePanel
        open
        width="narrow"
        label={title}
        onClose={requestClose}
        footer={
          canWrite ? (
            <>
              {material !== null &&
                (material.active ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="pointer-coarse:h-11"
                    disabled={!online}
                    onClick={() => {
                      // The last refusal is cleared on opening, not on closing, so the dialog doesn't change while it fades out.
                      setRetireRefusal(null);
                      setRetiring(true);
                    }}
                  >
                    Retire
                  </Button>
                ) : (
                  <Button type="button" variant="secondary" className="pointer-coarse:h-11" disabled={!online || busy} onClick={() => void bringBack()}>
                    Bring back
                  </Button>
                ))}
              {!online && (
                <span role="status" className="text-caption text-ink-2">
                  {OFFLINE}
                </span>
              )}
              {online && justSaved && !changed && (
                <span role="status" className="text-caption text-ink-2">
                  Saved.
                </span>
              )}
              <Button type="button" variant="ghost" className="ml-auto pointer-coarse:h-11" onClick={requestClose}>
                Cancel
              </Button>
              <Button
                type="button"
                className="pointer-coarse:h-11"
                disabled={!online || busy || (material !== null && !changed)}
                aria-busy={busy || undefined}
                onClick={() => void submit()}
              >
                {material === null ? (busy ? "Creating…" : "Create material") : busy ? "Saving…" : "Save"}
              </Button>
            </>
          ) : undefined
        }
      >
        <SidePanelHead>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</h2>
            {material !== null && <p className="text-caption text-ink-2">{headLine(material, unitMap, metalMap)}</p>}
          </div>
        </SidePanelHead>
        <SidePanelBody className="flex flex-col gap-6 pt-4">
          {refusal.removed && <Alert>{REMOVED}</Alert>}
          {refusal.other.length > 0 && (
            <div role="alert" className="flex flex-col gap-1.5 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink">
              {refusal.other.map((text, at) => (
                <p key={`${at}-${text}`} className="flex items-start gap-2 [overflow-wrap:anywhere]">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {text}
                </p>
              ))}
            </div>
          )}

          {/* A price is written with its unit's symbol, which the units' list tells: nothing is drawn before it has come. */}
          {material !== null && units.data !== undefined && <TodaysPrice material={material} answeredAt={answeredAt} units={unitMap} metals={metals.data} />}

          {/* Locked while a Create or Save is on its way, so nothing typed meanwhile is lost when the saved material comes back. */}
          <fieldset disabled={busy} className="min-w-0">
            <MaterialFields
              draft={draft}
              onChange={change}
              problems={problems}
              canWrite={canWrite}
              currency={currency}
              units={{ data: units.data, error: units.error, retry: () => void units.refetch() }}
              metals={{ data: metals.data, error: metals.error, retry: () => void metals.refetch() }}
              nameAction={
                taken !== null && (
                  <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => requestOpen(taken.id)}>
                    {openTakenLabel(taken)}
                  </Button>
                )
              }
            />
          </fieldset>

          {material !== null && units.data !== undefined && <SetByHand material={material} units={unitMap} canOverride={canOverride} />}
          {material !== null && <UsedBy material={material} />}
        </SidePanelBody>
      </SidePanel>

      <DiscardDialog
        open={pending !== null}
        name={material === null ? null : title}
        kind="material"
        onKeep={() => setPending(null)}
        onDiscard={() => {
          const asked = pending;
          setPending(null);
          if (asked?.kind === "open") onOpen(asked.id);
          else onClose();
        }}
      />
      <GuardDialog guard={guard.dialog} />
      <RetireDialog
        open={retiring}
        name={title}
        kind="material"
        refusal={retireRefusal}
        busy={update.isPending}
        onConfirm={() => void retire()}
        onClose={() => setRetiring(false)}
      />
    </>
  );
}

/** The line under the title: whether it's retired, where its price comes from and what it's priced per. */
function headLine(material: Material, units: Map<string, Unit>, metals: Map<string, FeedMetal>): string {
  const unit = units.get(material.priced_unit);
  const source = material.price_source === "feed" ? `Follows ${metals.get(material.feed_metal ?? "")?.name ?? "a metal"}` : "Fixed price";
  return [material.active ? null : "Retired", source, unit ? `priced per ${unit.name.toLowerCase()}` : null].filter((part) => part !== null).join(" · ");
}

/** The section heading every part of the panel's body has. */
function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold">{children}</h3>;
}

/** Today's price as a figure, where it comes from, and for a metal the last 30 days. */
function TodaysPrice({ material, answeredAt, units, metals }: { material: Material; answeredAt: number; units: Map<string, Unit>; metals: FeedMetal[] | undefined }) {
  // "2 hours ago" is measured from a clock that's never earlier than erp-api's answer, and that moves on each minute.
  const ticking = useNow(60_000);
  const now = new Date(Math.max(ticking, answeredAt));
  const price = material.current_price;
  // A feed price names its metal, which the feed's list tells. Until it has come (or if it can't), the line says
  // "Follows a metal" without a name, rather than calling the metal gone.
  const metalMap = metals === undefined ? null : new Map(metals.map((metal) => [metal.metal, metal]));
  const followed = material.feed_metal === null ? undefined : metalMap?.get(material.feed_metal);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-caption font-medium text-ink-2">{"Today's price"}</h3>
      <p className="text-[26px] leading-tight font-semibold tracking-[-0.03em] [overflow-wrap:anywhere]">{price ? priceText(price, units) : "No price"}</p>
      <PriceSourceLine source={priceFrom(material, metalMap, now)} className="text-sm" />
      {followed && <MetalChart metal={followed} />}
    </section>
  );
}

/** The price set by hand, with who set it and why, and the buttons for it when the person may. */
function SetByHand({ material, units, canOverride }: { material: Material; units: Map<string, Unit>; canOverride: boolean }) {
  const format = useFormat();
  const remove = useRemoveOverride();
  const [setting, setSetting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const override = material.override;
  if (override === null && !canOverride) return null;

  const unit = units.get(material.priced_unit);
  const line =
    override === null
      ? null
      : [
          priceText({ unit_price: override.price, currency: material.currency, per_unit: material.priced_unit }, units),
          override.by?.name ?? "Someone",
          format.date(override.at),
          override.reason,
        ]
          .filter((part) => part !== null)
          .join(" · ");

  /** The question closes at once; the Remove button says it's on its way until erp-api answers. */
  async function removeIt() {
    setRemoving(false);
    setProblem(null);
    try {
      await remove.mutateAsync(material.id);
    } catch (error) {
      setProblem(errorMessage(error));
    }
  }

  return (
    <section className="flex flex-col gap-2.5 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle>Set by hand</SectionTitle>
        {canOverride && (
          <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => setSetting(true)}>
            {override === null ? "Set price by hand" : "Change price"}
          </Button>
        )}
      </div>
      {problem && <Alert>{problem}</Alert>}
      {line === null ? (
        <p className="text-sm text-ink-2">A price set by hand replaces the one above until you remove it.</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl bg-panel-soft px-3.5 py-3 text-sm text-ink">
          <p className="min-w-0 [overflow-wrap:anywhere]">{line}</p>
          {canOverride && (
            <Button
              type="button"
              variant="secondary"
              className="h-9 px-3 pointer-coarse:h-11"
              disabled={remove.isPending}
              aria-busy={remove.isPending || undefined}
              onClick={() => setRemoving(true)}
            >
              {remove.isPending ? "Removing…" : "Remove"}
            </Button>
          )}
        </div>
      )}
      <OverrideDialog open={setting} material={material} unitText={unit ? unitSymbol(unit) : "unit"} onClose={() => setSetting(false)} />
      <LeaveDialog
        open={removing}
        title="Remove the hand-set price?"
        text={`${material.name} goes back to ${material.price_source === "feed" ? "following the metal" : "its fixed price"}.`}
        stay={() => setRemoving(false)}
        leave={() => void removeIt()}
        stayLabel="Keep it"
        leaveLabel="Remove"
      />
    </section>
  );
}

/** What uses the material, by name. A product opens its page, `/catalog/{id}`; the others have no page to open. */
function UsedBy({ material }: { material: Material }) {
  const used = material.used_by;
  const rows: { key: string; name: string; kind: string; active: boolean; href?: string }[] = [
    ...used.products.map((one) => ({ ...one, key: `p-${one.id}`, kind: "Product", href: `/catalog/${one.id}` })),
    ...used.option_values.map((one) => ({ ...one, key: `o-${one.id}`, kind: "Option value" })),
    ...used.step_types.map((one) => ({ ...one, key: `s-${one.id}`, kind: "Step price" })),
    ...used.partners.map((one) => ({ ...one, key: `w-${one.id}`, kind: "Partner" })),
  ];
  return (
    <section className="flex flex-col gap-2.5 border-t border-line pt-4">
      <SectionTitle>Used by</SectionTitle>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-2">Not used.</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line py-2 text-sm last:border-b-0">
              {row.href ? (
                <Link href={row.href} className="font-medium text-ink underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                  {row.name}
                </Link>
              ) : (
                <span className="font-medium text-ink [overflow-wrap:anywhere]">{row.name}</span>
              )}
              <span className="text-caption text-ink-2">{row.active ? row.kind : `${row.kind}, retired`}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
