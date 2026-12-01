"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api/client";
import { idempotencyHeader } from "@/lib/api/idempotency";
import { problemFrom } from "@/lib/api/problem";
import type { SetStepsBody, WorkflowDetail, WorkflowStepType, WorkflowSummary, WorkflowVersion } from "@/lib/api/schema-types";
import { useApiMutation } from "@/lib/query/use-api-mutation";

export const workflowKeys = {
  all: ["workflows"] as const,
  list: ["workflows", "list"] as const,
  one: (id: string) => ["workflows", id] as const,
  stepTypes: ["workflows", "step-types"] as const,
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
      const { data, error, response } = await api.GET("/workflow/step-types");
      if (!data) throw problemFrom(error, response);
      return data.data;
    },
    enabled,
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
  return typeof v.id === "string" && typeof v.key === "string" && typeof v.name === "string" && typeof v.priced === "boolean";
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
        params: { path: { id } },
        body,
        // erp-api's schema lists no header on this PUT and its interceptor only replays POSTs, so this does nothing yet:
        // a save sent again after the first landed answers 409 `version_changed` (see backend-todos.md).
        headers: idempotencyHeader(key),
      });
      if (!data) throw problemFrom(error, response);
      return data;
    },
    { onSettled: () => Promise.all([client.invalidateQueries({ queryKey: workflowKeys.all }), client.invalidateQueries({ queryKey: ["production"] })]) },
  );
}
