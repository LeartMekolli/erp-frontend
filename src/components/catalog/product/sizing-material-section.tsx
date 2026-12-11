"use client";

import { Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Field } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { Product, UpdateProductBody } from "@/lib/api/schema-types";
import { inUseAssembliesOf, retiredOf } from "@/lib/catalog/conflicts";
import { sizingBody, sizingDraftOf, sizingProblems, type FormProblems, type SizingDraft } from "@/lib/catalog/product-form";
import { useUpdateProduct } from "@/lib/catalog/queries";
import { sizingText, strandedPartsText } from "@/lib/catalog/words";
import { useOnline } from "@/lib/query/use-online";

import { Choice } from "../choice";
import { useMaterialChoices } from "../options/material-select";

import { Fact, Facts, Section, useSectionDraft, useSectionEdit } from "./section";

const TITLE = "Sizing and material";
const MAX_SIZES = 20;

/** What the form holds: how the product is sized, and whether one material is always used (`id` is its material, "" until picked). */
interface Draft {
  sizing: SizingDraft;
  material: { one: boolean; id: string };
}

const draftOf = (product: Product): Draft => ({
  sizing: sizingDraftOf(product.sizing),
  material: { one: product.material_id !== null, id: product.material_id ?? "" },
});

/** What the last Save said: whether it was pressed (so the form's own checks show), erp-api's problems by field, and a sentence for the rest. */
interface Feedback {
  attempted: boolean;
  server: FormProblems;
  general: string | null;
}

const NONE: Feedback = { attempted: false, server: {}, general: null };

/**
 * erp-api's refusal of a save, by field: `sizing.max` is the form's `max`, `material_id` the material. A 409 `in_use` names the
 * assemblies whose parts no longer fit the sizing. Anything else is a sentence.
 */
function feedbackOf(error: unknown, productName: string): Feedback {
  const server: FormProblems = {};
  const assemblies = inUseAssembliesOf(error);
  if (assemblies !== null) return { attempted: true, server, general: strandedPartsText(productName, assemblies.map((one) => one.name)) };
  const rest: string[] = [];
  if (isApiProblem(error) && error.errors?.length) {
    for (const item of error.errors) {
      if (item.path === "sizing") server.sizing = item.message;
      else if (item.path.startsWith("sizing.")) server[item.path.slice("sizing.".length)] = item.message;
      else if (item.path === "material_id") server.material_id = item.message;
      else rest.push(item.message);
    }
    return { attempted: true, server, general: rest.length > 0 ? rest.join(" ") : null };
  }
  if (retiredOf(error)?.path === "material_id") return { attempted: true, server: { material_id: "This material is retired. Pick another." }, general: null };
  return { attempted: true, server, general: errorMessage(error) };
}

/**
 * Sizing and material: how a customer can size the product and which material it is made of. At rest it reads; Edit changes both
 * with one save, sending only what changed. Not shown for a product made of parts, which takes both from its parts.
 */
export function SizingMaterialSection({ product, canWrite }: { product: Product; canWrite: boolean }) {
  const edit = useSectionEdit("sizing", TITLE);
  const draft = useSectionDraft(draftOf(product), edit.editing);
  const update = useUpdateProduct();
  const online = useOnline();
  const sending = useRef(false);
  const [feedback, setFeedback] = useState(NONE);
  if (!edit.editing && feedback !== NONE) setFeedback(NONE);

  const saved = draftOf(product);
  const now = draft.value;
  const problems: FormProblems = {
    ...(feedback.attempted ? sizingProblems(now.sizing) : {}),
    ...(feedback.attempted && now.material.one && now.material.id === "" ? { material_id: "Pick a material." } : {}),
    ...feedback.server,
  };

  function change(next: (current: Draft) => Draft) {
    draft.update(next);
    setFeedback((last) => ({ ...last, server: {}, general: null }));
  }

  async function save() {
    if (sending.current || !online) return;
    const failed = { ...sizingProblems(now.sizing), ...(now.material.one && now.material.id === "" ? { material_id: "Pick a material." } : {}) };
    setFeedback({ attempted: true, server: {}, general: null });
    if (Object.keys(failed).length > 0) return;
    const body: UpdateProductBody = {};
    if (JSON.stringify(now.sizing) !== JSON.stringify(saved.sizing)) body.sizing = sizingBody(now.sizing);
    const materialId = now.material.one ? now.material.id : null;
    if (materialId !== product.material_id) body.material_id = materialId;
    if (Object.keys(body).length === 0) {
      edit.close();
      return;
    }
    sending.current = true;
    try {
      await update.mutateAsync({ id: product.id, body });
      edit.close();
    } catch (error) {
      setFeedback(feedbackOf(error, product.name));
    } finally {
      sending.current = false;
    }
  }

  return (
    <Section
      title={TITLE}
      edit={edit}
      canEdit={canWrite}
      dirty={draft.changed}
      canSave={draft.changed}
      saving={update.isPending}
      error={feedback.general}
      onSave={save}
      form={<SizingForm product={product} draft={now} problems={problems} onChange={change} />}
    >
      <Facts>
        <Fact label="Sizes">{sizingText(product.sizing)}</Fact>
        <Fact label="Material">{product.material ? `Always ${product.material.name}` : "Chosen with the Material option"}</Fact>
      </Facts>
    </Section>
  );
}

const withMode = (mode: SizingDraft["mode"]): SizingDraft =>
  mode === "none" ? { mode } : mode === "range" ? { mode, min: "", max: "" } : { mode, sizes: [{ key: "", name: "", scale: "1" }] };

function SizingForm({
  product,
  draft,
  problems,
  onChange,
}: {
  product: Product;
  draft: Draft;
  problems: FormProblems;
  onChange: (next: (current: Draft) => Draft) => void;
}) {
  const id = useId();
  const { sizing, material } = draft;
  const materialChoices = useMaterialChoices(product.material_id);
  const setSizing = (next: SizingDraft) => onChange((current) => ({ ...current, sizing: next }));
  const setSize = (at: number, patch: Partial<{ name: string; scale: string }>) =>
    onChange((current) =>
      current.sizing.mode === "named"
        ? { ...current, sizing: { mode: "named", sizes: current.sizing.sizes.map((size, index) => (index === at ? { ...size, ...patch } : size)) } }
        : current,
    );

  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-caption font-medium text-ink">Sizing</legend>
        <Choice name={`${id}-sizing`} checked={sizing.mode === "none"} label="Not sized" line="Customers get the model as it is." onChange={() => setSizing(withMode("none"))} />
        <Choice name={`${id}-sizing`} checked={sizing.mode === "range"} label="A range" line="Customers pick any scale between two limits." onChange={() => sizing.mode !== "range" && setSizing(withMode("range"))} />
        <Choice name={`${id}-sizing`} checked={sizing.mode === "named"} label="Named sizes" line="Customers pick one of a few sizes, such as S, M and L." onChange={() => sizing.mode !== "named" && setSizing(withMode("named"))} />
        {problems.sizing && <p className="text-caption text-late">{problems.sizing}</p>}
      </fieldset>

      {sizing.mode === "range" && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
          <Field id={`${id}-min`} label="From" hint="The smallest scale, such as 0.5." error={problems.min}>
            {(aria) => (
              <Input {...aria} value={sizing.min} inputMode="decimal" autoComplete="off" onChange={(event) => setSizing({ ...sizing, min: event.target.value })} />
            )}
          </Field>
          <Field id={`${id}-max`} label="To" hint="The largest scale, such as 2." error={problems.max}>
            {(aria) => (
              <Input {...aria} value={sizing.max} inputMode="decimal" autoComplete="off" onChange={(event) => setSizing({ ...sizing, max: event.target.value })} />
            )}
          </Field>
        </div>
      )}

      {sizing.mode === "named" && (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-3">
            {sizing.sizes.map((size, index) => (
              // Rows have no id of their own and are only added and removed at the end or by position, so the position is their key.
              <li key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
                <Field id={`${id}-name-${index}`} label="Size name" error={problems[`sizes.${index}.name`]}>
                  {(aria) => <Input {...aria} value={size.name} autoComplete="off" placeholder="Small" onChange={(event) => setSize(index, { name: event.target.value })} />}
                </Field>
                <Field id={`${id}-scale-${index}`} label="Scale" error={problems[`sizes.${index}.scale`]}>
                  {(aria) => <Input {...aria} value={size.scale} inputMode="decimal" autoComplete="off" onChange={(event) => setSize(index, { scale: event.target.value })} />}
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="mt-[26px]"
                  aria-label={`Remove size ${size.name.trim() || index + 1}`}
                  onClick={() => setSizing({ mode: "named", sizes: sizing.sizes.filter((_, at) => at !== index) })}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          {problems.sizes && <p className="text-caption text-late">{problems.sizes}</p>}
          <Button
            type="button"
            variant="secondary"
            className="h-9 self-start px-3 pointer-coarse:h-11"
            disabled={sizing.sizes.length >= MAX_SIZES}
            onClick={() => setSizing({ mode: "named", sizes: [...sizing.sizes, { key: "", name: "", scale: "1" }] })}
          >
            <Plus aria-hidden />
            Add size
          </Button>
        </div>
      )}

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-caption font-medium text-ink">Material</legend>
        <Choice
          name={`${id}-material`}
          checked={material.one}
          label="Always one material"
          line="Every order of this product is made of it."
          onChange={() => onChange((current) => ({ ...current, material: { ...current.material, one: true } }))}
        />
        {material.one && (
          <Field id={`${id}-material-pick`} label="Material" error={problems.material_id}>
            {(aria) => (
              <MaterialSelectField
                {...aria}
                value={material.id}
                choices={materialChoices.choices}
                loading={materialChoices.loading}
                onChange={(next) => onChange((current) => ({ ...current, material: { one: true, id: next } }))}
              />
            )}
          </Field>
        )}
        <Choice
          name={`${id}-material`}
          checked={!material.one}
          label="Chosen with an option"
          line="The customer picks it with a Material option."
          onChange={() => onChange((current) => ({ ...current, material: { one: false, id: "" } }))}
        />
      </fieldset>
    </>
  );
}

/** The picker of the one material: only real materials, no "No material" entry as the value picker has. */
function MaterialSelectField({
  value,
  choices,
  loading,
  onChange,
  ...aria
}: {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
  value: string;
  choices: { id: string; label: string }[];
  loading: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <NativeSelect {...aria} className="pointer-coarse:h-11" value={value} disabled={loading} onChange={(event) => onChange(event.target.value)}>
      <option value="">{loading ? "Loading…" : "Pick a material"}</option>
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.label}
        </option>
      ))}
    </NativeSelect>
  );
}
