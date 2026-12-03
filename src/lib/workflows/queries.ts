"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type {
  CreatedDefect,
  DefectListItem,
  SetStepsBody,
  StepTypeListItem,
  WorkflowDetail,
  WorkflowSkill,
  WorkflowStepType,
  WorkflowSummary,
  WorkflowVersion,
} from "@/lib/api/schema-types";
import { useApiMutation } from "@/lib/query/use-api-mutation";

export const workflowKeys = {
  all: ["workflows"] as const,
  list: ["workflows", "list"] as const,
  one: (id: string) => ["workflows", id] as const,
  /** Turned-off step types left out: what the Add step picker reads. */
  stepTypes: ["workflows", "step-types"] as const,
  /** Every step type, turned-off ones too, each with where it is used. */
  stepTypeList: ["workflows", "step-types", "all"] as const,
  defects: ["workflows", "defects"] as const,
  skills: ["workflows", "skills"] as const,
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Every workflow, by name (erp-api sorts by key). Needs `workflow.read`. */
export function useWorkflows() {
  return useQuery({
    queryKey: workflowKeys.list,
    queryFn: async (): Promise<WorkflowSummary[]> => {
      const { data, error, response } = await api.GET("/workflow/workflows");
      if (!data) throw problemFrom(error, response);
      return [...data.data].sort(byName);
    },
  });
}

/** One workflow with the steps of its current version (`null` before the first save). 404 for an unknown id. */
export function useWorkflow(id: string) {
  return useQuery({
    queryKey: workflowKeys.one(id),
    queryFn: async (): Promise<WorkflowDetail> => {
      const { data, error, response } = await api.GET("/workflow/workflows/{id}", { params: { path: { id } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
  });
}

/** Every step type, by name. `enabled` is false until the Add step dialog opens or for someone without `workflow.read`. */
export function useStepTypes(enabled: boolean) {
  return useQuery({
    queryKey: workflowKeys.stepTypes,
    queryFn: async (): Promise<WorkflowStepType[]> => {
      const { data, error, response } = await api.GET("/workflow/step-types", { params: { query: { include_inactive: "false" } } });
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
  });
}

/**
 * Every step type with turned-off ones, by name, each with where it is used. For the Steps tab. `enabled` is false to
 * only read what the tab has already loaded (its count in the tab's title), without asking erp-api.
 */
export function useStepTypeList(enabled = true) {
  return useQuery({
    queryKey: workflowKeys.stepTypeList,
    queryFn: async (): Promise<StepTypeListItem[]> => {
      const { data, error, response } = await api.GET("/workflow/step-types", { params: { query: { include_inactive: "true" } } });
      if (!data) throw problemFrom(error, response);
      return [...data.data].sort(byName);
    },
    enabled,
  });
}

/**
 * Renames a step type or turns it on or off. Rejects with the problem: 400, 404, 409 `name_taken` (with `step_type`) and
 * 409 `in_use` (with `used_by`) for turning off a step type that is used.
 */
export function useUpdateStepType() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; name?: string; active?: boolean }, WorkflowStepType>(
    async ({ id, ...body }, key) => {
      const { data, error, response } = await api.PATCH("/workflow/step-types/{id}", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: workflowKeys.all }) },
  );
}

/** Every defect, turned-off ones too, by name, each with the steps that use it. `enabled` is false until someone needs them. */
export function useDefects(enabled = true) {
  return useQuery({
    queryKey: workflowKeys.defects,
    queryFn: async (): Promise<DefectListItem[]> => {
      const { data, error, response } = await api.GET("/workflow/defects");
      if (!data) throw problemFrom(error, response);
      return [...data.data].sort(byName);
    },
    enabled,
  });
}

/** What a new defect came to: `existed` when its name was already taken (in any case) and erp-api's own defect is the one to use. */
export interface DefectResult {
  defect: CreatedDefect;
  existed: boolean;
}

/**
 * Makes a defect from a name (erp-api makes its key). A 409 `name_taken` resolves to the defect that has the name
 * (`existed: true`); any other failure rejects with the problem. Either way the defect is put into the defects read.
 */
export function useCreateDefect() {
  const client = useQueryClient();
  return useApiMutation<{ name: string }, DefectResult>(async ({ name }, key) => {
    const { data, error, response } = await api.POST("/workflow/defects", { body: { name }, params: { header: idempotencyHeader(key) } });
    // A new defect is used nowhere yet, and neither answer carries `used_by`.
    const keep = (defect: CreatedDefect) =>
      client.setQueryData<DefectListItem[]>(workflowKeys.defects, (defects) =>
        defects ? [...defects.filter((one) => one.id !== defect.id), { ...defect, used_by: defects.find((one) => one.id === defect.id)?.used_by ?? { workflows: [] } }].sort(byName) : defects,
      );
    if (data) {
      keep(data);
      return { defect: data, existed: false };
    }
    const problem = problemFrom(error, response);
    if (problem.status === 409 && problem.code === "name_taken" && isDefect(problem.defect)) {
      keep(problem.defect);
      return { defect: problem.defect, existed: true };
    }
    throw problem;
  });
}

/** Renames a defect or turns it on or off; a used defect may be turned off. Rejects with the problem: 400, 404, 409 `name_taken` (with `defect`). */
export function useUpdateDefect() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; name?: string; active?: boolean }, CreatedDefect>(
    async ({ id, ...body }, key) => {
      const { data, error, response } = await api.PATCH("/workflow/defects/{id}", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: workflowKeys.all }) },
  );
}

/** Every skill a step may require, archived ones too, by name. `enabled` is false for someone without `workflow.read`. */
export function useWorkflowSkills(enabled: boolean) {
  return useQuery({
    queryKey: workflowKeys.skills,
    queryFn: async (): Promise<WorkflowSkill[]> => {
      const { data, error, response } = await api.GET("/workflow/skills");
      if (!data) throw problemFrom(error, response);
      return [...data.data].sort(byName);
    },
    enabled,
  });
}

/**
 * A short-lived download link for a step's how-to document in the workflow's current version. Rejects with the problem:
 * 404 for a step without one, 409 until its upload is finished.
 */
export function useSopLink(workflowId: string) {
  return useApiMutation<{ stepKey: string }, { url: string }>(async ({ stepKey }) => {
    const { data, error, response } = await api.GET("/workflow/workflows/{id}/steps/{key}/sop", { params: { path: { id: workflowId, key: stepKey } } });
    if (!data) throw problemFrom(error, response);
    return { url: data.url };
  });
}

/** Makes a workflow with no steps yet (`POST /workflow/workflows`; erp-api makes the key). Failures: 400 on `name`, 409. */
export function useCreateWorkflow() {
  const client = useQueryClient();
  return useApiMutation<{ name: string }, WorkflowSummary>(
    async ({ name }, key) => {
      const { data, error, response } = await api.POST("/workflow/workflows", { body: { name }, params: { header: idempotencyHeader(key) } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: workflowKeys.all }) },
  );
}

/** Renames a workflow; its key stays. Failures: 400 on `name`, 404. */
export function useRenameWorkflow(id: string) {
  const client = useQueryClient();
  return useApiMutation<{ name: string }, WorkflowSummary>(
    async ({ name }) => {
      const { data, error, response } = await api.PATCH("/workflow/workflows/{id}", { params: { path: { id } }, body: { name } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => client.invalidateQueries({ queryKey: workflowKeys.all }) },
  );
}

/** What a new step type came to: `existed` when its name was already taken (in any case) and erp-api's own step type is the one to use. */
export interface StepTypeResult {
  stepType: WorkflowStepType;
  existed: boolean;
}

/**
 * Makes a step type from a name, not priced yet. A 409 `name_taken` resolves to the step type that has the name
 * (`existed: true`); any other failure rejects with the problem. A created one is put into the step types read.
 */
export function useCreateStepType() {
  const client = useQueryClient();
  return useApiMutation<{ name: string }, StepTypeResult>(
    async ({ name }, key) => {
      const { data, error, response } = await api.POST("/workflow/step-types", { body: { name }, params: { header: idempotencyHeader(key) } });
      // Either way the step type is put into the list read, so the list has it without another request.
      const keep = (stepType: WorkflowStepType) =>
        client.setQueryData<WorkflowStepType[]>(workflowKeys.stepTypes, (types) => (types ? [...types.filter((type) => type.id !== stepType.id), stepType].sort(byName) : types));
      if (data) {
        keep(data);
        // A new step type is used nowhere yet, and the answer carries no `used_by`: the Steps tab's list has it as it is.
        client.setQueryData<StepTypeListItem[]>(workflowKeys.stepTypeList, (types) =>
          types ? [...types.filter((type) => type.id !== data.id), { ...data, used_by: { workflows: [], products: [], categories: [], option_values: [] } }].sort(byName) : types,
        );
        return { stepType: data, existed: false };
      }
      const problem = problemFrom(error, response);
      if (problem.status === 409 && problem.code === "name_taken" && isStepType(problem.step_type)) {
        keep(problem.step_type);
        return { stepType: problem.step_type, existed: true };
      }
      throw problem;
    },
  );
}

function isStepType(value: unknown): value is WorkflowStepType {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" && typeof v.key === "string" && typeof v.name === "string" && typeof v.priced === "boolean" && typeof v.active === "boolean"
  );
}

function isDefect(value: unknown): value is CreatedDefect {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === "string" && typeof v.key === "string" && typeof v.name === "string" && typeof v.active === "boolean";
}

/**
 * Saves the steps as the workflow's next version (`PUT /workflow/workflows/:id/steps`). Rejects with the problem:
 * 400 with `errors[].path` like `steps.4.rework_targets.0`, 404, or 409 `version_changed` (with `current_version`).
 * Production's lists read again too, since they show workflows and versions.
 */
export function useSaveSteps(id: string) {
  const client = useQueryClient();
  return useApiMutation<SetStepsBody, WorkflowVersion>(
    async (body, key) => {
      const { data, error, response } = await api.PUT("/workflow/workflows/{id}/steps", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: workflowKeys.all }), client.invalidateQueries({ queryKey: ["production"] })]) },
  );
}
