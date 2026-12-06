"use client";

import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { StepTypeDetail, StepTypeListItem } from "@/lib/api/schema-types";
import type { DefaultDefect, StepDefaults } from "@/lib/workflows/defaults";
import type { SectionKey } from "@/lib/workflows/rules";
import { useDefects, useStepTypeList, useWorkflowSkills } from "@/lib/workflows/queries";
import { checkText, customerText, evidenceText, minutesText, samplingText, skillText } from "@/lib/workflows/words";

import { Line, Lines } from "../workflows/step-panel";
import { ChecksForm } from "../workflows/sections/checks-form";
import { CustomerForm, isUnsaved } from "../workflows/sections/customer-form";
import { EvidenceForm } from "../workflows/sections/evidence-form";
import type { SectionFrame } from "../workflows/sections/section";
import { SkillForm } from "../workflows/sections/skill-form";

import { DefaultsDefectsForm } from "./defaults-defects-form";
import { StepTypeSopLink } from "./step-type-sop-link";

export interface StepSectionsProps {
  state: StepDefaults;
  /** A section's Done: the part of the rules it owns replaces that part, and the rest stays. */
  onRules: (patch: Partial<StepDefaults["rules"]>) => void;
  onDefects: (defects: DefaultDefect[]) => void;
  /** The section whose form is open, if any. While one is, the rest wait. */
  open: SectionKey | null;
  onOpen: (section: SectionKey | null) => void;
  /** Without it there is no Edit and no Upload. */
  canWrite: boolean;
  /** What erp-api refused, by the section it belongs to. */
  errors: Map<SectionKey, string[]>;
  /** The saved step type the panel opened (its checks keep their keys), or null for a new one. */
  saved: StepTypeDetail | null;
  /** The step type the how-to belongs to; null for a new one, which has nowhere to keep it yet. */
  stepTypeId: string | null;
}

const NONE = <p className="text-sm text-ink-2">None</p>;

/** What a step type's usual defect does, in words: where a rework goes back to is named from the step types. */
function outcomeText(row: DefaultDefect, stepTypes: StepTypeListItem[]): string {
  if (row.outcome === "scrap") return "Scrap";
  if (row.outcome === "continue") return "Continue";
  if (row.rework_to_step_type_id === null) return "Rework: back to this step";
  const target = stepTypes.find((one) => one.id === row.rework_to_step_type_id);
  if (!target) return "Rework: back to a step that’s no longer listed";
  return `Rework: back to ${target.name}${target.active ? "" : " (off)"}`;
}

/** The five sections of a step's usual settings: Checks, Defects, Photos and sampling, Who may do it, Customer and timing. */
export function StepSections({ state, onRules, onDefects, open, onOpen, canWrite, errors, saved, stepTypeId }: StepSectionsProps) {
  const skillList = useWorkflowSkills(true);
  const defectList = useDefects();
  const stepTypeList = useStepTypeList();
  const skills = new Map((skillList.data ?? []).map((skill) => [skill.id, skill] as const));
  const defects = defectList.data ?? [];
  const stepTypes = stepTypeList.data ?? [];
  const { rules } = state;
  const partner = state.doneBy === "partner";
  const close = () => onOpen(null);
  const done = (patch: Partial<StepDefaults["rules"]>) => {
    onRules(patch);
    onOpen(null);
  };

  function frame(section: SectionKey, read: ReactNode): SectionFrame {
    return {
      editing: open === section,
      // A partner step's people are the partner's: Who may do it has nothing to edit there.
      canEdit: canWrite && (section !== "skill" || !partner),
      quiet: open !== null && open !== section,
      errors: errors.get(section) ?? [],
      onEdit: () => onOpen(section),
      read,
    };
  }

  const savedKeys = new Set(
    (saved?.checklist ?? []).flatMap((item) => [item.key, ...(item.kind === "choice" ? item.options.map((option) => `${item.key}.${option.key}`) : [])]),
  );
  const skill = rules.required_skill_id === null ? undefined : skills.get(rules.required_skill_id);
  const skillOff = !partner && rules.required_skill_id !== null && (skill === undefined ? skills.size > 0 : skill.archived);
  const sampling = samplingText(rules.sampling);
  const sop = rules.sop;

  return (
    <div className="flex flex-col gap-5">
      <ChecksForm
        frame={frame(
          "checks",
          rules.checklist.length === 0 ? (
            NONE
          ) : (
            <Lines>
              {rules.checklist.map((item) => (
                <Line key={item.key} label={item.label} text={checkText(item)} />
              ))}
            </Lines>
          ),
        )}
        value={{ checklist: rules.checklist }}
        savedKeys={savedKeys}
        onDone={done}
        onCancel={close}
      />
      <DefaultsDefectsForm
        frame={frame(
          "failing",
          state.defects.length === 0 ? (
            NONE
          ) : (
            <Lines>
              {state.defects.map((row) => {
                const listed = defects.find((one) => one.id === row.defect_id);
                return (
                  <Line
                    key={row.defect_id}
                    label={listed?.name ?? row.name}
                    text={
                      <>
                        {outcomeText(row, stepTypes)}
                        {listed?.active === false && <span className="block font-medium text-ink">Off</span>}
                      </>
                    }
                  />
                );
              })}
            </Lines>
          ),
        )}
        value={state.defects}
        defects={defects}
        stepTypes={stepTypes}
        stepTypeId={stepTypeId}
        onDone={(next) => {
          onDefects(next);
          onOpen(null);
        }}
        onCancel={close}
      />
      <EvidenceForm
        frame={frame(
          "evidence",
          <Lines>
            <Line label="To pass" text={evidenceText(rules.pass)} />
            <Line label="To fail" text={evidenceText(rules.fail)} />
            {sampling && <Line label="Checked" text={sampling} />}
          </Lines>,
        )}
        value={{ pass: rules.pass, fail: rules.fail, sampling: rules.sampling }}
        onDone={done}
        onCancel={close}
      />
      <SkillForm
        frame={frame(
          "skill",
          partner ? (
            <p className="text-sm text-ink-2">A partner’s own team does this step.</p>
          ) : skillOff ? (
            <p className="flex items-start gap-2 rounded-xl bg-collect/15 px-3 py-2 text-sm text-warn [overflow-wrap:anywhere]">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {skillText(rules.required_skill_id, skills)}
            </p>
          ) : (
            <p className="text-sm text-ink-2">{skillText(rules.required_skill_id, skills)}</p>
          ),
        )}
        value={{ required_skill_id: rules.required_skill_id }}
        skills={[...skills.values()]}
        partner={partner}
        onDone={done}
        onCancel={close}
      />
      <CustomerForm
        frame={frame(
          "customer",
          <Lines>
            <Line label="Customers see" text={customerText(rules.customer)} />
            <Line label="Takes about" text={minutesText(rules.expected_minutes)} />
            <Line
              label="How-to (SOP)"
              text={
                sop === null ? (
                  "None"
                ) : isUnsaved(sop) || stepTypeId === null ? (
                  <>
                    {sop.name}
                    {isUnsaved(sop) && <span className="block">Saved with Save</span>}
                  </>
                ) : (
                  <StepTypeSopLink stepTypeId={stepTypeId} name={sop.name} />
                )
              }
            />
          </Lines>,
        )}
        value={{ customer: rules.customer, expected_minutes: rules.expected_minutes, sop: rules.sop }}
        stepName={state.name.trim() === "" ? "This step" : state.name.trim()}
        sop={{
          target: stepTypeId === null || !canWrite ? null : { area: "step-type-sop", stepTypeId },
          unsavedText: "Saved with Save",
          link: (name) => (stepTypeId === null ? <span className="font-medium text-ink [overflow-wrap:anywhere]">{name}</span> : <StepTypeSopLink stepTypeId={stepTypeId} name={name} />),
        }}
        onDone={done}
        onCancel={close}
      />
    </div>
  );
}
