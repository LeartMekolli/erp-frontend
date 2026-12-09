"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type {
  CreateDefectBody,
  CreateStepTypeBody,
  DefectDetail,
  DefectListItem,
  NameTakenDefect,
  NameTakenStepType,
  ReplaceDefectBody,
  ReplaceStepTypeBody,
  SetStepsBody,
  StepTypeDetail,
  StepTypeListItem,
  WorkflowDetail,
  WorkflowSkill,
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
  /** One step type with every default; its own key, so the list reads above never match it. */
  stepType: (id: string) => ["workflows", "step-type", id] as const,
  /** One defect with its defaults. */
  defect: (id: string) => ["workflows", "defect", id] as const,
};

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** A step type as the list shows it, from the detail `POST` or `PATCH` answered with. */
export function listItemOf(detail: StepTypeDetail): StepTypeListItem {
  return {
    id: detail.id,
    key: detail.key,
    name: detail.name,
    priced: detail.priced,
    active: detail.active,
    description: detail.description,
    done_by: detail.done_by,
    checks_count: detail.checklist.length,
    defects_count: detail.defects.length,
    has_sop: detail.sop !== null,
    used_by: structuredClone(detail.used_by),
  };
}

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

/** One workflow with the steps of its current version (`null` before the first save). 404 for an unknown id. `enabled` is false to hold the read back until it is needed. */
export function useWorkflow(id: string, enabled = true) {
  return useQuery({
    enabled,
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
    queryFn: async (): Promise<StepTypeListItem[]> => {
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
  return useApiMutation<{ id: string; name?: string; active?: boolean }, StepTypeDetail>(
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

/** One defect with its usual settings. Disabled for `null` (no panel open). */
export function useDefect(id: string | null) {
  return useQuery({
    queryKey: workflowKeys.defect(id ?? ""),
    queryFn: async (): Promise<DefectDetail> => {
      const { data, error, response } = await api.GET("/workflow/defects/{id}", { params: { path: { id: id ?? "" } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    enabled: id !== null,
  });
}

/**
 * Replaces a defect's name and usual settings (`PUT`): what the body leaves out resets, so send the whole set. Rejects with
 * the problem: 400 with `errors[].path`, 404, 409 `name_taken` (with `defect`).
 */
export function useSaveDefect() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: ReplaceDefectBody }, DefectDetail>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PUT("/workflow/defects/{id}", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSettled: (detail) => {
        if (detail) client.setQueryData(workflowKeys.defect(detail.id), detail);
        return client.invalidateQueries({ queryKey: workflowKeys.all });
      },
    },
  );
}

/** What a new defect came to: `existed` when its name was already taken (in any case) and erp-api's own defect is the one to use. */
export type DefectResult = { defect: DefectDetail; existed: false } | { defect: NameTakenDefect; existed: true };

/**
 * Makes a defect from a name (erp-api makes its key). A 409 `name_taken` resolves to the defect that has the name
 * (`existed: true`); any other failure rejects with the problem. Either way the defect is put into the defects read.
 */
export function useCreateDefect() {
  const client = useQueryClient();
  return useApiMutation<CreateDefectBody, DefectResult>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/workflow/defects", { body, params: { header: idempotencyHeader(key) } });
      if (data) {
        // A new defect is used nowhere yet, and the answer carries no `used_by`.
        client.setQueryData<DefectListItem[]>(workflowKeys.defects, (defects) =>
          defects ? [...defects.filter((one) => one.id !== data.id), { ...data, used_by: { workflows: [], step_types: [] } }].sort(byName) : defects,
        );
        return { defect: data, existed: false };
      }
      const problem = problemFrom(error, response);
      // The 409 carries the defect without its defaults or usage, so the list keeps its own entry.
      if (problem.status === 409 && problem.code === "name_taken" && isDefect(problem.defect)) {
        return { defect: problem.defect, existed: true };
      }
      throw problem;
    },
    {
      onSettled: (result) => {
        // Only a created defect has its defaults to write; the 409 carries none.
        if (result && !result.existed) client.setQueryData(workflowKeys.defect(result.defect.id), result.defect);
        return client.invalidateQueries({ queryKey: workflowKeys.all });
      },
    },
  );
}

/** Renames a defect or turns it on or off; a used defect may be turned off. Rejects with the problem: 400, 404, 409 `name_taken` (with `defect`). */
export function useUpdateDefect() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; name?: string; active?: boolean }, DefectDetail>(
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
export type StepTypeResult = { stepType: StepTypeDetail; existed: false } | { stepType: NameTakenStepType; existed: true };

/** One step type with every usual setting. Disabled for `null` (no panel open). */
export function useStepType(id: string | null) {
  return useQuery({
    queryKey: workflowKeys.stepType(id ?? ""),
    queryFn: async (): Promise<StepTypeDetail> => {
      const { data, error, response } = await api.GET("/workflow/step-types/{id}", { params: { path: { id: id ?? "" } } });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    enabled: id !== null,
  });
}

/**
 * Reads one step type once, fresh, for Add step: its usual settings are copied into the workflow from this answer, so a
 * cached copy won't do. The answer is also written into the step type's detail read.
 */
export function useStepTypeDetail() {
  const client = useQueryClient();
  return useApiMutation<{ id: string }, StepTypeDetail>(async ({ id }) => {
    const { data, error, response } = await api.GET("/workflow/step-types/{id}", { params: { path: { id } } });
    if (!data) throw problemFrom(error, response);
    client.setQueryData(workflowKeys.stepType(id), data);
    return data;
  });
}

/**
 * Replaces a step type's name and every usual setting (`PUT`): what the body leaves out resets, so send the whole set.
 * Rejects with the problem: 400 with `errors[].path`, 404, 409 `name_taken` (with `step_type`).
 */
export function useSaveStepType() {
  const client = useQueryClient();
  return useApiMutation<{ id: string; body: ReplaceStepTypeBody }, StepTypeDetail>(
    async ({ id, body }, key) => {
      const { data, error, response } = await api.PUT("/workflow/step-types/{id}", {
        params: { path: { id }, header: idempotencyHeader(key) },
        body,
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    {
      onSettled: (detail) => {
        if (detail) client.setQueryData(workflowKeys.stepType(detail.id), detail);
        return client.invalidateQueries({ queryKey: workflowKeys.all });
      },
    },
  );
}

/** A short-lived download link for a step type's how-to document. Rejects with the problem: 404 for none, 409 until its upload is finished. */
export function useStepTypeSopLink(stepTypeId: string) {
  return useApiMutation<void, { url: string }>(async () => {
    const { data, error, response } = await api.GET("/workflow/step-types/{id}/sop", { params: { path: { id: stepTypeId } } });
    if (!data) throw problemFrom(error, response);
    return { url: data.url };
  });
}

/**
 * Makes a step type from a name and, if given, its usual settings; not priced yet. A 409 `name_taken` resolves to the step
 * type that has the name (`existed: true`); any other failure rejects with the problem. A created one is put into the
 * step types read.
 */
export function useCreateStepType() {
  const client = useQueryClient();
  return useApiMutation<CreateStepTypeBody, StepTypeResult>(
    async (body, key) => {
      const { data, error, response } = await api.POST("/workflow/step-types", { body, params: { header: idempotencyHeader(key) } });
      if (data) {
        // A created step type goes into both list reads, so they have it without another request.
        const item = listItemOf(data);
        const put = (types: StepTypeListItem[] | undefined) => (types ? [...types.filter((type) => type.id !== item.id), item].sort(byName) : types);
        client.setQueryData<StepTypeListItem[]>(workflowKeys.stepTypes, put);
        client.setQueryData<StepTypeListItem[]>(workflowKeys.stepTypeList, put);
        return { stepType: data, existed: false };
      }
      const problem = problemFrom(error, response);
      // The 409 carries the step type without its defaults or usage, so the lists keep their own entry.
      if (problem.status === 409 && problem.code === "name_taken" && isStepType(problem.step_type)) {
        return { stepType: problem.step_type, existed: true };
      }
      throw problem;
    },
    {
      onSettled: (result) => {
        // Only a created step type has its defaults to write; the 409 carries none.
        if (result && !result.existed) client.setQueryData(workflowKeys.stepType(result.stepType.id), result.stepType);
        return client.invalidateQueries({ queryKey: workflowKeys.all });
      },
    },
  );
}

function isStepType(value: unknown): value is NameTakenStepType {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" && typeof v.key === "string" && typeof v.name === "string" && typeof v.priced === "boolean" && typeof v.active === "boolean"
  );
}

function isDefect(value: unknown): value is NameTakenDefect {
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
