"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { Field } from "@/components/auth/field";
import { LeaveDialog } from "@/components/new-order/leave-dialog";
import { useLeaveGuard } from "@/components/new-order/use-leave-guard";
import { SidePanel, SidePanelBody, SidePanelHead } from "@/components/settings/side-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { CreateRuleBody, OptionGroup, OptionRule, OptionValue, UpdateValueBody } from "@/lib/api/schema-types";
import { blockingRulesOf, brokenRulesOf, inUseOf, nameTakenOf, retiredOf } from "@/lib/catalog/conflicts";
import { useCreateRule, useDeleteRule, useUpdateValue } from "@/lib/catalog/queries";
import { bringBackBlockedText, openTakenLabel, ruleText, takenText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { DiscardDialog } from "../../steps/discard-dialog";
import { GuardDialog } from "../guard-dialog";
import { RetireDialog } from "../retire-dialog";

import { AddRule } from "./add-rule";
import { MaterialName, MaterialSelect } from "./material-select";

const REMOVED = "This value was removed; reload the list";
/** erp-api's value name: 1 to 200 characters. */
const NAME_LIMIT = 200;

export interface ValuePanelProps {
  /** The value to show, or `null` for no panel. */
  valueId: string | null;
  /** Every group the page has, retired ones too when Show retired is on. */
  groups: OptionGroup[];
  /** Every rule between values; the panel shows the ones that belong to its value. */
  rules: OptionRule[];
  /** Without it there is no Save, Retire, Bring back, Add rule or Remove. */
  canWrite: boolean;
  onClose: () => void;
  /** Switch to another value: "Open it" on a taken name, after the discard prompt. */
  onOpen: (id: string) => void;
  /**
   * Lets the list behind the panel switch it through the discard prompt: the panel hands over a function that opens another
   * value, asking first when it holds changes, and hands over `null` when it goes away.
   */
  onRegisterOpen?: (request: ((id: string) => void) | null) => void;
}

/**
 * The panel from the right for one option value: its name, the material it picks, its rules with Remove and Add rule, the
 * products that offer it, and Retire or Bring back. Nothing is sent before Save. The state lives only here; the address never
 * changes.
 */
export function ValuePanel({ valueId, groups, rules, ...rest }: ValuePanelProps) {
  if (valueId === null) return null;
  let found: { group: OptionGroup; value: OptionValue } | null = null;
  for (const group of groups) {
    const value = group.values.find((one) => one.id === valueId);
    if (value) found = { group, value };
  }
  if (found === null) {
    return (
      <SidePanel open width="narrow" label="Value" onClose={rest.onClose}>
        <SidePanelHead>
          <h2 className="min-w-0 flex-1 text-[17px] font-semibold">Value</h2>
        </SidePanelHead>
        <SidePanelBody className="pt-4">
          <Alert>{REMOVED}</Alert>
        </SidePanelBody>
      </SidePanel>
    );
  }
  // Another value starts the panel afresh: its own state, nothing left over from the last one.
  return <Editor key={valueId} group={found.group} value={found.value} groups={groups} rules={rules.filter((rule) => rule.value_id === valueId)} {...rest} />;
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold">{children}</h3>;
}

/** What erp-api refused on the last Save, placed where it belongs. */
interface Refusal {
  name: string | null;
  material: string | null;
  /** Another value of the group already has the name: it can be opened instead. */
  taken: { id: string; name: string; active: boolean } | null;
  message: string | null;
}

const noRefusal = (): Refusal => ({ name: null, material: null, taken: null, message: null });

/** erp-api's refusal of a Save: a path names a field. */
function refusalOf(error: unknown): Refusal {
  const refusal = noRefusal();
  if (!isApiProblem(error)) return { ...refusal, message: errorMessage(error) };
  const taken = nameTakenOf(error, "option_value");
  const retired = retiredOf(error);
  if (error.status === 404) {
    refusal.message = REMOVED;
  } else if (error.status === 409 && error.code === "name_taken") {
    refusal.taken = taken;
    if (taken === null) refusal.name = "A value with this name already exists.";
  } else if (retired?.code === "material_retired") {
    refusal.material = "That material is retired. Pick another one.";
  } else if (error.status === 400 && error.errors?.length) {
    const rest: string[] = [];
    for (const item of error.errors) {
      if (item.path === "name") refusal.name = item.message;
      else if (item.path === "material_id") refusal.material = item.message;
      else rest.push(item.message);
    }
    refusal.message = rest.length > 0 ? rest.join(" ") : null;
  } else {
    refusal.message = errorMessage(error);
  }
  return refusal;
}

type Pending = { kind: "close" } | { kind: "open"; id: string };

function Editor({
  group,
  value,
  groups,
  rules,
  canWrite,
  onClose,
  onOpen,
  onRegisterOpen,
}: { group: OptionGroup; value: OptionValue; groups: OptionGroup[]; rules: OptionRule[] } & Omit<ValuePanelProps, "valueId" | "groups" | "rules">) {
  const id = useId();
  const online = useOnline();
  const update = useUpdateValue();
  const createRule = useCreateRule();
  const sending = useRef(false);
  const [name, setName] = useState(value.name);
  const [material, setMaterial] = useState(value.material_id ?? "");
  const [refusal, setRefusal] = useState<Refusal>(noRefusal);
  const [pending, setPending] = useState<Pending | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [retireRefusal, setRetireRefusal] = useState<Record<string, unknown> | null>(null);
  const [retireRules, setRetireRules] = useState<OptionRule[] | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const trimmed = name.trim();
  const body: UpdateValueBody = {
    ...(trimmed !== value.name ? { name: trimmed } : {}),
    ...(material !== (value.material_id ?? "") ? { material_id: material === "" ? null : material } : {}),
  };
  const changed = Object.keys(body).length > 0;
  const busy = update.isPending;
  // "Offered by" links to the products, and the tabs and sidebar stay clickable behind a wide panel: a click on one asks first.
  const guard = useLeaveGuard(changed);

  function requestClose() {
    if (changed) setPending({ kind: "close" });
    else onClose();
  }

  function requestOpen(otherId: string) {
    if (changed) setPending({ kind: "open", id: otherId });
    else onOpen(otherId);
  }

  // The list behind the panel stays clickable: its rows go through the same prompt as "Open it".
  useEffect(() => {
    onRegisterOpen?.(requestOpen);
    return () => onRegisterOpen?.(null);
  });

  async function save() {
    if (sending.current || !online || !canWrite || !changed) return;
    if (trimmed === "") {
      setRefusal({ ...noRefusal(), name: "Enter a name." });
      return;
    }
    sending.current = true;
    setRefusal(noRefusal());
    setJustSaved(false);
    try {
      const saved = await update.mutateAsync({ id: value.id, body });
      setName(saved.name);
      setMaterial(saved.material_id ?? "");
      setJustSaved(true);
    } catch (error) {
      setRefusal(refusalOf(error));
    } finally {
      sending.current = false;
    }
  }

  /** Retires the value and closes the panel: the list no longer holds it. While a product or a rule needs it erp-api refuses, and the dialog says what. */
  async function retire() {
    if (sending.current || !online) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ id: value.id, body: { active: false } });
      setRetiring(false);
      onClose();
    } catch (error) {
      const stillUsed = inUseOf(error);
      if (stillUsed !== null) {
        setRetireRefusal(stillUsed);
        setRetireRules(blockingRulesOf(error));
      } else {
        setRetiring(false);
        setProblem(errorMessage(error));
      }
    } finally {
      sending.current = false;
    }
  }

  /** Brings a retired value back. A rule that would have no live target, a retired group or a retired material is told in words. */
  async function bringBack() {
    if (sending.current || !online) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ id: value.id, body: { active: true } });
    } catch (error) {
      const broken = brokenRulesOf(error);
      const retired = retiredOf(error);
      if (broken !== null) setProblem(bringBackBlockedText(value.name, broken));
      else if (retired?.code === "option_group_retired") setProblem(`${group.name} is retired, so ${value.name} can't come back. Bring ${group.name} back first.`);
      else if (retired?.code === "material_retired") setProblem("The material it picks is retired. Pick another material, save, then bring it back.");
      else setProblem(errorMessage(error));
    } finally {
      sending.current = false;
    }
  }

  const taken = refusal.taken;
  const nameProblem = taken ? takenText(taken) : (refusal.name ?? undefined);

  return (
    <>
      <SidePanel
        open
        width="narrow"
        label={value.name}
        onClose={requestClose}
        footer={
          canWrite ? (
            <>
              {value.active ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="pointer-coarse:h-11"
                  disabled={!online}
                  onClick={() => {
                    // The last refusal is cleared on opening, not on closing, so the dialog doesn't change while it fades out.
                    setRetireRefusal(null);
                    setRetireRules(null);
                    setRetiring(true);
                  }}
                >
                  Retire
                </Button>
              ) : (
                <Button type="button" variant="secondary" className="pointer-coarse:h-11" disabled={!online || busy} onClick={() => void bringBack()}>
                  Bring back
                </Button>
              )}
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
              <Button type="button" className="pointer-coarse:h-11" disabled={!online || busy || !changed} aria-busy={busy || undefined} onClick={() => void save()}>
                {busy ? "Saving…" : "Save"}
              </Button>
            </>
          ) : undefined
        }
      >
        <SidePanelHead>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-[17px] font-semibold [overflow-wrap:anywhere]">{value.name}</h2>
            <p className="text-caption text-ink-2 [overflow-wrap:anywhere]">{`${value.active ? "" : "Retired · "}A value of ${group.name}${group.active ? "" : " (retired)"}`}</p>
          </div>
        </SidePanelHead>
        <SidePanelBody className="flex flex-col gap-6 pt-4">
          {problem && <Alert>{problem}</Alert>}
          {refusal.message && <Alert>{refusal.message}</Alert>}

          {canWrite ? (
            // Locked while a Save is on its way, so nothing typed meanwhile is lost when the saved value comes back.
            <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4">
              <Field
                id={`${id}-name`}
                label="Name"
                error={nameProblem}
                after={
                  taken && (
                    <div>
                      <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" onClick={() => requestOpen(taken.id)}>
                        {openTakenLabel(taken)}
                      </Button>
                    </div>
                  )
                }
              >
                {(aria) => (
                  <Input
                    {...aria}
                    value={name}
                    maxLength={NAME_LIMIT}
                    autoComplete="off"
                    onChange={(event) => {
                      setName(event.target.value);
                      setJustSaved(false);
                      setRefusal((now) => ({ ...now, name: null, taken: null }));
                    }}
                  />
                )}
              </Field>
              <Field id={`${id}-material`} label="Picks material" error={refusal.material ?? undefined}>
                {(aria) => (
                  <MaterialSelect
                    {...aria}
                    value={material}
                    saved={value.material_id}
                    onChange={(next) => {
                      setMaterial(next);
                      setJustSaved(false);
                      setRefusal((now) => ({ ...now, material: null }));
                    }}
                  />
                )}
              </Field>
            </fieldset>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-2">Name</dt>
              <dd className="font-medium text-ink [overflow-wrap:anywhere]">{value.name}</dd>
              <dt className="text-ink-2">Picks material</dt>
              <dd className="text-ink [overflow-wrap:anywhere]">
                <MaterialName id={value.material_id} />
              </dd>
            </dl>
          )}

          <Rules value={value} groups={groups} rules={rules} canWrite={canWrite} canAdd={value.active && group.active} online={online} onAdd={(rule) => createRule.mutateAsync(rule).then(() => undefined)} />
          <OfferedBy value={value} />
        </SidePanelBody>
      </SidePanel>

      <DiscardDialog
        open={pending !== null}
        name={value.name}
        kind="value"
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
        name={value.name}
        kind="value"
        refusal={retireRefusal}
        rules={retireRules}
        blocking={["products"]}
        busy={update.isPending}
        onConfirm={() => void retire()}
        onClose={() => setRetiring(false)}
      />
    </>
  );
}

/** The value's rules, each with Remove, and Add rule. A rule is never edited: it is removed and added again. */
function Rules({
  value,
  groups,
  rules,
  canWrite,
  canAdd,
  online,
  onAdd,
}: {
  value: OptionValue;
  groups: OptionGroup[];
  rules: OptionRule[];
  canWrite: boolean;
  /** Whether a rule can be added: erp-api refuses one on a value that isn't live (it or its group is retired). */
  canAdd: boolean;
  online: boolean;
  onAdd: (body: CreateRuleBody) => Promise<void>;
}) {
  const remove = useDeleteRule();
  const [removing, setRemoving] = useState<OptionRule | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /** The question closes at once; the Remove button says it's on its way until erp-api answers. */
  async function removeIt(rule: OptionRule) {
    setRemoving(null);
    setProblem(null);
    try {
      await remove.mutateAsync(rule.id);
    } catch (error) {
      // A rule someone else already removed is gone either way, and the refreshed list shows it.
      if (!(isApiProblem(error) && error.status === 404)) setProblem(errorMessage(error));
    }
  }

  return (
    <section className="flex flex-col gap-2.5 border-t border-line pt-4">
      <SectionTitle>Rules</SectionTitle>
      {problem && <Alert>{problem}</Alert>}
      {rules.length === 0 ? (
        <p className="text-sm text-ink-2">No rules. Any choice can go with {value.name}.</p>
      ) : (
        <ul className="flex flex-col">
          {rules.map((rule) => (
            <li key={rule.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line py-2 text-sm last:border-b-0 pointer-coarse:min-h-11">
              <span className="min-w-0 flex-1 font-medium text-ink [overflow-wrap:anywhere]">{ruleText(rule)}</span>
              {canWrite && (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-9 px-3 pointer-coarse:h-11"
                  aria-label={`Remove the rule ${ruleText(rule)}`}
                  disabled={!online || remove.isPending}
                  onClick={() => setRemoving(rule)}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && canAdd && <AddRule value={value} groups={groups} rules={rules} onAdd={onAdd} />}
      <LeaveDialog
        open={removing !== null}
        title={`Remove the rule "${removing ? ruleText(removing) : ""}"?`}
        text="The rule goes. A rule isn't edited: add it again to bring it back."
        stay={() => setRemoving(null)}
        leave={() => {
          if (removing) void removeIt(removing);
        }}
        stayLabel="Keep it"
        leaveLabel="Remove"
      />
    </section>
  );
}

/** The products that offer the value, by name, each a link to its page (`/catalog/{id}`). */
function OfferedBy({ value }: { value: OptionValue }) {
  const products = value.used_by.products;
  return (
    <section className="flex flex-col gap-2.5 border-t border-line pt-4">
      <SectionTitle>Offered by</SectionTitle>
      {products.length === 0 ? (
        <p className="text-sm text-ink-2">No product offers it.</p>
      ) : (
        <ul className="flex flex-col">
          {products.map((product) => (
            <li key={product.id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line py-2 text-sm last:border-b-0">
              <Link href={`/catalog/${product.id}`} className="font-medium text-ink underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                {product.name}
              </Link>
              {!product.active && <span className="text-caption text-ink-2">Retired</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
