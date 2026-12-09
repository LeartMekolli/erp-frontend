"use client";

import { cn } from "cn";
import { Plus, TriangleAlert } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Field } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Cell, Head, plural } from "@/components/workflows/lists/list-tools";
import { errorMessage } from "@/lib/api/error-message";
import type { CreateValueBody, OptionGroup, OptionRule, OptionValue } from "@/lib/api/schema-types";
import { blockingRulesOf, brokenRulesOf, inUseOf, nameTakenOf, retiredOf } from "@/lib/catalog/conflicts";
import { useCreateValue, useUpdateGroup } from "@/lib/catalog/queries";
import { bringBackBlockedText, openTakenLabel, ruleText, takenText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";
import { useMediaQuery } from "@/lib/use-media-query";

import { RetireDialog } from "../retire-dialog";

import { MaterialName, MaterialSelect } from "./material-select";
import { NameDialog, type NameRefusal } from "./name-dialog";

/** The id of a group's panel on the page, so "Open it" can scroll to it and focus it. */
export const groupElementId = (groupId: string) => `option-group-${groupId}`;

export interface GroupPanelProps {
  group: OptionGroup;
  /** Every rule between values; each shows on the value it belongs to. */
  rules: OptionRule[];
  /** Without it there is no Rename, Retire, Bring back or Add value. */
  canWrite: boolean;
  /** The value whose panel is open, to mark its row. */
  openValueId: string | null;
  /** Opens a value's panel. */
  onOpenValue: (id: string) => void;
  /** Takes the person to another group (the one that has a name already): it may be retired, which the page then shows. */
  onOpenGroup: (id: string) => void;
}

/** "Offered by 3 products". */
const offeredBy = (count: number) => (count === 0 ? "Not offered by any product" : `Offered by ${plural(count, "product")}`);

/**
 * One option group as a white panel: its name and how many products offer it, Rename and Retire in the header, its values as
 * rows (Value, Picks material, Rules, Offered by), and Add value at the end. A retired group says "Retired" and offers Bring back.
 * From 640px the rows are columns; below that each is a stacked cell. It owns the dialogs and changes for its own group.
 */
export function GroupPanel({ group, rules, canWrite, openValueId, onOpenValue, onOpenGroup }: GroupPanelProps) {
  const headingId = useId();
  const online = useOnline();
  const update = useUpdateGroup();
  const sending = useRef(false);
  const [dialog, setDialog] = useState<"rename" | "value" | null>(null);
  const [refusal, setRefusal] = useState<NameRefusal | null>(null);
  const [retiring, setRetiring] = useState(false);
  const [retireRefusal, setRetireRefusal] = useState<Record<string, unknown> | null>(null);
  const [retireRules, setRetireRules] = useState<OptionRule[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /** Renames the group. A name another group has is told in the dialog, with the way to that group. */
  async function rename(name: string) {
    setRefusal(null);
    try {
      await update.mutateAsync({ id: group.id, body: { name } });
      setDialog(null);
    } catch (error) {
      const taken = nameTakenOf(error, "option_group");
      setRefusal(
        taken
          ? {
              text: takenText(taken),
              open: {
                label: openTakenLabel(taken),
                run: () => {
                  setDialog(null);
                  onOpenGroup(taken.id);
                },
              },
            }
          : { text: errorMessage(error) },
      );
    }
  }

  /** Retires the group. While a product offers it or a rule needs one of its values erp-api refuses, and the dialog says what. */
  async function retire() {
    if (sending.current || !online) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ id: group.id, body: { active: false } });
      setRetiring(false);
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

  async function bringBack() {
    if (sending.current || !online) return;
    sending.current = true;
    setProblem(null);
    try {
      await update.mutateAsync({ id: group.id, body: { active: true } });
    } catch (error) {
      const broken = brokenRulesOf(error);
      setProblem(broken !== null ? bringBackBlockedText(group.name, broken) : errorMessage(error));
    } finally {
      sending.current = false;
    }
  }

  return (
    <section
      id={groupElementId(group.id)}
      aria-labelledby={headingId}
      tabIndex={-1}
      className="flex flex-col rounded-[20px] bg-card p-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:p-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-1 pb-2">
        <h2 id={headingId} className={cn("min-w-0 text-[17px] font-semibold [overflow-wrap:anywhere]", !group.active && "text-ink-2")}>
          {group.name}
        </h2>
        {!group.active && <span className="text-caption font-medium text-ink-2">Retired</span>}
        <p className="text-caption text-ink-2">{offeredBy(group.used_by.products.length)}</p>
        {canWrite && (
          <div className="ml-auto flex items-center gap-1">
            {group.active ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-9 px-3 pointer-coarse:h-11"
                  aria-label={`Rename ${group.name}`}
                  disabled={!online}
                  onClick={() => {
                    setRefusal(null);
                    setDialog("rename");
                  }}
                >
                  Rename
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-9 px-3 pointer-coarse:h-11"
                  aria-label={`Retire ${group.name}`}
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
              </>
            ) : (
              <Button type="button" variant="secondary" className="h-9 px-3 pointer-coarse:h-11" aria-label={`Bring back ${group.name}`} disabled={!online || update.isPending} onClick={() => void bringBack()}>
                Bring back
              </Button>
            )}
          </div>
        )}
      </div>

      {problem && (
        <p role="alert" className="mx-1 mb-2 flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      )}

      {group.values.length === 0 ? (
        <p className="px-1 py-3 text-sm text-ink-2">No values yet. A value is one choice a customer can make.</p>
      ) : (
        <ValueRows group={group} rules={rules} openValueId={openValueId} onOpenValue={onOpenValue} />
      )}

      {canWrite && group.active && (
        <div className="px-1 pt-1 pb-1">
          <Button
            type="button"
            variant="ghost"
            className="h-9 px-3 pointer-coarse:h-11"
            aria-label={`Add value to ${group.name}`}
            disabled={!online}
            onClick={() => {
              setRefusal(null);
              setDialog("value");
            }}
          >
            <Plus aria-hidden />
            Add value
          </Button>
        </div>
      )}

      {dialog === "rename" && (
        <NameDialog title={`Rename ${group.name}`} label="Name" initial={group.name} submit="Save" refusal={refusal} onSubmit={rename} onClose={() => setDialog(null)} />
      )}
      {dialog === "value" && <AddValueDialog group={group} refusal={refusal} setRefusal={setRefusal} onClose={() => setDialog(null)} onOpenValue={onOpenValue} />}
      <RetireDialog
        open={retiring}
        name={group.name}
        kind="option group"
        refusal={retireRefusal}
        rules={retireRules}
        blocking={["products"]}
        busy={update.isPending}
        onConfirm={() => void retire()}
        onClose={() => setRetiring(false)}
      />
    </section>
  );
}

/** Add value: a name and, if wanted, the material it picks. A name the group already has is told with the way to that value. */
function AddValueDialog({
  group,
  refusal,
  setRefusal,
  onClose,
  onOpenValue,
}: {
  group: OptionGroup;
  refusal: NameRefusal | null;
  setRefusal: (refusal: NameRefusal | null) => void;
  onClose: () => void;
  onOpenValue: (id: string) => void;
}) {
  const id = useId();
  const create = useCreateValue();
  const [material, setMaterial] = useState("");

  async function add(name: string) {
    setRefusal(null);
    const body: CreateValueBody = { name, ...(material !== "" ? { material_id: material } : {}) };
    try {
      await create.mutateAsync({ groupId: group.id, body });
      onClose();
    } catch (error) {
      const taken = nameTakenOf(error, "option_value");
      const retired = retiredOf(error);
      setRefusal(
        taken
          ? {
              text: takenText(taken),
              open: {
                label: openTakenLabel(taken),
                run: () => {
                  onClose();
                  onOpenValue(taken.id);
                },
              },
            }
          : { text: retired?.code === "material_retired" ? "That material is retired. Pick another one." : errorMessage(error) },
      );
    }
  }

  return (
    <NameDialog
      title={`Add a value to ${group.name}`}
      label="Name"
      initial=""
      submit="Add value"
      refusal={refusal}
      extra={
        <Field id={`${id}-material`} label="Picks material (optional)" hint="Choosing this value then picks that material for the product.">
          {(aria) => <MaterialSelect {...aria} value={material} onChange={setMaterial} />}
        </Field>
      }
      onSubmit={add}
      onClose={onClose}
    />
  );
}

/** The values as rows: name, material, rules as soft chips and how many products offer each. */
function ValueRows({ group, rules, openValueId, onOpenValue }: { group: OptionGroup; rules: OptionRule[]; openValueId: string | null; onOpenValue: (id: string) => void }) {
  const tablet = useMediaQuery("(min-width: 640px)");
  return (
    <table className="w-full border-collapse text-sm">
      <thead className="max-sm:sr-only">
        <tr>
          <Head className="sm:w-[24%]">Value</Head>
          {tablet && <Head className="sm:w-[22%]">Picks material</Head>}
          {tablet && <Head>Rules</Head>}
          {tablet && <Head className="sm:w-[16%]">Offered by</Head>}
        </tr>
      </thead>
      <tbody>
        {group.values.map((value) => (
          <ValueRow key={value.id} value={value} rules={rules.filter((rule) => rule.value_id === value.id)} open={value.id === openValueId} tablet={tablet} onOpen={() => onOpenValue(value.id)} />
        ))}
      </tbody>
    </table>
  );
}

function ValueRow({ value, rules, open, tablet, onOpen }: { value: OptionValue; rules: OptionRule[]; open: boolean; tablet: boolean; onOpen: () => void }) {
  const count = value.used_by.products.length;
  const chips =
    rules.length === 0 ? (
      <span className="text-ink-2">None</span>
    ) : (
      <span className="flex flex-wrap gap-1.5">
        {rules.map((rule) => (
          <span key={rule.id} className="rounded-full bg-panel-soft px-2.5 py-0.5 text-caption font-medium text-ink [overflow-wrap:anywhere]">
            {ruleText(rule)}
          </span>
        ))}
      </span>
    );
  return (
    <tr
      onClick={(event) => {
        // The name's button handles its own click.
        if (!(event.target as HTMLElement).closest("button")) onOpen();
      }}
      className={cn("cursor-pointer hover:bg-panel-soft has-[button[data-value-name]:focus-visible]:bg-panel-soft has-[button[data-value-name]:focus-visible]:shadow-[inset_3px_0_0_var(--color-violet)]", open && "bg-panel-soft")}
    >
      {/* `w-full max-w-0` on a phone gives the stacked cell only the width left over, so a long name wraps, not widens the table. */}
      <Cell className="w-full max-w-0 sm:w-[24%] sm:max-w-none">
        <div className="flex min-w-0 flex-col gap-0.5 pointer-coarse:min-h-11 pointer-coarse:justify-center">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <button
              type="button"
              data-value-name
              aria-current={open ? "true" : undefined}
              onClick={onOpen}
              className={cn("self-start text-left font-semibold outline-none [overflow-wrap:anywhere] hover:underline", value.active ? "text-ink" : "text-ink-2")}
            >
              {value.name}
            </button>
            {!value.active && <span className="text-caption font-medium text-ink-2">Retired</span>}
          </div>
          {!tablet && (
            <>
              <span className="text-caption text-ink-2">
                Picks <MaterialName id={value.material_id} />
              </span>
              <span className="text-caption text-ink">{chips}</span>
              <span className="text-caption text-ink-2">{offeredBy(count)}</span>
            </>
          )}
        </div>
      </Cell>
      {tablet && (
        <Cell className="text-ink [overflow-wrap:anywhere]">
          <MaterialName id={value.material_id} />
        </Cell>
      )}
      {tablet && <Cell>{chips}</Cell>}
      {tablet && <Cell className="text-ink">{count === 0 ? "None" : plural(count, "product")}</Cell>}
    </tr>
  );
}
